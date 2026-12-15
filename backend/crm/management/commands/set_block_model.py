"""Прикрепить 3D-модель (.glb) к блокам.

    python manage.py set_block_model --file demo-blok.glb            # всем блокам без модели
    python manage.py set_block_model --file blok4.glb --blocks 4      # только блоку 4
    python manage.py set_block_model --file x.glb --force             # заменить и у тех, где модель уже есть
"""

from pathlib import Path

from django.core.files import File
from django.core.management.base import BaseCommand, CommandError

from crm.models import Block


class Command(BaseCommand):
    help = "Прикрепить 3D-модель .glb к блокам"

    def add_arguments(self, parser):
        parser.add_argument("--file", required=True)
        parser.add_argument("--blocks", nargs="*", help="имена блоков; по умолчанию все")
        parser.add_argument("--force", action="store_true", help="заменить существующие модели")

    def handle(self, *args, file, blocks, force, **opts):
        path = Path(file)
        if not path.is_file() or path.suffix.lower() not in (".glb", ".gltf"):
            raise CommandError("Нужен существующий файл .glb")
        qs = Block.objects.all()
        if blocks:
            qs = qs.filter(name__in=blocks)
        done = []
        for block in qs.order_by("name"):
            if block.model_3d and not force:
                continue
            with path.open("rb") as f:
                block.model_3d.save(path.name, File(f), save=True)
            done.append(block.name)
        self.stdout.write(self.style.SUCCESS(f"Модель прикреплена к блокам: {', '.join(done) or 'нет (у всех уже есть)'}"))
