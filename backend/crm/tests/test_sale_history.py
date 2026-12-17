import tempfile
from datetime import date
from decimal import Decimal

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Payment, Project, Sale

PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(prefix="crm-test-media-"))
class SaleHistoryTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("ali", password="x", role=User.Role.SELLER, first_name="Али")
        self.seller2 = User.objects.create_user("vali", password="x", role=User.Role.SELLER, first_name="Вали")
        block = Block.objects.create(project=Project.objects.create(name="P", address="A"), name="1",
                                     floors=3, entrances=1)
        self.apt = Apartment.objects.create(block=block, number=1, entrance=1, floor=1, rooms=2,
                                            area=Decimal("50"), price_per_m2=Decimal("400"))
        self.sale = services.create_sale(
            user=self.seller, apartment=self.apt, client=Client.objects.create(full_name="К", phone="+998900000001"),
            contract_number="H1", contract_date=date(2026, 1, 10), price=Decimal("20000"), discount=Decimal("0"),
            payment_type=Sale.PaymentType.INSTALLMENT, down_payment=Decimal("5000"), months=10,
            first_due_date=date(2026, 2, 10),
        )
        self.api = APIClient()

    def _history(self, user=None):
        self.api.force_authenticate(user or self.seller)
        r = self.api.get(f"/api/sales/{self.sale.pk}/history/")
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_shows_who_created_and_who_took_payments(self):
        pay = services.add_payment(self.sale, self.seller2, amount=Decimal("1000"), kind=Payment.Kind.INSTALLMENT)
        services.cancel_payment(pay, self.seller, "ошибка")
        rows = self._history()
        got = [(r["model"], r["action"], r["user"]["username"]) for r in rows]
        self.assertIn(("Sale", "create", "ali"), got)
        self.assertIn(("Sale", "payment", "vali"), got)
        self.assertIn(("Payment", "cancel_payment", "ali"), got)
        self.assertEqual(got[0], ("Payment", "cancel_payment", "ali"))  # новые сверху

    def test_document_stays_in_history_after_delete(self):
        self.api.force_authenticate(self.seller2)
        r = self.api.post("/api/documents/", {"sale": self.sale.pk, "doc_type": "contract",
                                              "file": SimpleUploadedFile("d.pdf", PDF, "application/pdf")})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.api.delete(f"/api/documents/{r.json()['id']}/").status_code, 204)
        docs = [(x["action"], x["user"]["username"]) for x in self._history() if x["model"] == "Document"]
        self.assertEqual(docs, [("delete", "vali"), ("create", "vali")])

    def test_other_sale_not_mixed_in(self):
        apt2 = Apartment.objects.create(block=self.apt.block, number=2, entrance=1, floor=1, rooms=1,
                                        area=Decimal("30"), price_per_m2=Decimal("400"))
        services.create_sale(
            user=self.seller2, apartment=apt2, client=Client.objects.create(full_name="Д", phone="+998900000002"),
            contract_number="H2", contract_date=date(2026, 1, 10), price=apt2.price, discount=Decimal("0"),
            payment_type=Sale.PaymentType.FULL, down_payment=apt2.price, months=0, first_due_date=None,
        )
        self.assertEqual([r["user"]["username"] for r in self._history()], ["ali"])

    def test_client_cannot_read(self):
        client_user = User.objects.create_user("c", password="x", role=User.Role.CLIENT, client=self.sale.client)
        self.api.force_authenticate(client_user)
        self.assertEqual(self.api.get(f"/api/sales/{self.sale.pk}/history/").status_code, 403)
