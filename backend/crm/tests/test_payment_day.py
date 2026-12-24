from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Notification, Payment, Project, Sale
from crm.notify import send_payment_reminders


class PaymentDayTests(TestCase):
    """День оплаты — отдельная договорённость, не дата договора."""

    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        project = Project.objects.create(name="P", address="A")
        block = Block.objects.create(project=project, name="1", floors=3, entrances=1)
        self.apt = Apartment.objects.create(block=block, number=1, entrance=1, floor=1, rooms=2,
                                            area=Decimal("50"), price_per_m2=Decimal("400"))
        self.buyer = Client.objects.create(full_name="Иванов", phone="+998901234567")
        self.api = APIClient()
        self.api.force_authenticate(self.seller)

    def _body(self, **kw):
        return {"apartment": self.apt.pk, "client": self.buyer.pk, "contract_number": "1",
                "contract_date": "2026-12-22", "payment_type": "installment", "down_payment": "5000",
                "months": 4, "first_due_date": "2027-01-05", "payment_day": 5, **kw}

    def _sale(self, **kw):
        r = self.api.post("/api/sales/", self._body(**kw), format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return Sale.objects.get(pk=r.json()["id"])

    def _dates(self, sale):
        return list(sale.installments.order_by("number").values_list("due_date", flat=True))

    def test_schedule_uses_payment_day_not_contract_date(self):
        sale = self._sale()
        self.assertEqual(sale.payment_day, 5)
        self.assertEqual(self._dates(sale), [date(2027, m, 5) for m in (1, 2, 3, 4)])

    def test_payment_day_required_for_installment_only(self):
        r = self.api.post("/api/sales/", self._body(payment_day=None), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("payment_day", r.json())
        self.assertEqual(self.api.post("/api/sales/", self._body(payment_day=32), format="json").status_code, 400)
        body = self._body(payment_type="full")
        del body["payment_day"], body["first_due_date"]
        self.assertEqual(self.api.post("/api/sales/", body, format="json").status_code, 201)

    def test_day_31_returns_after_short_month(self):
        rows = services.build_schedule(Decimal("400"), 4, date(2027, 2, 28), 31)
        self.assertEqual([r.due_date for r in rows],
                         [date(2027, 2, 28), date(2027, 3, 31), date(2027, 4, 30), date(2027, 5, 31)])

    def test_change_day_moves_only_unpaid_months(self):
        sale = self._sale()
        services.add_payment(sale, self.seller, amount=Decimal("4000"), kind=Payment.Kind.INSTALLMENT,
                             paid_at=date(2027, 1, 5))
        before = list(sale.installments.order_by("number").values_list("amount", "paid_amount"))
        r = self.api.post(f"/api/sales/{sale.pk}/payment-day/", {"payment_day": 31}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["payment_day"], 31)
        # январь оплачен полностью — не тронут, февраль оплачен частично — сдвинут
        self.assertEqual(self._dates(sale),
                         [date(2027, 1, 5), date(2027, 2, 28), date(2027, 3, 31), date(2027, 4, 30)])
        self.assertEqual(list(sale.installments.order_by("number").values_list("amount", "paid_amount")), before)
        log = self.api.get(f"/api/sales/{sale.pk}/history/").json()[0]
        self.assertEqual((log["action"], log["details"]["day"]), ("payment_day", "31"))

    def test_change_day_rejected_for_full_payment_and_cancelled(self):
        body = self._body(payment_type="full")
        pk = self.api.post("/api/sales/", body, format="json").json()["id"]
        url = f"/api/sales/{pk}/payment-day/"
        self.assertEqual(self.api.post(url, {"payment_day": 5}, format="json").status_code, 400)
        services.cancel_sale(Sale.objects.get(pk=pk), self.seller, "отказ")
        sale = self._sale(contract_number="2")
        services.cancel_sale(sale, self.seller, "отказ")
        r = self.api.post(f"/api/sales/{sale.pk}/payment-day/", {"payment_day": 5}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_reminders_follow_payment_day(self):
        self.api.post(f"/api/clients/{self.buyer.pk}/portal-access/")
        sale = self._sale()
        self.assertEqual(send_payment_reminders(date(2027, 1, 22), push=False)["created"], 0)  # число договора
        self.assertEqual(send_payment_reminders(date(2027, 1, 2), push=False)["created"], 1)
        services.change_payment_day(sale, 15, self.seller)
        self.assertEqual(send_payment_reminders(date(2027, 1, 5), push=False)["created"], 0)  # старый день
        self.assertEqual(send_payment_reminders(date(2027, 1, 12), push=False)["created"], 1)
        self.assertEqual(send_payment_reminders(date(2027, 1, 15), push=False)["created"], 1)
        self.assertEqual(send_payment_reminders(date(2027, 1, 16), push=False)["created"], 1)
        self.assertEqual(Notification.objects.filter(kind=Notification.Kind.OVERDUE).count(), 1)
