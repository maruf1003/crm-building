"""Защищённая раздача загруженных файлов по подписанным ссылкам с ограниченным сроком.

Ссылка выдаётся только авторизованному пользователю в ответах API и живёт
SIGNED_MEDIA_MAX_AGE секунд, поэтому её можно вставить в <img>/<model-viewer>
без заголовка Authorization, но нельзя угадать или использовать бесконечно.
"""

import mimetypes
import time
from pathlib import Path

from django.conf import settings
from django.core import signing
from django.core.files.storage import default_storage
from django.http import FileResponse, Http404, StreamingHttpResponse
from django.urls import reverse
from django.views.decorators.http import require_GET

SALT = "crm.media"
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf+json", ".gltf")


# HTML-тур — чужая страница со скриптами на нашем домене. sandbox без allow-same-origin
# отрезает её от cookie и API CRM, остальные правила — от сети: всё нужное лежит внутри файла.
TOUR_CSP = (
    "sandbox allow-scripts allow-pointer-lock; default-src 'none'; "
    "script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline'; "
    "img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src blob:"
)


class _SteadySigner(signing.TimestampSigner):
    """Время подписи округлено до часа: ссылка на файл не меняется с каждым запросом, и браузер берёт его из кэша."""

    def timestamp(self):
        step = max(1, min(3600, settings.SIGNED_MEDIA_MAX_AGE // 4))
        return signing.b62_encode(int(time.time()) // step * step)


def signed_url(field_file, request=None) -> str | None:
    if not field_file:
        return None
    token = _SteadySigner(salt=SALT).sign_object(field_file.name, compress=True)
    url = reverse("signed-media", args=[token])
    return request.build_absolute_uri(url) if request else url


@require_GET
def serve_signed(request, token: str):
    try:
        name = signing.loads(token, salt=SALT, max_age=settings.SIGNED_MEDIA_MAX_AGE)
    except signing.BadSignature:
        raise Http404
    download = request.GET.get("download") == "1"
    filename = Path(name).name
    if hasattr(default_storage, "stream"):  # Vercel Blob
        response = _blob_response(name, filename, download)
    else:
        root = Path(settings.MEDIA_ROOT).resolve()
        path = (root / name).resolve()
        if root not in path.parents or not path.is_file():
            raise Http404
        response = FileResponse(open(path, "rb"), as_attachment=download, filename=filename)
    content_type, _ = mimetypes.guess_type(filename)
    if content_type:
        response["Content-Type"] = content_type
    response["Cache-Control"] = "private, max-age=3600"
    response["X-Content-Type-Options"] = "nosniff"
    if content_type == "text/html":
        # Фронтенд может жить на другом домене, поэтому вместо X-Frame-Options — точный список
        ancestors = " ".join(["'self'", *settings.CORS_ALLOWED_ORIGINS])
        response["Content-Security-Policy"] = f"{TOUR_CSP}; frame-ancestors {ancestors}"
        response.xframe_options_exempt = True
    else:
        response["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    response["Access-Control-Allow-Origin"] = "*"  # нужно для загрузки GLB во viewer
    return response


def _blob_response(name: str, filename: str, download: bool):
    from vercel.blob import sync as blob

    ctx = default_storage.stream(name)
    try:
        stream = ctx.__enter__()
    except blob.BlobNotFoundError:
        raise Http404

    def chunks():
        try:
            yield from stream
        finally:
            ctx.__exit__(None, None, None)

    response = StreamingHttpResponse(chunks())
    if stream.metadata.size:
        response["Content-Length"] = str(stream.metadata.size)
    disposition = "attachment" if download else "inline"
    response["Content-Disposition"] = f'{disposition}; filename="{filename}"'
    return response
