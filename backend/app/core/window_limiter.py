"""Límite de intentos por ventana de tiempo, en memoria (producción corre una sola instancia)."""
from __future__ import annotations

import threading
import time


class WindowLimiter:
    def __init__(self, window_seconds: float):
        self.window = window_seconds
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def reserve(self, *limits: tuple[str, int]) -> float | None:
        """Anota un intento en cada (clave, máximo); None si alguna ya llegó a su tope. Se anota ANTES
        de revisar, para que intentos simultáneos no lo burlen; `release` lo devuelve si no debía contar."""
        now = time.time()
        with self._lock:
            for k in [k for k, hits in self._hits.items() if now - hits[-1] >= self.window]:
                del self._hits[k]
            recent = {k: [t for t in self._hits.get(k, []) if now - t < self.window] for k, _ in limits}
            if any(len(recent[k]) >= maximum for k, maximum in limits):
                return None
            for k, hits in recent.items():
                self._hits[k] = [*hits, now]
        return now

    def release(self, at: float, *keys: str) -> None:
        with self._lock:
            for k in keys:
                hits = self._hits.get(k, [])
                if at in hits:
                    hits.remove(at)
                if not hits:
                    self._hits.pop(k, None)

    def reset(self) -> None:
        """Para las pruebas."""
        with self._lock:
            self._hits.clear()
