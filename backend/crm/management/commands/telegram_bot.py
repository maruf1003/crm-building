"""Подключить Telegram-бота для клиентов к сайту (после того как CLIENT_BOT_TOKEN записан в .env).

    python manage.py telegram_bot            — проверить токен и включить приём сообщений
    python manage.py telegram_bot --status   — только показать состояние
    python manage.py telegram_bot --off      — выключить приём сообщений
"""

import socket
from urllib.parse import urlparse

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from crm import telegram
from crm.models import TelegramLink


class Command(BaseCommand):
    help = "Подключить Telegram-бота для клиентов"

    def add_arguments(self, parser):
        parser.add_argument("--status", action="store_true")
        parser.add_argument("--off", action="store_true")

    def handle(self, *args, **opts):
        if not telegram.configured():
            raise CommandError("CLIENT_BOT_TOKEN не задан в .env.")
        try:
            me = telegram.call("getMe")
            self.stdout.write(f"Бот: @{me['username']}")
            if opts["off"]:
                telegram.call("deleteWebhook")
                self.stdout.write("Приём сообщений выключен.")
                return
            if not opts["status"]:
                self._connect(telegram.call("getWebhookInfo"))
            info = telegram.call("getWebhookInfo")
        except telegram.TelegramError as exc:
            hint = " Проверьте токен." if exc.status in (401, 404) else ""
            raise CommandError(f"Telegram ответил ошибкой: {exc}.{hint}")
        self.stdout.write(f"Адрес приёма: {info.get('url') or 'не задан'}")
        self.stdout.write(f"Ждут доставки: {info.get('pending_update_count', 0)}")
        if info.get("last_error_message"):
            self.stdout.write(self.style.WARNING(f"Последняя ошибка: {info['last_error_message']}"))
        self.stdout.write(f"Подключено клиентов: {TelegramLink.objects.filter(confirmed=True).count()}")

    def _connect(self, current):
        if not settings.SITE_URL.startswith("https://"):
            raise CommandError("Нужен адрес сайта с https:// (SITE_URL или CORS_ALLOWED_ORIGINS в .env).")
        url = settings.SITE_URL + telegram.WEBHOOK_PATH
        if current.get("url") and current["url"] != url:
            raise CommandError(f"Этот бот уже подключён к другому адресу: {current['url']}. "
                               "Если он больше не нужен, сначала выполните telegram_bot --off.")
        hook = {"url": url, "secret_token": telegram.webhook_secret(), "allowed_updates": ["message", "my_chat_member"]}
        try:
            telegram.call("setWebhook", hook)
        except telegram.TelegramError as exc:
            if "resolve host" not in exc.description:
                raise
            # DNS Telegram не находит домен, хотя он работает: передаём IP сами
            ip = socket.gethostbyname(urlparse(url).hostname)
            telegram.call("setWebhook", {**hook, "ip_address": ip})
            self.stdout.write(self.style.WARNING(f"Telegram не нашёл домен через свой DNS, подключено через IP {ip}."))
        for lang in ("", "uz"):  # меню команд у бота нет
            telegram.call("deleteMyCommands", {"language_code": lang})
        self.stdout.write(self.style.SUCCESS("Бот подключён."))
