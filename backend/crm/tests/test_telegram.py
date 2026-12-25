import time
from datetime import date
from decimal import Decimal
from io import StringIO
from unittest import mock

import requests
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from accounts.models import User
from crm import services, telegram
from crm.models import Apartment, AuditLog, Block, Client, Notification, Project, Sale, TelegramLink
from crm.notify import send_payment_reminders

TOKEN = "123:secret-token"


def answer(status=200, **data):
    return mock.Mock(status_code=status, json=lambda: {"ok": status == 200, **data})


@override_settings(CLIENT_BOT_TOKEN=TOKEN, SITE_URL="https://crm.example")
class TelegramTests(TestCase):
    def setUp(self):
        cache.clear()
        seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        block = Block.objects.create(project=Project.objects.create(name="P", address="A"), name="4", floors=3, entrances=1)
        apt = Apartment.objects.create(block=block, number=11, entrance=1, floor=1, rooms=2,
                                       area=Decimal("50"), price_per_m2=Decimal("400"))
        client = Client.objects.create(full_name="Азимова Нигора", phone="+998901234567")
        services.create_sale(
            user=seller, apartment=apt, client=client, contract_number="7", contract_date=date(2026, 1, 10),
            price=Decimal("20000"), discount=Decimal("0"), payment_type=Sale.PaymentType.INSTALLMENT,
            down_payment=Decimal("5000"), months=10, first_due_date=date(2026, 2, 10),
        )
        self.seller = seller
        self.client_obj = client
        self.user = User.objects.create_user("901234567", password="x", role=User.Role.CLIENT, client=client,
                                             first_name="Нигора")
        self.api = APIClient()
        self.hook = APIClient()

    def say(self, text, chat=555, secret=None, **extra):
        return self.hook.post(
            "/api/telegram/webhook/",
            {"message": {"chat": {"id": chat, "type": "private"}, "from": {"language_code": "ru"}, "text": text}, **extra},
            format="json", HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=secret or telegram.webhook_secret(),
        )

    def share(self, phone, owner=42, sender=42):
        return self.hook.post(
            "/api/telegram/webhook/",
            {"message": {"chat": {"id": 555, "type": "private"}, "from": {"id": sender},
                         "contact": {"phone_number": phone, "user_id": owner}}},
            format="json", HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=telegram.webhook_secret(),
        ).json()

    def link(self, chat=555, lang="ru"):
        return TelegramLink.objects.create(user=self.user, chat_id=chat, lang=lang, confirmed=True)

    def test_client_connects_from_cabinet(self):
        self.api.force_authenticate(self.user)
        with mock.patch("crm.telegram.requests.post", return_value=answer(result={"username": "my_bot"})):
            state = self.api.get("/api/my/telegram/?lang=uz").json()
        self.assertTrue(state["enabled"])
        self.assertFalse(state["connected"])
        url, code = state["url"].split("?start=")
        self.assertEqual(url, "https://t.me/my_bot")
        self.assertRegex(code, r"^[A-Za-z0-9_-]{1,64}$")
        r = self.say(f"/start {code}")
        self.assertEqual(r.json()["chat_id"], 555)
        self.assertIn("Bir qadam", r.json()["text"])
        link = TelegramLink.objects.get(user=self.user)
        self.assertEqual((link.chat_id, link.lang), (555, "uz"))
        # после подключения по этому коду другой чат не привязать
        self.say(f"/start {code}", chat=777)
        self.assertEqual(TelegramLink.objects.get(user=self.user).chat_id, 555)
        # отключить из кабинета нельзя
        self.assertEqual(self.api.delete("/api/my/telegram/").status_code, 405)

    def test_phone_is_required(self):
        def asks(r):
            self.assertTrue(r["reply_markup"]["keyboard"][0][0]["request_contact"])
            self.assertEqual(len(r["reply_markup"]["keyboard"]), 1)  # кнопки «Пропустить» нет

        def connected():
            with mock.patch("crm.telegram.requests.post", return_value=answer(result={"username": "b"})):
                return self.api.get("/api/my/telegram/").json()["connected"]

        self.api.force_authenticate(self.user)
        asks(self.say(f"/start {telegram.make_code(self.user, 'ru')}").json())
        asks(self.say("Пропустить").json())
        asks(self.say("/start").json())
        asks(self.say("/start old-code").json())
        asks(self.share("998935554433", owner=99))
        self.assertFalse(connected())
        with mock.patch("crm.telegram.requests.post") as post:  # без номера напоминания не идут
            self.assertEqual(send_payment_reminders(today=date(2026, 2, 7))["telegram"], 0)
        post.assert_not_called()
        r = self.share("998901234567")
        self.assertIn("Готово", r["text"])
        self.assertTrue(r["reply_markup"]["remove_keyboard"])
        self.assertTrue(connected())
        with mock.patch("crm.telegram.requests.post", return_value=answer(result={})):
            self.assertEqual(send_payment_reminders(today=date(2026, 2, 10))["telegram"], 1)

    def test_setup_command_falls_back_to_ip(self):
        calls = []

        def call(method, payload=None, timeout=10):
            calls.append((method, payload or {}))
            if method == "setWebhook" and "ip_address" not in payload:
                raise telegram.TelegramError(400, "Bad Request: bad webhook: Failed to resolve host")
            return {"username": "b", "url": ""}

        out = StringIO()
        with mock.patch("crm.telegram.call", call), mock.patch("socket.gethostbyname", return_value="1.2.3.4"):
            call_command("telegram_bot", stdout=out)
        self.assertIn("1.2.3.4", out.getvalue())
        self.assertEqual([p.get("ip_address") for m, p in calls if m == "setWebhook"], [None, "1.2.3.4"])
        self.assertIn("deleteMyCommands", [m for m, _ in calls])

    def test_shared_phone_saved_only_if_new(self):
        c = self.client_obj
        self.share("998935554433")  # бот ещё не подключён к кабинету
        c.refresh_from_db()
        self.assertEqual(c.phone2, "")
        self.link()
        self.assertIn("чужой", self.share("998935554433", owner=99)["text"])
        self.share("998901234567")  # совпадает с основным
        self.share("")
        self.share("9" * 40)
        c.refresh_from_db()
        self.assertEqual((c.phone, c.phone2, c.notes), ("+998901234567", "", ""))
        self.assertTrue(self.share("998935554433")["reply_markup"]["remove_keyboard"])
        c.refresh_from_db()
        self.assertEqual((c.phone, c.phone2), ("+998901234567", "+998 93 555 44 33"))
        self.assertEqual(AuditLog.objects.filter(model="Client", details__source="telegram").count(), 1)
        self.share("+998 93 555-44-33")  # уже записан
        # доп. телефон занят другим номером: не затираем
        self.share("998977778899")
        self.share("998977778899")
        c.refresh_from_db()
        self.assertEqual(c.phone2, "+998 93 555 44 33")
        self.assertEqual(c.notes, "Номер из Telegram: +998 97 777 88 99")

    def test_seller_sees_reminder_mark(self):
        self.link()
        with mock.patch("crm.telegram.requests.post", return_value=answer(result={})):
            send_payment_reminders(today=date(2026, 2, 7))
        self.api.force_authenticate(self.seller)
        sale = Sale.objects.get()
        rows = self.api.get(f"/api/sales/{sale.pk}/").json()["installments"]
        self.assertEqual((rows[0]["reminder"]["telegram"], rows[0]["reminder"]["push"], rows[0]["reminder"]["kind"]),
                         (True, False, "upcoming"))
        self.assertIsNone(rows[1]["reminder"])
        listed = self.api.get("/api/installments/?ordering=due_date").json()["results"]
        self.assertTrue(listed[0]["reminder"]["telegram"])
        with CaptureQueriesContext(connection) as queries:  # напоминания подгружаются одним запросом, а не по строкам
            self.api.get("/api/installments/")
        self.assertEqual(sum("crm_notification" in q["sql"] for q in queries), 1)
        # срок перенесли: старое напоминание к новой дате не относится
        sale.installments.filter(number=1).update(due_date=date(2026, 2, 20))
        self.assertIsNone(self.api.get(f"/api/sales/{sale.pk}/").json()["installments"][0]["reminder"])

    def test_bad_codes_rejected(self):
        code = telegram.make_code(self.user, "ru")
        other = User.objects.create_user("o", password="x", role=User.Role.SELLER)
        with mock.patch("crm.telegram.time.time", return_value=time.time() - telegram.CODE_MAX_AGE - 5):
            old = telegram.make_code(self.user, "ru")
        for bad in (code[:-1] + ("A" if code[-1] != "A" else "B"), old, telegram.make_code(other, "ru"),
                    "x", "ru---", "ru-!-!-!", code.replace("ru-", "uz-", 1), "ru-я-я-я"):
            self.assertEqual(self.say(f"/start {bad}").status_code, 200, bad)
        self.assertFalse(TelegramLink.objects.exists())
        User.objects.filter(pk=self.user.pk).update(is_active=False)
        self.say(f"/start {code}")
        self.assertFalse(TelegramLink.objects.exists())

    def test_webhook_needs_secret_and_survives_garbage(self):
        code = telegram.make_code(self.user, "ru")
        self.assertEqual(self.say(f"/start {code}", secret="wrong").status_code, 403)
        self.assertFalse(TelegramLink.objects.exists())
        for body in ({}, [], {"message": None}, {"message": {"chat": None}}, {"my_chat_member": {}},
                     {"message": {"chat": {"id": 1, "type": "group"}, "text": "/start"}},
                     {"message": {"chat": {"id": 1, "type": "private"}}}):
            r = self.hook.post("/api/telegram/webhook/", body, format="json",
                               HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=telegram.webhook_secret())
            self.assertEqual(r.status_code, 200, body)
        with override_settings(CLIENT_BOT_TOKEN=""):
            self.assertEqual(self.say("/start", secret="x").status_code, 403)

    def test_stop_and_block_unlink(self):
        self.link()
        self.assertIn("отключены", self.say("/stop").json()["text"])
        self.assertFalse(TelegramLink.objects.exists())
        self.link()
        self.hook.post("/api/telegram/webhook/",
                       {"my_chat_member": {"chat": {"id": 555}, "new_chat_member": {"status": "kicked"}}},
                       format="json", HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=telegram.webhook_secret())
        self.assertFalse(TelegramLink.objects.exists())

    def test_reminder_sent_once(self):
        self.link(lang="uz")
        with mock.patch("crm.telegram.requests.post", return_value=answer(result={})) as post:
            stats = send_payment_reminders(today=date(2026, 2, 7))
            send_payment_reminders(today=date(2026, 2, 7))
        self.assertEqual(stats["telegram"], 1)
        self.assertEqual(post.call_count, 1)
        sent = post.call_args.kwargs["json"]
        self.assertEqual(sent["chat_id"], 555)
        self.assertIn("To'lov yaqinlashmoqda", sent["text"])
        self.assertTrue(sent["reply_markup"]["inline_keyboard"][0][0]["url"].startswith("https://crm.example/my?sale="))
        self.assertTrue(Notification.objects.get().telegram)
        with mock.patch("crm.telegram.requests.post") as post:
            send_payment_reminders(today=date(2026, 2, 10), push=False)
        post.assert_not_called()

    def test_send_failures(self):
        self.link()
        with mock.patch("crm.telegram.time.sleep"):
            with mock.patch("crm.telegram.requests.post", side_effect=[answer(502, description="bad"), answer(result={})]):
                self.assertEqual(send_payment_reminders(today=date(2026, 2, 7))["telegram"], 1)
            error = requests.ConnectionError(f"https://api.telegram.org/bot{TOKEN}/sendMessage")
            with mock.patch("crm.telegram.requests.post", side_effect=error), self.assertLogs("crm.telegram") as logs:
                stats = send_payment_reminders(today=date(2026, 2, 10))
            self.assertEqual((stats["created"], stats["telegram"]), (1, 0))
            self.assertNotIn(TOKEN, "".join(logs.output))
        self.assertTrue(TelegramLink.objects.exists())
        with mock.patch("crm.telegram.requests.post", return_value=answer(403, description="Forbidden: bot was blocked by the user")):
            send_payment_reminders(today=date(2026, 2, 11))
        self.assertFalse(TelegramLink.objects.exists())

    def test_access_and_missing_bot(self):
        self.api.force_authenticate(self.seller)
        self.assertEqual(self.api.get("/api/my/telegram/").status_code, 403)
        self.link()
        self.api.delete(f"/api/clients/{self.client_obj.pk}/portal-access/")
        self.assertFalse(TelegramLink.objects.exists())
        self.api.force_authenticate(self.user)
        with override_settings(CLIENT_BOT_TOKEN=""), mock.patch("crm.telegram.requests.post") as post:
            self.assertFalse(self.api.get("/api/my/telegram/").json()["enabled"])
            post.assert_not_called()
        with mock.patch("crm.telegram.requests.post", side_effect=requests.Timeout) as post:
            for _ in range(2):
                self.assertFalse(self.api.get("/api/my/telegram/").json()["enabled"])
            self.assertEqual(post.call_count, 1)
