from datetime import date
from decimal import Decimal
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Notification, Payment, Project, PushSubscription, Sale
from crm.notify import send_payment_reminders


class PortalTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        project = Project.objects.create(name="P", address="A")
        block = Block.objects.create(project=project, name="4", floors=3, entrances=1)
        self.apt = Apartment.objects.create(block=block, number=11, entrance=1, floor=1, rooms=2,
                                            area=Decimal("50"), price_per_m2=Decimal("400"))
        self.client_obj = Client.objects.create(full_name="Азимова Нигора", phone="+998 90 123 45 67")
        other = Client.objects.create(full_name="Чужой", phone="+998911111111")
        self.sale = services.create_sale(
            user=self.seller, apartment=self.apt, client=self.client_obj, contract_number="7",
            contract_date=date(2026, 1, 10), price=Decimal("20000"), discount=Decimal("0"),
            payment_type=Sale.PaymentType.INSTALLMENT, down_payment=Decimal("5000"), months=10,
            first_due_date=date(2026, 2, 10),
        )
        apt2 = Apartment.objects.create(block=block, number=12, entrance=1, floor=1, rooms=1,
                                        area=Decimal("34"), price_per_m2=Decimal("400"))
        services.create_sale(
            user=self.seller, apartment=apt2, client=other, contract_number="8", contract_date=date(2026, 1, 10),
            price=apt2.price, discount=Decimal("0"), payment_type=Sale.PaymentType.FULL, down_payment=apt2.price,
            months=0, first_due_date=None,
        )
        services.add_payment(self.sale, self.seller, amount=Decimal("3000"), kind=Payment.Kind.INSTALLMENT)
        self.api = APIClient()

    def _give_access(self):
        self.api.force_authenticate(self.seller)
        r = self.api.post(f"/api/clients/{self.client_obj.pk}/portal-access/")
        self.assertEqual(r.status_code, 200)
        self.api.force_authenticate(None)
        return r.json()

    def test_seller_gives_access_and_client_logs_in(self):
        creds = self._give_access()
        self.assertEqual(creds["username"], "901234567")
        r = self.api.post("/api/auth/login/", {"username": creds["username"], "password": creds["password"]},
                          format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["user"]["role"], "client")
        token = r.json()["access"]
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        my = self.api.get("/api/my/").json()
        self.assertEqual(len(my["sales"]), 1)  # чужой договор не виден
        s = my["sales"][0]
        self.assertEqual(s["total"], 20000)
        self.assertEqual(s["down_paid"], 5000)
        self.assertEqual(s["paid"], 8000)
        self.assertEqual(s["remaining"], 12000)
        self.assertEqual(s["paid_percent"], 40.0)
        self.assertEqual(s["remaining_percent"], 60.0)
        self.assertEqual(s["months_closed"], 2)
        self.assertEqual(len(s["installments"]), 10)
        # рабочие разделы CRM клиенту закрыты
        for url in ("/api/clients/", "/api/sales/", "/api/dashboard/", "/api/payments/", "/api/auth/sellers/"):
            self.assertEqual(self.api.get(url).status_code, 403, url)

    def test_staff_cannot_open_cabinet_and_admin_cannot_give_access(self):
        self.api.force_authenticate(self.seller)
        self.assertEqual(self.api.get("/api/my/").status_code, 403)
        admin = User.objects.create_user("a", password="x", role=User.Role.ADMIN)
        self.api.force_authenticate(admin)
        self.assertEqual(self.api.post(f"/api/clients/{self.client_obj.pk}/portal-access/").status_code, 403)

    def test_reset_and_revoke(self):
        first = self._give_access()
        second = self._give_access()
        self.assertEqual(first["username"], second["username"])
        self.assertNotEqual(first["password"], second["password"])
        self.api.force_authenticate(self.seller)
        self.api.delete(f"/api/clients/{self.client_obj.pk}/portal-access/")
        r = self.api.post("/api/auth/login/", {"username": second["username"], "password": second["password"]},
                          format="json")
        self.assertEqual(r.status_code, 401)

    def test_reminders_before_due_today_and_overdue_once(self):
        self._give_access()
        user = User.objects.get(client=self.client_obj)
        # месяц 3 (10.04.2026) ещё не оплачен: 3 дня до срока
        stats = send_payment_reminders(today=date(2026, 4, 7), push=False)
        self.assertEqual(stats["created"], 1)
        self.assertEqual(send_payment_reminders(today=date(2026, 4, 7), push=False)["created"], 0)  # без дублей
        send_payment_reminders(today=date(2026, 4, 10), push=False)
        send_payment_reminders(today=date(2026, 4, 11), push=False)
        kinds = list(Notification.objects.filter(user=user).order_by("id").values_list("kind", flat=True))
        self.assertEqual(kinds, ["upcoming", "due_today", "overdue"])
        self.assertIn("просрочен на 1", Notification.objects.get(kind="overdue").body)
        self.api.force_authenticate(user)
        items = self.api.get("/api/my/notifications/?lang=uz").json()
        self.assertEqual(items[0]["title"], "To'lovni unutdingiz")
        self.assertEqual(items[0]["sale"], self.sale.pk)
        # прочитанным становится только то, что клиент видел: более новое остаётся с точкой
        oldest = min(n["id"] for n in items)
        self.api.post("/api/my/notifications/", {"up_to": oldest}, format="json")
        read = {n["id"]: n["read"] for n in self.api.get("/api/my/notifications/").json()}
        self.assertTrue(read.pop(oldest))
        self.assertFalse(any(read.values()))
        self.assertTrue(read)
        self.assertEqual(self.api.post("/api/my/notifications/", {"up_to": "x"}, format="json").status_code, 400)
        self.assertEqual(self.api.post("/api/my/notifications/").json()["marked"], len(read))

    @override_settings(VAPID_PUBLIC_KEY="pub", VAPID_PRIVATE_KEY="priv")
    def test_push_sent_and_dead_subscription_removed(self):
        self._give_access()
        user = User.objects.get(client=self.client_obj)
        PushSubscription.objects.create(user=user, endpoint="https://push.example/ok", p256dh="k", auth="a")
        dead = PushSubscription.objects.create(user=user, endpoint="https://push.example/gone", p256dh="k", auth="a")
        from pywebpush import WebPushException

        def fake(subscription_info, **kw):
            if subscription_info["endpoint"].endswith("gone"):
                raise WebPushException("gone", response=mock.Mock(status_code=410))

        with mock.patch("pywebpush.webpush", side_effect=fake) as wp:
            stats = send_payment_reminders(today=date(2026, 4, 7))
        self.assertEqual(wp.call_count, 2)
        self.assertEqual(wp.call_args.kwargs["headers"]["Urgency"], "high")
        self.assertEqual(stats["pushed"], 1)
        self.assertFalse(PushSubscription.objects.filter(pk=dead.pk).exists())

    @override_settings(CRON_SECRET="s3cret")
    def test_cron_needs_secret(self):
        self.assertEqual(self.api.get("/api/cron/reminders/").status_code, 403)
        r = self.api.get("/api/cron/reminders/", HTTP_AUTHORIZATION="Bearer s3cret")
        self.assertEqual(r.status_code, 200)
