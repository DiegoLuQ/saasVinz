import os
from pydantic_settings import BaseSettings

_INSECURE_SECRET_KEYS = {"", "placeholder-key-for-dev-only", "CHANGE_ME_genera_una_clave_aleatoria_de_64_bytes"}

# Defaults de CORS cuando CORS_ORIGINS no está definido en el entorno.
# Mantiene dev + producción conocidos para no romper despliegues existentes.
_DEFAULT_CORS_ORIGINS = [
    # Desarrollo local
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://lvh.me:3000",
    "http://admin.lvh.me:3000",
    "http://tenant.lvh.me:3000",
    "http://partner.lvh.me:3000",
    "http://www.lvh.me:3000",
    "http://crematorio.lvh.me:3000",
    "http://funeraria.lvh.me:3000",
    "http://huellas.lvh.me:3000",
    "http://app.lvh.me:3000",
    "http://track.lvh.me:3000",
    "http://catalogo.lvh.me:3000",
    "http://memorial.lvh.me:3000",
    # Producción (vinzer.app - legacy)
    "https://vinzer.app",
    "https://www.vinzer.app",
    "https://admin.vinzer.app",
    "https://tenant.vinzer.app",
    "https://veterinary.vinzer.app",
    "https://apisaasv2.vinzer.app",
    "https://pawmemory.pet",
    # Producción (vinzer.cl)
    "https://vinzer.cl",
    "https://www.vinzer.cl",
    "https://app.vinzer.cl",
    "https://admin.vinzer.cl",
    "https://memorial.vinzer.cl",
    "https://track.vinzer.cl",
    "https://catalogo.vinzer.cl",
    "https://api-saas-keys.vinzer.cl",
]

class Settings(BaseSettings):
    PROJECT_NAME: str = "SaaSCrematorio"
    # 'development' | 'production'. En producción algunas protecciones fallan-cerrado
    # (ej. reCAPTCHA sin clave) y los errores 500 no exponen detalle al cliente.
    ENVIRONMENT: str = "development"
    # OBLIGATORIO: debe provenir del entorno (.env). Sin valor seguro la app no arranca.
    SECRET_KEY: str = ""
    ALGORITHM: str = "HS256"
    # Sesión (S-01/S-02): access token corto en cookie httpOnly + refresh
    # token rotatorio. El refresh vive en la cookie saasc_refresh (path
    # /api/internal/auth) y se rota en cada uso.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    @property
    def IS_PRODUCTION(self) -> bool:
        return self.ENVIRONMENT.strip().lower() == "production"
    
    # Se utiliza postgresql:// y se lee el valor del .env automáticamente si está presente
    # Administración (Superuser para migraciones)
    SQLALCHEMY_DATABASE_URL: str = "postgresql://user:pass@localhost/dbname"
    DB_ADMIN_USER: str = ""
    DB_ADMIN_PASS: str = ""

    @property
    def DB_ADMIN_URL(self) -> str:
        if self.DB_ADMIN_USER and self.DB_ADMIN_PASS:
            # Reemplazar el usuario y contraseña en la URL base o construir una nueva
            # Para simplicidad, asumimos el mismo host/db
            from sqlalchemy.engine.url import make_url
            url = make_url(self.SQLALCHEMY_DATABASE_URL)
            return url.set(username=self.DB_ADMIN_USER, password=self.DB_ADMIN_PASS).render_as_string(hide_password=False)
        return self.SQLALCHEMY_DATABASE_URL

    # Rate Limiting
    RATE_LIMIT_LOGIN: str = "5/minute"
    RATE_LIMIT_API: str = "100/minute"
    # Por defecto usamos memoria para evitar errores si no hay Redis configurado
    REDIS_URL: str = "memory://"
    # Clave compartida del flujo externo de alta FREE (WhatsApp). Vacía = endpoint deshabilitado.
    ONBOARDING_API_KEY: str = ""
    # Jardín Vinzer (services/garden.py): clave compartida con el servidor del jardín. Vacía = función apagada.
    GARDEN_KEY: str = ""
    GARDEN_URL: str = "https://jardin.vinzer.cl"
    # Mercado Pago (services/mercadopago.py): pago en línea de memoriales. Sin token = se cobra por WhatsApp.
    MERCADOPAGO_ACCESS_TOKEN: str = ""
    MERCADOPAGO_WEBHOOK_SECRET: str = ""

    # CORS: orígenes separados por coma. Si está vacío, se usan los defaults
    # (dev en lvh.me + dominios de producción conocidos) para no romper
    # despliegues existentes. En producción define CORS_ORIGINS en el .env.
    CORS_ORIGINS: str = ""

    @property
    def cors_origins_list(self) -> list:
        configured = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        return configured or _DEFAULT_CORS_ORIGINS

    # R2 Storage
    R2_ACCOUNT_ID: str = ""
    R2_ACCESS_KEY_ID: str = ""
    R2_SECRET_ACCESS_KEY: str = ""
    R2_BUCKET_NAME: str = ""
    R2_ENDPOINT_URL: str = ""
    R2_PUBLIC_URL: str = ""
    R2_PUBLIC_DOMAIN: str = "" # Added to map from .env
    # Direcciones públicas anteriores del MISMO bucket (separadas por coma): los archivos
    # guardados con ellas se siguen reconociendo como propios (utils/r2.own_key).
    R2_PUBLIC_ALIASES: str = ""
    USE_R2: bool = False

    def model_post_init(self, __context):
        # Falla-cerrado: no permitir arrancar con una SECRET_KEY ausente o de placeholder.
        # Un JWT firmado con una clave conocida es forjable (escalada a SuperAdmin).
        if self.SECRET_KEY in _INSECURE_SECRET_KEYS:
            raise RuntimeError(
                "SECRET_KEY no configurada o insegura. Defínela en el entorno "
                "(ej: python -c \"import secrets; print(secrets.token_urlsafe(64))\")."
            )

        if self.R2_PUBLIC_DOMAIN and not self.R2_PUBLIC_URL:
            self.R2_PUBLIC_URL = self.R2_PUBLIC_DOMAIN

    # IA generativa (plantillas para redes): plataformas, modelos y API keys se
    # configuran en Configuración Global → Plataformas IA, y el consumo se
    # controla con créditos por plan (sys_ai_credit_*), no con variables de entorno.

    BASE_URL: str = "http://localhost:3000"
    FRONTEND_URL: str = "http://lvh.me:3000"
    # URL del portal veterinario (enlaces de correo). Vacío = se deriva de
    # FRONTEND_URL anteponiendo el subdominio "veterinary.".
    VETERINARY_PORTAL_URL: str = ""
    # URL del panel de los crematorios (enlaces de los correos). Vacío = se deriva
    # de FRONTEND_URL anteponiendo el subdominio "app.".
    TENANT_APP_URL: str = ""
    # Base del seguimiento público (links de los avisos a la familia). Vacío = se
    # deriva de FRONTEND_URL anteponiendo "track.".
    TRACKING_BASE_URL: str = ""

    # WhatsApp automático vía EvoAPI Gateway (services/evoapi.py). Vacío = desactivado
    # (todos los avisos siguen por wa.me manual). Las claves nunca llegan al navegador.
    EVOAPI_BASE_URL: str = ""
    EVOAPI_API_KEY: str = ""          # envíos, preview, consultas (Bearer)
    EVOAPI_ADMIN_KEY: str = ""        # crear/editar cuentas, switch, borrados (X-Evo-Admin-Key)
    EVOAPI_WEBHOOK_SECRET: str = ""   # firma HMAC de los webhooks entrantes
    EVOAPI_WEBHOOK_SECRET_FALLBACK: str = ""  # secreto anterior durante una rotación
    # Fuera de producción solo se envía a estos números (coma, formato 569XXXXXXXX).
    # Protección propia de Vinzer, además de la whitelist de EvoAPI. En producción se ignora.
    EVOAPI_TEST_ALLOWED_TO: str = ""

    # Monitoreo de errores (Sentry). Vacío = desactivado. Ver app/core/sentry.py.
    SENTRY_DSN: str = ""
    SENTRY_TRACES_SAMPLE_RATE: float = 0.0

    class Config:
        # Buscamos el .env en la carpeta backend (subiendo desde backend/app/core)
        env_file = os.path.join(os.path.dirname(__file__), "../../.env")
        extra = "ignore"

settings = Settings()
