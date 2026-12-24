"""Имена файлов в Vercel Blob: постоянные для подписи/печати, случайный суффикс для остальных."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.core.files.base import ContentFile
from django.test import SimpleTestCase

from crm.contract import ASSETS
from crm.storage import VercelBlobStorage


class NotFound(Exception):
    pass


class VercelBlobStorageTests(SimpleTestCase):
    def setUp(self):
        self.blob = MagicMock(BlobNotFoundError=NotFound)
        self.blob.put_blob.side_effect = lambda name, data, **kw: SimpleNamespace(
            pathname=name + "-rnd" if kw["add_random_suffix"] else name
        )
        patcher = patch.object(VercelBlobStorage, "_blob", return_value=self.blob)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.storage = VercelBlobStorage()

    def test_contract_assets_keep_exact_name(self):
        self.blob.head_blob.side_effect = NotFound
        for name in ASSETS.values():
            self.assertFalse(self.storage.exists(name))
            self.assertEqual(self.storage.save(name, ContentFile(b"x")), name)
        self.blob.head_blob.side_effect = None
        self.assertTrue(self.storage.exists(ASSETS["sign"]))

    def test_uploads_get_random_suffix(self):
        self.assertEqual(self.storage.save("covers/a.png", ContentFile(b"x")), "covers/a.png-rnd")
        self.blob.head_blob.assert_not_called()
