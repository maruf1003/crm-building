"""Загрузка больших файлов из браузера сразу в Vercel Blob, минуя наш сервер.

Vercel не пропускает к функции запросы больше 4,5 МБ, поэтому 3D-модели и туры идут так:
1. POST /api/uploads/token/ — проверяем права, расширение и размер, выдаём токен на один файл с заданным именем;
2. браузер загружает файл в хранилище по этому токену;
3. в форму вместо файла приходит подписанная ссылка ref — сервер проверяет сам файл и привязывает его к записи.
При хранении на диске (свой сервер) ответ {"direct": false}, и файл отправляется обычной формой.
"""

import base64
import hashlib
import hmac
import io
import json
import os
import secrets
import time

from django.conf import settings
from django.core import signing
from django.core.files.base import File
from django.core.files.storage import default_storage
from django.utils import timezone
from django.utils.text import get_valid_filename
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .validators import MODEL3D_EXTENSIONS, TOUR_EXTENSIONS

SALT = "crm.uploads"
TOKEN_SECONDS = 60 * 60  # большой файл на медленном интернете
REF_SECONDS = 2 * 60 * 60
HEAD_BYTES = 1024
MB = 1024 * 1024

KINDS = {
    "model3d": ("models3d", MODEL3D_EXTENSIONS, lambda: settings.MAX_MODEL3D_SIZE_MB),
    "tour": ("tours", TOUR_EXTENSIONS, lambda: settings.MAX_TOUR_SIZE_MB),
}
CONTENT_TYPES = {".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".html": "text/html", ".htm": "text/html"}


def direct_enabled() -> bool:
    return hasattr(default_storage, "stream") and bool(os.getenv("BLOB_READ_WRITE_TOKEN"))


def client_token(pathname: str, content_type: str, max_bytes: int) -> str:
    """Токен на загрузку одного файла (формат generateClientTokenFromReadWriteToken из @vercel/blob)."""
    rw_token = os.environ["BLOB_READ_WRITE_TOKEN"]
    store_id = rw_token.split("_")[3]
    # Хранилище сверяет подпись с JSON в виде JSON.stringify: без пробелов, кириллица как есть
    payload = base64.b64encode(json.dumps({
        "pathname": pathname,
        "allowedContentTypes": [content_type],
        "maximumSizeInBytes": max_bytes,
        "validUntil": int((time.time() + TOKEN_SECONDS) * 1000),
        "addRandomSuffix": False,
        "allowOverwrite": False,
    }, separators=(",", ":"), ensure_ascii=False).encode()).decode()
    sign = hmac.new(rw_token.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"vercel_blob_client_{store_id}_{base64.b64encode(f'{sign}.{payload}'.encode()).decode()}"


class UploadedBlob(File):
    """Файл, который уже лежит в хранилище: для проверок доступны размер и начало, повторно он не загружается."""

    def __init__(self, pathname: str):
        with default_storage.stream(pathname) as stream:
            head = b""
            for chunk in stream:
                head += chunk
                if len(head) >= HEAD_BYTES:
                    break
        super().__init__(io.BytesIO(head[:HEAD_BYTES]), name=os.path.basename(pathname))
        self.pathname = pathname
        self.size = default_storage.size(pathname)


def resolve_ref(ref: str, kind: str, user) -> UploadedBlob:
    try:
        data = signing.loads(ref, salt=SALT, max_age=REF_SECONDS)
    except signing.BadSignature:
        raise serializers.ValidationError("Ссылка на загруженный файл неверна или устарела. Загрузите файл ещё раз.")
    if data["kind"] != kind or data["user"] != getattr(user, "pk", None) or not direct_enabled():
        raise serializers.ValidationError("Этот файл нельзя использовать здесь.")
    try:
        return UploadedBlob(data["name"])
    except Exception:
        raise serializers.ValidationError("Файл не найден в хранилище. Загрузите его ещё раз.")


class UploadTokenSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=sorted(KINDS))
    filename = serializers.CharField(max_length=255)
    size = serializers.IntegerField(min_value=1)

    def validate(self, attrs):
        _, extensions, max_mb = KINDS[attrs["kind"]]
        ext = os.path.splitext(attrs["filename"])[1].lower()
        if ext not in extensions:
            raise serializers.ValidationError(f"Недопустимый формат. Разрешено: {', '.join(sorted(extensions))}.")
        if attrs["size"] > max_mb() * MB:
            raise serializers.ValidationError(f"Файл слишком большой: максимум {max_mb()} МБ.")
        return attrs


class UploadTokenView(APIView):
    @extend_schema(tags=["objects"], request=UploadTokenSerializer, responses=OpenApiTypes.OBJECT,
                   summary="Разрешение на загрузку большого файла прямо в хранилище")
    def post(self, request):
        ser = UploadTokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        if not direct_enabled():
            return Response({"direct": False})
        kind = ser.validated_data["kind"]
        folder, _, max_mb = KINDS[kind]
        stem, ext = os.path.splitext(os.path.basename(ser.validated_data["filename"].replace("\\", "/")))
        ext = ext.lower()
        stem = get_valid_filename(stem or "file")[:40]
        name = f"{folder}/{timezone.now():%Y/%m}/{stem}-{secrets.token_hex(8)}{ext}"
        return Response({
            "direct": True,
            "pathname": name,
            "content_type": CONTENT_TYPES[ext],
            "token": client_token(name, CONTENT_TYPES[ext], max_mb() * MB),
            "ref": signing.dumps({"name": name, "kind": kind, "user": request.user.pk}, salt=SALT),
        })
