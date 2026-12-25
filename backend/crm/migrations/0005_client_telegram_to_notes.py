"""Поле «Telegram» у клиента убираем. Что в нём записано, сохраняем в заметках, чтобы ничего не потерять."""

from django.db import migrations


def to_notes(apps, schema_editor):
    Client = apps.get_model("crm", "Client")
    for c in Client.objects.exclude(telegram="").iterator():
        c.notes = f"{c.notes}\nTelegram: {c.telegram}".strip()
        c.save(update_fields=["notes"])


class Migration(migrations.Migration):
    dependencies = [("crm", "0004_telegram_link")]
    operations = [migrations.RunPython(to_notes, migrations.RunPython.noop)]
