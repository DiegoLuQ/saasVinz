"""«Ten en cuenta» del formulario: texto limpio, el del formulario personalizado o el general,
y en el correo de confirmación escapado y con sus saltos de línea."""
from app.services.email import render_vinzer_email
from app.services.public_form_config import (
    MAX_FAMILY_NOTICE, clean_family_notice, family_notice_for, normalize_form_config,
)


def test_limpia_el_texto():
    assert clean_family_notice("  Horario: L-V\r\n\r\n\r\n\r\nEntrega:\t72 h  \n") == "Horario: L-V\n\nEntrega: 72 h"
    assert clean_family_notice("   ") is None
    assert clean_family_notice(None) is None
    assert len(clean_family_notice("x" * 2000)) == MAX_FAMILY_NOTICE


def test_formulario_personalizado_o_general():
    cfg = normalize_form_config({
        "family_notice": "General",
        "custom_forms": [
            {"id": "propio", "name": "Propio", "family_notice": "Del formulario"},
            {"id": "hereda", "name": "Hereda"},
        ],
    })
    assert cfg["family_notice"] == "General"
    assert family_notice_for(cfg, None) == "General"
    assert family_notice_for(cfg, "propio") == "Del formulario"
    assert family_notice_for(cfg, "hereda") == "General"
    assert family_notice_for(cfg, "no-existe") == "General"
    assert family_notice_for(normalize_form_config({}), None) is None


def test_correo_muestra_el_aviso_escapado():
    html = render_vinzer_email("T", ["Hola"], notice={"title": "Ten en cuenta", "text": "Horario <b>9</b>\nEntrega 72 h"})
    assert "Ten en cuenta" in html and "Horario &lt;b&gt;9&lt;/b&gt;" in html and "white-space: pre-wrap" in html
    assert "Ten en cuenta" not in render_vinzer_email("T", ["Hola"])
