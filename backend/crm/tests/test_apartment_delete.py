from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Project, Sale


class ApartmentDeleteTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("s", password="x", role=User.Role.SELLER)
        self.admin = User.objects.create_user("a", password="x", role=User.Role.ADMIN)
        block = Block.objects.create(project=Project.objects.create(name="P", address="A"), name="1",
                                     floors=3, entrances=1)
        self.block = block
        self.free = self._apt(1)
        self.api = APIClient()
        self.api.force_authenticate(self.seller)

    def _apt(self, number):
        return Apartment.objects.create(block=self.block, number=number, entrance=1, floor=1, rooms=2,
                                        area=Decimal("50"), price_per_m2=Decimal("400"))

    def _sale(self, apartment, extra=()):
        sale = services.create_sale(
            user=self.seller, apartment=apartment, client=Client.objects.create(full_name="К", phone="+998900000000"),
            contract_number=f"N{apartment.number}", contract_date=date(2026, 1, 10), price=Decimal("20000"),
            discount=Decimal("0"), payment_type=Sale.PaymentType.FULL, down_payment=Decimal("20000"), months=0,
            first_due_date=None,
        )
        sale.extra_apartments.add(*extra)
        return sale

    def test_seller_deletes_free_apartment(self):
        r = self.api.delete(f"/api/apartments/{self.free.pk}/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(Apartment.objects.filter(pk=self.free.pk).exists())

    def test_admin_cannot_delete(self):
        self.api.force_authenticate(self.admin)
        r = self.api.delete(f"/api/apartments/{self.free.pk}/")
        self.assertEqual(r.status_code, 403)
        self.assertTrue(Apartment.objects.filter(pk=self.free.pk).exists())

    def test_apartment_with_sale_is_kept(self):
        self._sale(self.free)
        r = self.api.delete(f"/api/apartments/{self.free.pk}/")
        self.assertEqual(r.status_code, 400)
        self.assertTrue(Apartment.objects.filter(pk=self.free.pk).exists())

    def test_extra_apartment_of_sale_is_kept(self):
        extra = self._apt(2)
        sale = self._sale(self.free, extra=[extra])
        r = self.api.delete(f"/api/apartments/{extra.pk}/")
        self.assertEqual(r.status_code, 400)
        self.assertIn(extra, sale.extra_apartments.all())
