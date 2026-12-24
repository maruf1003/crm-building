"""Хранилище загруженных файлов в Vercel Blob (приватный store).

Включается переменной STORAGE_BACKEND=vercel_blob. Нужен BLOB_READ_WRITE_TOKEN
(или OIDC + BLOB_STORE_ID — Vercel добавляет их сам при подключении store к проекту).
Файлы отдаются только через подписанные ссылки crm.media.serve_signed.
"""

from django.core.files.base import ContentFile
from django.core.files.storage import Storage
from django.utils.deconstruct import deconstructible


# Служебные файлы с постоянным именем (подпись и печать договора): без случайного суффикса
FIXED_PREFIX = "private/"
FIXED_CACHE_SECONDS = 60  # минимум Vercel Blob: заменённая печать не должна долго браться из кэша


@deconstructible
class VercelBlobStorage(Storage):
    access = "private"

    def _blob(self):
        from vercel.blob import sync as blob

        return blob

    def _save(self, name, content):
        uploaded = getattr(content, "pathname", None)
        if uploaded:  # браузер уже загрузил файл сюда напрямую (crm.uploads)
            return uploaded
        blob = self._blob()
        content.seek(0)
        data = content.read()
        name = name.replace("\\", "/")
        fixed = name.startswith(FIXED_PREFIX)
        result = blob.put_blob(
            name, data, access=self.access, add_random_suffix=not fixed, allow_overwrite=fixed,
            cache_control_max_age=FIXED_CACHE_SECONDS if fixed else None,
            content_type=getattr(content, "content_type", None),
        )
        return result.pathname

    def _open(self, name, mode="rb"):
        result = self._blob().get_blob(name, access=self.access)
        return ContentFile(result.body, name=name)

    def exists(self, name):
        if not name.startswith(FIXED_PREFIX):
            return False  # имена уникальны за счёт случайного суффикса
        blob = self._blob()
        try:
            blob.head_blob(name)
        except blob.BlobNotFoundError:
            return False
        return True

    def delete(self, name):
        if name:
            self._blob().delete_blob(name)

    def size(self, name):
        return self._blob().head_blob(name).size

    def url(self, name):
        raise NotImplementedError("Используйте crm.media.signed_url")

    def stream(self, name):
        """Контекст-менеджер потокового чтения (для отдачи файла клиенту)."""
        return self._blob().stream_blob(name, access=self.access)
