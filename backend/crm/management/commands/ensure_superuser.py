"""Создаёт или обновляет суперпользователя без интерактивного ввода.

    python manage.py ensure_superuser --username admin --password '...'
Пароль не проверяется валидаторами сложности — смените его после первого входа.
"""

from django.core.management.base import BaseCommand

from accounts.models import User


class Command(BaseCommand):
    help = "Создать/обновить суперпользователя"

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True)
        parser.add_argument("--password", required=True)
        parser.add_argument("--email", default="")

    def handle(self, *args, username, password, email, **opts):
        user, created = User.objects.get_or_create(username=username)
        user.is_superuser = True
        user.is_staff = True
        user.is_active = True
        user.role = User.Role.SELLER
        if email:
            user.email = email
        user.set_password(password)
        user.save()
        self.stdout.write(self.style.SUCCESS(f"{'Создан' if created else 'Обновлён'} суперпользователь {username}"))
