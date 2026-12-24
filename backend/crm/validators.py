"""Проверка загружаемых файлов: расширение, размер и сигнатура (magic bytes)."""

import os

from django.conf import settings
from django.core.exceptions import ValidationError

DOCUMENT_EXTENSIONS = {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".jpg", ".jpeg", ".png", ".webp", ".zip", ".rar", ".txt"}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
MODEL3D_EXTENSIONS = {".glb", ".gltf"}
TOUR_EXTENSIONS = {".html", ".htm"}

# Сигнатуры известных форматов. Если формат есть в таблице — начало файла обязано совпасть.
SIGNATURES = {
    ".pdf": [b"%PDF"],
    ".png": [b"\x89PNG\r\n\x1a\n"],
    ".jpg": [b"\xff\xd8\xff"],
    ".jpeg": [b"\xff\xd8\xff"],
    ".webp": [b"RIFF"],
    ".zip": [b"PK\x03\x04", b"PK\x05\x06"],
    ".docx": [b"PK\x03\x04"],
    ".xlsx": [b"PK\x03\x04"],
    ".doc": [b"\xd0\xcf\x11\xe0"],
    ".xls": [b"\xd0\xcf\x11\xe0"],
    ".rar": [b"Rar!"],
    ".glb": [b"glTF"],
    ".gltf": [b"{", b"\xef\xbb\xbf{", b" ", b"\n", b"\r", b"\t"],
}


def _ext(f) -> str:
    return os.path.splitext(f.name)[1].lower()


def _check(f, allowed: set[str], max_mb: int, kind: str):
    ext = _ext(f)
    if ext not in allowed:
        raise ValidationError(
            f"Недопустимый формат {kind}: {ext or 'без расширения'}. Разрешено: {', '.join(sorted(allowed))}."
        )
    if f.size and f.size > max_mb * 1024 * 1024:
        raise ValidationError(f"Файл слишком большой: максимум {max_mb} МБ.")
    expected = SIGNATURES.get(ext)
    if expected and hasattr(f, "read"):
        pos = f.tell() if hasattr(f, "tell") else 0
        try:
            f.seek(0)
            head = f.read(16)
        finally:
            f.seek(pos)
        if isinstance(head, str):
            head = head.encode()
        if not any(head.startswith(sig) for sig in expected):
            raise ValidationError("Содержимое файла не соответствует его расширению.")


def validate_document(f):
    _check(f, DOCUMENT_EXTENSIONS, settings.MAX_DOCUMENT_SIZE_MB, "документа")


def validate_image(f):
    _check(f, IMAGE_EXTENSIONS, settings.MAX_IMAGE_SIZE_MB, "изображения")


def validate_model3d(f):
    _check(f, MODEL3D_EXTENSIONS, settings.MAX_MODEL3D_SIZE_MB, "3D-модели")


def validate_tour(f):
    _check(f, TOUR_EXTENSIONS, settings.MAX_TOUR_SIZE_MB, "3D-тура")
    pos = f.tell()
    try:
        f.seek(0)
        head = f.read(1024)
    finally:
        f.seek(pos)
    head = head.lower()
    if b"<!doctype html" not in head and b"<html" not in head:
        raise ValidationError("Это не HTML-файл 3D-тура.")
