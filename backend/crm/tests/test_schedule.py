from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Payment, Project, Sale


class BuildScheduleTests(TestCase):
    def test_even_split_with_remainder_in_last_month(self):
        rows = services.build_schedule(Decimal("10000.50"), 3, date(2026, 1, 31))
        self.assertEqual([r.amount for r in rows], [Decimal("3333"), Decimal("3333"), Decimal("3334.50")])
        self.assertEqual(sum(r.amount for r in rows), Decimal("10000.50"))
        # 31 января → 28 февраля → 31 марта
        self.assertEqual([r.due_date for r in rows], [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31)])

    def test_many_random_cases_keep_total(self):
        for amount in ["1", "99.99", "12345.67", "250000"]:
            for months in [1, 5, 12, 37, 120]:
                rows = services.build_schedule(Decimal(amount), months, date(2026, 5, 15))
                self.assertEqual(len(rows), months)
                self.assertEqual(sum(r.amount for r in rows), Decimal(amount))
                self.assertTrue(all(r.amount >= 0 for r in rows))


class SaleFlowTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        self.admin = User.objects.create_user("a", password="x", role=User.Role.ADMIN)
        project = Project.objects.create(name="P", address="A")
        self.block = Block.objects.create(project=project, name="1", floors=5, entrances=2)
        self.apt = Apartment.objects.create(
            block=self.block, number=1, entrance=1, floor=1, rooms=2, area=Decimal("50"), price_per_m2=Decimal("400")
        )
        self.client_obj = Client.objects.create(full_name="Иванов", phone="+998901234567")

    def _sale(self, **kw):
        params = dict(
            user=self.seller, apartment=self.apt, client=self.client_obj, contract_number="1",
            contract_date=date(2026, 1, 10), price=self.apt.price, discount=Decimal("0"),
            payment_type=Sale.PaymentType.INSTALLMENT, down_payment=Decimal("5000"), months=10,
            first_due_date=date(2026, 2, 10),
        )
        params.update(kw)
        return services.create_sale(**params)

    def test_price_auto_computed(self):
        self.assertEqual(self.apt.price, Decimal("20000.00"))

    def test_create_sale_builds_schedule_and_marks_sold(self):
        sale = self._sale()
        self.assertEqual(sale.installments.count(), 10)
        self.assertEqual(sum(i.amount for i in sale.installments.all()), Decimal("15000"))
        self.apt.refresh_from_db()
        self.assertEqual(self.apt.status, Apartment.Status.SOLD)
        self.assertEqual(services.total_paid(sale), Decimal("5000"))

    def test_payment_fifo_and_overdue(self):
        sale = self._sale()
        services.add_payment(sale, self.seller, amount=Decimal("2000"), kind=Payment.Kind.INSTALLMENT,
                             paid_at=date(2026, 2, 10))
        inst = list(sale.installments.order_by("number"))
        self.assertEqual(inst[0].paid_amount, Decimal("1500"))
        self.assertEqual(inst[1].paid_amount, Decimal("500"))
        summary = services.sale_summary(sale, today=date(2026, 4, 11))
        # март: 1000 недоплачено, апрель 10: 1500 → итого 2500 просрочено
        self.assertEqual(summary["overdue_amount"], Decimal("2500"))
        self.assertEqual(summary["overdue_months"], 2)
        self.assertEqual(summary["debt"], Decimal("13000"))

    def test_edit_schedule_must_match_remainder(self):
        sale = self._sale()
        from rest_framework.exceptions import ValidationError

        with self.assertRaises(ValidationError):
            services.replace_schedule(sale, [{"due_date": date(2026, 2, 1), "amount": Decimal("100")}], self.seller)
        services.replace_schedule(
            sale,
            [{"due_date": date(2026, 2, 1), "amount": Decimal("10000")},
             {"due_date": date(2026, 6, 1), "amount": Decimal("5000")}],
            self.seller,
        )
        self.assertEqual(sale.installments.count(), 2)
        self.assertEqual(sale.months, 2)

    def test_regenerate_and_complete(self):
        sale = self._sale()
        services.regenerate_schedule(sale, self.seller, months=3)
        self.assertEqual([i.amount for i in sale.installments.order_by("number")], [5000, 5000, 5000])
        services.add_payment(sale, self.seller, amount=Decimal("15000"), kind=Payment.Kind.INSTALLMENT)
        sale.refresh_from_db()
        self.assertEqual(sale.status, Sale.Status.COMPLETED)

    def test_cancel_sale_frees_apartment_and_cannot_double_sell(self):
        sale = self._sale()
        from rest_framework.exceptions import ValidationError

        with self.assertRaises(ValidationError):
            self._sale(contract_number="2")
        services.cancel_sale(sale, self.seller, "Клиент отказался")
        self.apt.refresh_from_db()
        self.assertEqual(self.apt.status, Apartment.Status.FREE)
        self._sale(contract_number="2")

    def test_several_apartments_in_one_contract(self):
        from rest_framework.exceptions import ValidationError

        other = Apartment.objects.create(block=self.apt.block, number=99, entrance=1, floor=1, rooms=1,
                                         area=Decimal("30"), price_per_m2=Decimal("400"))
        sale = self._sale(extra_apartments=[other], price=Decimal("26000"), price_per_m2=Decimal("325"))
        other.refresh_from_db()
        self.assertEqual(other.status, Apartment.Status.SOLD)
        self.assertEqual(sale.total_area, self.apt.area + other.area)
        self.assertEqual(sum(i.amount for i in sale.installments.all()), Decimal("21000"))
        with self.assertRaises(ValidationError):
            self._sale(apartment=other, contract_number="2")
        services.cancel_sale(sale, self.seller, "отказ")
        other.refresh_from_db()
        self.assertEqual(other.status, Apartment.Status.FREE)

    def test_cancel_payment_reallocates(self):
        sale = self._sale()
        p = services.add_payment(sale, self.seller, amount=Decimal("1500"), kind=Payment.Kind.INSTALLMENT)
        services.cancel_payment(p, self.seller, "ошибка")
        self.assertEqual(sale.installments.get(number=1).paid_amount, 0)


class ApiPermissionTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        self.admin = User.objects.create_user("a", password="x", role=User.Role.ADMIN)
        self.api = APIClient()

    def test_anonymous_denied(self):
        self.assertEqual(self.api.get("/api/clients/").status_code, 401)

    def test_admin_read_only(self):
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.get("/api/clients/").status_code, 200)
        r = self.api.post("/api/clients/", {"full_name": "X", "phone": "+998901234567"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_seller_can_write_and_full_flow(self):
        self.api.force_authenticate(self.seller)
        p = self.api.post("/api/projects/", {"name": "P", "address": "A"}, format="json").json()
        b = self.api.post("/api/blocks/", {"project": p["id"], "name": "1", "floors": 3, "entrances": 1}, format="json").json()
        r = self.api.post("/api/apartments/bulk-create/", {
            "block": b["id"], "entrances": [1], "floor_from": 1, "floor_to": 3, "price_per_m2": "400",
            "layout": [{"rooms": 1, "area": 30}, {"rooms": 2, "area": 50}],
        }, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        apt_id = r.json()[1]["id"]
        r = self.api.post("/api/sales/", {
            "apartment": apt_id, "new_client": {"full_name": "Петров", "phone": "+998901112233"},
            "contract_number": "C-1", "contract_date": "2026-01-01", "payment_type": "installment",
            "down_payment": "4000", "months": 4, "first_due_date": "2026-02-01", "payment_day": 1,
        }, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        sale = r.json()
        self.assertEqual(len(sale["installments"]), 4)
        self.assertEqual(sale["summary"]["debt"], 16000)
        r = self.api.post("/api/payments/", {"sale": sale["id"], "amount": "4000", "kind": "installment",
                                             "paid_at": "2026-02-01"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        r = self.api.get("/api/reports/schedule.xlsx")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.api.get("/api/dashboard/").status_code, 200)
        r = self.api.get("/api/apartments/?rooms=2&status=sold")
        self.assertEqual(r.json()["count"], 1)

    def test_floor_validation(self):
        self.api.force_authenticate(self.seller)
        p = self.api.post("/api/projects/", {"name": "P", "address": "A"}, format="json").json()
        b = self.api.post("/api/blocks/", {"project": p["id"], "name": "1", "floors": 3, "entrances": 1}, format="json").json()
        r = self.api.post("/api/apartments/", {"block": b["id"], "number": 1, "entrance": 1, "floor": 9, "rooms": 2,
                                               "area": "50", "price_per_m2": "400"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("floor", r.json())

    def test_bad_file_rejected(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        self.api.force_authenticate(self.seller)
        p = self.api.post("/api/projects/", {"name": "P", "address": "A"}, format="json").json()
        fake = SimpleUploadedFile("model.glb", b"not a glb", content_type="model/gltf-binary")
        r = self.api.post("/api/blocks/", {"project": p["id"], "name": "1", "floors": 3, "entrances": 1,
                                           "model_3d": fake}, format="multipart")
        self.assertEqual(r.status_code, 400)
        exe = SimpleUploadedFile("virus.exe", b"MZ", content_type="application/octet-stream")
        r = self.api.post("/api/blocks/", {"project": p["id"], "name": "2", "floors": 3, "entrances": 1,
                                           "model_3d": exe}, format="multipart")
        self.assertEqual(r.status_code, 400)
