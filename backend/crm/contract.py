"""Данные для печатного договора («Турар-жой қурилишига сармоя киритиш шартномаси»).

Текст договора — во фронтенде (страница печати), здесь только данные продажи
и изображения подписи директора и печати компании.

Подпись и печать НЕ хранятся в git (репозиторий публичный): их кладут в хранилище
медиафайлов командой `python manage.py contract_assets sign < sign.png` и отдают
только сотрудникам — внутри ответа API как data-URI, без публичной ссылки.
"""

import base64

from django.core.files.storage import default_storage

from .models import Sale

ASSETS = {
    "sign": "private/contract/sign.png",
    "stamp": "private/contract/stamp.png",
}


def asset_data_uri(kind: str) -> str | None:
    name = ASSETS[kind]
    try:
        if not default_storage.exists(name):
            return None
        with default_storage.open(name, "rb") as f:
            data = f.read()
    except Exception:  # хранилище недоступно — договор печатается без подписи
        return None
    return "data:image/png;base64," + base64.b64encode(data).decode()


def contract_data(sale: Sale) -> dict:
    apartments = sale.all_apartments
    completion = [a.block.completion_date for a in apartments if a.block.completion_date]
    client = sale.client
    return {
        "id": sale.pk,
        "contract_number": sale.contract_number,
        "contract_date": sale.contract_date.isoformat(),
        "status": sale.status,
        "client": {
            "full_name": client.full_name,
            "phone": client.phone,
            "passport": client.passport,
            "address": client.address,
        },
        "apartments": [
            {
                "project": a.block.project.name,
                "block": a.block.name,
                "entrance": a.entrance,
                "floor": a.floor,
                "number": a.number,
                "rooms": a.rooms,
                "area": str(a.area),
            }
            for a in apartments
        ],
        "completion_date": max(completion).isoformat() if completion else None,
        "payment_type": sale.payment_type,
        "total": str(sale.total),
        "down_payment": str(sale.down_payment),
        "months": sale.months,
        "installments": [
            {"number": i.number, "due_date": i.due_date.isoformat(), "amount": str(i.amount)}
            for i in sorted(sale.installments.all(), key=lambda i: i.number)
        ],
        "sign": asset_data_uri("sign"),
        "stamp": asset_data_uri("stamp"),
    }
