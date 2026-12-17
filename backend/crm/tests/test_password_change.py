from django.conf import settings
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from crm.models import Client

OLD = "Start-pass-2026"
NEW = "Moy-noviy-parol-77"


class PasswordChangeTests(TestCase):
    def setUp(self):
        cache.clear()  # счётчик ограничения частоты общий с входом
        client = Client.objects.create(full_name="Азимова Нигора", phone="+998901234567")
        self.user = User.objects.create_user("901234567", password=OLD, role=User.Role.CLIENT, client=client)

    def _login(self, password=OLD):
        api = APIClient()
        r = api.post("/api/auth/login/", {"username": "901234567", "password": password}, format="json")
        if r.status_code == 200:
            api.credentials(HTTP_AUTHORIZATION=f"Bearer {r.json()['access']}")
        return api, r

    def test_client_changes_password_and_other_devices_logged_out(self):
        phone, _ = self._login()
        laptop, _ = self._login()
        r = laptop.post("/api/auth/password/", {"old_password": OLD, "new_password": NEW}, format="json")
        self.assertEqual(r.status_code, 204, r.content)
        self.assertIn(settings.JWT_REFRESH_COOKIE, r.cookies)

        self.assertEqual(self._login(OLD)[1].status_code, 401)
        self.assertEqual(self._login(NEW)[1].status_code, 200)
        # второе устройство больше не может продлить сессию, а это — может
        self.assertEqual(phone.post("/api/auth/refresh/").status_code, 401)
        self.assertEqual(laptop.post("/api/auth/refresh/").status_code, 200)

    def test_wrong_current_password(self):
        api, _ = self._login()
        r = api.post("/api/auth/password/", {"old_password": "не тот", "new_password": NEW}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("old_password", r.json())
        self.assertTrue(User.objects.get(pk=self.user.pk).check_password(OLD))

    def test_weak_password_rejected(self):
        api, _ = self._login()
        for weak in ("12345678", "abc"):
            r = api.post("/api/auth/password/", {"old_password": OLD, "new_password": weak}, format="json")
            self.assertEqual(r.status_code, 400, weak)
        self.assertTrue(User.objects.get(pk=self.user.pk).check_password(OLD))

    def test_requires_login(self):
        r = APIClient().post("/api/auth/password/", {"old_password": OLD, "new_password": NEW}, format="json")
        self.assertEqual(r.status_code, 401)
