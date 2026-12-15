"""Защищённая раздача загруженных файлов по подписанным ссылкам с ограниченным сроком.

Ссылка выдаётся только авторизованному пользователю в ответах API и живёт
SIGNED_MEDIA_MAX_AGE секунд, поэтому её можно вставить в <img>/<model-viewer>
без заголовка Authorization, но нельзя угадать или использовать бесконечно.
"""

import mimetypes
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


def signed_url(field_file, request=None) -> str | None:
    if not field_file:
        return None
    token = signing.dumps(field_file.name, salt=SALT, compress=True)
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
