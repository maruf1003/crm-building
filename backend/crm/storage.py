"""Хранилище загруженных файлов в Vercel Blob (приватный store).

Включается переменной STORAGE_BACKEND=vercel_blob. Нужен BLOB_READ_WRITE_TOKEN
(или OIDC + BLOB_STORE_ID — Vercel добавляет их сам при подключении store к проекту).
Файлы отдаются только через подписанные ссылки crm.media.serve_signed.
"""

from django.core.files.base import ContentFile
from django.core.files.storage import Storage
from django.utils.deconstruct import deconstructible


@deconstructible
class VercelBlobStorage(Storage):
    access = "private"

    def _blob(self):
        from vercel.blob import sync as blob

        return blob

    def _save(self, name, content):
        blob = self._blob()
        content.seek(0)
        data = content.read()
        result = blob.put_blob(
            name.replace("\\", "/"), data, access=self.access, add_random_suffix=True,
            content_type=getattr(content, "content_type", None),
        )
        return result.pathname

    def _open(self, name, mode="rb"):
        result = self._blob().get_blob(name, access=self.access)
        return ContentFile(result.body, name=name)

    def exists(self, name):
        return False  # имена уникальны за счёт случайного суффикса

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
