import io
import tempfile
from datetime import date
from decimal import Decimal
from unittest import mock

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from accounts.models import User
from crm import services
from crm.contract import ASSETS
from crm.models import Apartment, AuditLog, Block, Client, Project, Sale


def png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (4, 4), (0, 0, 255, 128)).save(buf, "PNG")
    return buf.getvalue()


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(prefix="crm-test-media-"))
class ContractTests(TestCase):
    def setUp(self):
        self.seller = User.objects.create_user("ali", password="x", role=User.Role.SELLER)
        block = Block.objects.create(project=Project.objects.create(name="Sultan Saray", address="A"), name="5",
                                     floors=9, entrances=3, completion_date=date(2027, 12, 30))
        self.apt = Apartment.objects.create(block=block, number=17, entrance=2, floor=2, rooms=1,
                                            area=Decimal("33.54"), price_per_m2=Decimal("387.6"))
        self.client_obj = Client.objects.create(full_name="Yusupova Maxliyo", phone="+998504043086",
                                                passport="AB1234567")
        self.sale = services.create_sale(
            user=self.seller, apartment=self.apt, client=self.client_obj, contract_number="C17",
            contract_date=date(2026, 12, 11), price=Decimal("13000"), discount=Decimal("0"),
            payment_type=Sale.PaymentType.INSTALLMENT, down_payment=Decimal("6000"), months=36,
            first_due_date=date(2027, 1, 11),
        )
        self.api = APIClient()
        for name in ASSETS.values():
            if default_storage.exists(name):
                default_storage.delete(name)

    def _get(self, user=None):
        self.api.force_authenticate(user or self.seller)
        return self.api.get(f"/api/sales/{self.sale.pk}/contract/")

    def test_contract_data(self):
        r = self._get()
        self.assertEqual(r.status_code, 200, r.content)
        d = r.json()
        self.assertEqual(d["contract_number"], "C17")
        self.assertEqual(d["contract_date"], "2026-12-11")
        self.assertEqual(d["client"]["full_name"], "Yusupova Maxliyo")
        self.assertEqual(d["client"]["passport"], "AB1234567")
        self.assertEqual(d["apartments"], [{"project": "Sultan Saray", "block": "5", "entrance": 2, "floor": 2,
                                            "number": 17, "rooms": 1, "area": "33.54"}])
        self.assertEqual(d["completion_date"], "2027-12-30")
        self.assertEqual(Decimal(d["total"]), Decimal("13000"))
        self.assertEqual(Decimal(d["down_payment"]), Decimal("6000"))
        self.assertEqual(len(d["installments"]), 36)
        self.assertEqual(sum(Decimal(i["amount"]) for i in d["installments"]), Decimal("7000"))
        self.assertEqual([i["number"] for i in d["installments"]], list(range(1, 37)))
        self.assertIsNone(d["sign"])
        self.assertIsNone(d["stamp"])
        self.assertTrue(AuditLog.objects.filter(model="Sale", object_id=str(self.sale.pk), action="contract").exists())

    def test_assets_are_embedded_as_data_uri(self):
        default_storage.save(ASSETS["sign"], ContentFile(png_bytes()))
        d = self._get().json()
        self.assertTrue(d["sign"].startswith("data:image/png;base64,"))
        self.assertIsNone(d["stamp"])

    def test_admin_can_read_client_cannot(self):
        admin = User.objects.create_user("boss", password="x", role=User.Role.ADMIN)
        self.assertEqual(self._get(admin).status_code, 200)
        client_user = User.objects.create_user("kl", password="x", role=User.Role.CLIENT, client=self.client_obj)
        self.assertEqual(self._get(client_user).status_code, 403)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(f"/api/sales/{self.sale.pk}/contract/").status_code, 401)

    def _stdin(self, data: bytes):
        fake = mock.MagicMock()
        fake.isatty.return_value = False
        fake.buffer = io.BytesIO(data)
        return mock.patch("sys.stdin", fake)

    def test_command_saves_png_and_rejects_other(self):
        with self._stdin(png_bytes()):
            call_command("contract_assets", "stamp", stdout=io.StringIO())
        self.assertTrue(default_storage.exists(ASSETS["stamp"]))
        with self._stdin(png_bytes()):  # повторная загрузка заменяет файл, а не создаёт копию
            call_command("contract_assets", "stamp", stdout=io.StringIO())
        self.assertTrue(default_storage.exists(ASSETS["stamp"]))
        with self._stdin(b"not an image"), self.assertRaises(CommandError):
            call_command("contract_assets", "sign", stdout=io.StringIO())
        call_command("contract_assets", "stamp", "--delete", stdout=io.StringIO())
        self.assertFalse(default_storage.exists(ASSETS["stamp"]))
