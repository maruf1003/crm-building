"""Загрузка больших файлов напрямую в Vercel Blob: права, проверки и привязка к записи."""

import base64
import json
import os
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User
from crm.models import ApartmentTour, Block, Project

HTML = b"<!doctype html><html></html>"
BLOB = {
    "default": {"BACKEND": "crm.storage.VercelBlobStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


class UploadTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        self.api = APIClient()
        self.api.force_authenticate(self.seller)

    def _token(self, kind="tour", filename="Тур 2x.html", size=23_000_000):
        return self.api.post("/api/uploads/token/", {"kind": kind, "filename": filename, "size": size}, format="json")

    def test_disk_storage_uses_normal_form(self):
        self.assertEqual(self._token().data, {"direct": False})

    def test_ref_rejected_on_disk_storage(self):
        r = self.api.post("/api/tours/", {"name": "x", "file": "подделка"}, format="multipart")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(ApartmentTour.objects.count(), 0)


@override_settings(STORAGES=BLOB, MAX_TOUR_SIZE_MB=90, MAX_MODEL3D_SIZE_MB=150)
class DirectUploadTests(UploadTests):
    test_disk_storage_uses_normal_form = None

    def setUp(self):
        super().setUp()
        self.files = {}
        blob = MagicMock(BlobNotFoundError=KeyError)
        blob.head_blob.side_effect = lambda name: SimpleNamespace(size=len(self.files[name]))

        @contextmanager
        def stream(name, access):
            yield iter([self.files[name]])

        blob.stream_blob.side_effect = stream
        self.blob = blob
        for p in (patch("crm.storage.VercelBlobStorage._blob", return_value=blob),
                  patch.dict(os.environ, {"BLOB_READ_WRITE_TOKEN": "vercel_blob_rw_STORE_secret"})):
            p.start()
            self.addCleanup(p.stop)

    def test_token_is_limited_to_one_file(self):
        d = self._token().data
        self.assertTrue(d["direct"])
        self.assertTrue(d["token"].startswith("vercel_blob_client_STORE_"))
        self.assertNotIn("secret", d["token"])
        raw = base64.b64decode(base64.b64decode(d["token"].split("_", 4)[4]).decode().split(".")[1]).decode()
        payload = json.loads(raw)
        self.assertEqual(raw, json.dumps(payload, separators=(",", ":"), ensure_ascii=False))  # как JSON.stringify
        self.assertIn("Тур", raw)
        self.assertEqual(payload["pathname"], d["pathname"])
        self.assertEqual(payload["maximumSizeInBytes"], 90 * 1024 * 1024)
        self.assertFalse(payload["allowOverwrite"])

    def test_tour_and_model_saved_without_second_upload(self):
        d = self._token().data
        self.files[d["pathname"]] = HTML
        r = self.api.post("/api/tours/", {"name": "2-комн.", "file": d["ref"]}, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        tour = ApartmentTour.objects.get()
        self.assertEqual((tour.file.name, tour.size), (d["pathname"], len(HTML)))

        block = Block.objects.create(project=Project.objects.create(name="P", address="A"), name="1",
                                     floors=3, entrances=1)
        d = self._token("model3d", "Korpus.GLB", 4_675_552).data
        self.files[d["pathname"]] = b"glTF" + b"0" * 5000
        r = self.api.patch(f"/api/blocks/{block.pk}/", {"model_3d": d["ref"]}, format="multipart")
        self.assertEqual(r.status_code, 200, r.data)
        block.refresh_from_db()
        self.assertEqual(block.model_3d.name, d["pathname"])
        self.blob.put_blob.assert_not_called()

    def test_wrong_content_kind_user_and_size_rejected(self):
        d = self._token().data
        self.files[d["pathname"]] = b"not a page"
        self.assertEqual(self.api.post("/api/tours/", {"name": "x", "file": d["ref"]}).status_code, 400)
        self.files[d["pathname"]] = HTML
        other = APIClient()
        other.force_authenticate(User.objects.create_user("s2", password="x", role=User.Role.SELLER))
        self.assertEqual(other.post("/api/tours/", {"name": "x", "file": d["ref"]}).status_code, 400)
        m = self._token("model3d", "a.glb").data
        self.files[m["pathname"]] = HTML
        self.assertEqual(self.api.post("/api/tours/", {"name": "x", "file": m["ref"]}).status_code, 400)
        self.assertEqual(self._token(size=91 * 1024 * 1024).status_code, 400)
        self.assertEqual(self._token(filename="a.exe").status_code, 400)
        self.assertEqual(ApartmentTour.objects.count(), 0)

    def test_only_seller_gets_token(self):
        self.api.force_authenticate(User.objects.create_user("a", password="x", role=User.Role.ADMIN))
        self.assertEqual(self._token().status_code, 403)
        self.api.force_authenticate(None)
        self.assertEqual(self._token().status_code, 401)
