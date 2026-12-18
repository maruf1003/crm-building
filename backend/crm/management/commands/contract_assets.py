"""Загрузка подписи директора и печати компании для печатного договора.

    docker compose --env-file backend/.env exec -T backend python manage.py contract_assets sign  < sign.png
    docker compose --env-file backend/.env exec -T backend python manage.py contract_assets stamp < stamp.png
    docker compose --env-file backend/.env exec -T backend python manage.py contract_assets          # что загружено
    docker compose --env-file backend/.env exec -T backend python manage.py contract_assets sign --delete

Файл читается из stdin (PNG, лучше с прозрачным фоном) и сохраняется в хранилище медиафайлов
вне git. Наружу по ссылке он не раздаётся — только внутри API договора для сотрудников.
"""

import io
import sys

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand, CommandError
from PIL import Image

from crm.contract import ASSETS

MAX_BYTES = 3 * 1024 * 1024


class Command(BaseCommand):
    help = "Подпись (sign) и печать (stamp) для договора: PNG из stdin."

    def add_arguments(self, parser):
        parser.add_argument("kind", nargs="?", choices=sorted(ASSETS))
        parser.add_argument("--delete", action="store_true", help="удалить загруженный файл")

    def handle(self, kind=None, delete=False, **opts):
        if not kind:
            for k, name in ASSETS.items():
                state = "загружено" if default_storage.exists(name) else "нет"
                self.stdout.write(f"{k}: {state}")
            return
        name = ASSETS[kind]
        if delete:
            if default_storage.exists(name):
                default_storage.delete(name)
            self.stdout.write(self.style.SUCCESS(f"{kind}: удалено"))
            return

        if sys.stdin.isatty():
            raise CommandError(f"Передайте файл через stdin: ... contract_assets {kind} < файл.png")
        data = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise CommandError("Файл больше 3 МБ.")
        try:
            img = Image.open(io.BytesIO(data))
            img.verify()
        except Exception:
            raise CommandError("Это не изображение.")
        if img.format != "PNG":
            raise CommandError(f"Нужен PNG, получен {img.format}.")

        if default_storage.exists(name):
            default_storage.delete(name)
        saved = default_storage.save(name, ContentFile(data))
        if saved != name:  # хранилище переименовало файл — договор его не найдёт
            default_storage.delete(saved)
            raise CommandError(f"Хранилище сохранило файл как {saved}, а не {name}.")
        self.stdout.write(self.style.SUCCESS(f"{kind}: сохранено ({len(data) // 1024} КБ)"))
