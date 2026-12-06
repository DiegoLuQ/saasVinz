"""Certificado con imagen en formato de papel: Carta / Oficio / A4, vertical u horizontal."""
from app.utils.certificates import cert_padding, cert_paper_mm, generate_image_certificate_html


def _html(ratio: str) -> str:
    return str(generate_image_certificate_html(background_url="", aspect_ratio=ratio, fields=[]))


def test_formatos_de_papel():
    assert cert_paper_mm("carta-v") == (216, 279) and cert_paper_mm("carta-h") == (279, 216)
    assert cert_paper_mm("oficio-v") == (216, 330) and cert_paper_mm("a4-h") == (297, 210)
    assert cert_paper_mm("16:9") is None and cert_paper_mm("tabloide-v") is None
    assert cert_padding("oficio-v") == round(330 / 216 * 100, 3) and cert_padding("3:4") == 133.333

    assert "size: 216mm 330mm" in _html("oficio-v")
    assert "size: 279mm 216mm" in _html("carta-h")
    assert "size: 210mm 297mm" in _html("a4-v")
    # Los formatos de pantalla siguen en A4 y un valor desconocido cae en 16:9
    assert "size: A4 portrait" in _html("3:4") and "size: A4 landscape" in _html("16:9")
    assert "size: A4 landscape" in _html("cualquiera") and "56.25" in _html("cualquiera")
    assert '"aspectRatio": "oficio-v"' in _html("oficio-v")
