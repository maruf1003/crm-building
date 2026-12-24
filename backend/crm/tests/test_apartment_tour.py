import shutil
import tempfile
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlparse

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User
from crm.models import Apartment, ApartmentTour, Block, Project

HTML = b"<!doctype html><html><body>tour</body></html>"


class ApartmentTourTests(TestCase):
    def setUp(self):
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=media)
        override.enable()
        self.addCleanup(override.disable)
        self.media = Path(media)
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        self.admin = User.objects.create_user("a", password="x", role=User.Role.ADMIN)
        block = Block.objects.create(project=Project.objects.create(name="P", address="A"), name="1",
                                     floors=3, entrances=1)
        self.apts = [
            Apartment.objects.create(block=block, number=n, entrance=1, floor=1, rooms=2, area=Decimal("50"),
                                     price_per_m2=Decimal("400"))
            for n in (1, 2, 3)
        ]
        self.api = APIClient()
        self.api.force_authenticate(self.seller)

    def _upload(self, name="test.html", content=HTML):
        return self.api.post("/api/tours/", {"name": "2-комн.", "file": SimpleUploadedFile(name, content)},
                             format="multipart")

    def _set(self, apartments, tour):
        return self.api.post("/api/apartments/set-tour/", {"apartments": [a.pk for a in apartments], "tour": tour},
                             format="json")

    def _files(self):
        return [p for p in self.media.rglob("*") if p.is_file()]

    def test_one_file_for_many_apartments(self):
        r = self._upload()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(self._set(self.apts[:2], r.data["id"]).data, {"updated": 2})
        rows = self.api.get("/api/apartments/", {"ordering": "number"}).data["results"]
        self.assertEqual([bool(a["tour"]) for a in rows], [True, True, False])
        self.assertEqual(rows[0]["tour"], rows[1]["tour"])
        self.assertEqual(len(self._files()), 1)
        self.assertEqual(self.api.get("/api/tours/").data["results"][0]["apartments_count"], 2)

    def test_detach_keeps_file(self):
        tour = self._upload().data["id"]
        self._set(self.apts, tour)
        self.assertEqual(self._set(self.apts[:1], None).status_code, 200)
        self.assertEqual(Apartment.objects.filter(tour=tour).count(), 2)
        self.assertEqual(len(self._files()), 1)

    def test_delete_tour_removes_file_but_not_apartments(self):
        tour = self._upload().data["id"]
        self._set(self.apts, tour)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.api.delete(f"/api/tours/{tour}/").status_code, 204)
        self.assertEqual(Apartment.objects.filter(tour=None).count(), 3)
        self.assertEqual(self._files(), [])

    def test_only_html_is_accepted(self):
        self.assertEqual(self._upload("a.exe").status_code, 400)
        self.assertEqual(self._upload("a.html", b"\x89PNG not a page").status_code, 400)
        self.assertFalse(ApartmentTour.objects.exists())

    def test_admin_only_views(self):
        tour = self._upload().data["id"]
        self.api.force_authenticate(self.admin)
        self.assertEqual(self._upload().status_code, 403)
        self.assertEqual(self._set(self.apts, tour).status_code, 403)
        self.assertEqual(self.api.get("/api/tours/").status_code, 200)

    def test_page_is_served_isolated_from_crm(self):
        url = self._upload().data["file"]
        r = self.client.get(urlparse(url).path)
        self.assertEqual(b"".join(r.streaming_content), HTML)
        self.assertEqual(r["Content-Type"], "text/html")
        self.assertIn("sandbox allow-scripts", r["Content-Security-Policy"])
        self.assertNotIn("allow-same-origin", r["Content-Security-Policy"])
        self.assertNotIn("X-Frame-Options", r)
