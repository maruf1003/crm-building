"""Ежедневная рассылка напоминаний о платежах клиентам (кабинет + push).

Запуск: python manage.py send_payment_reminders [--date 2026-12-20] [--no-push]
На сервере — раз в день (cron / Vercel Cron → /api/cron/reminders/).
"""

from datetime import date

from django.core.management.base import BaseCommand

from crm.notify import send_payment_reminders


class Command(BaseCommand):
    help = "Напомнить клиентам о близком платеже и о просрочке"

    def add_arguments(self, parser):
        parser.add_argument("--date", type=date.fromisoformat, help="считать «сегодня» этой датой (для проверки)")
        parser.add_argument("--no-push", action="store_true", help="только уведомления в кабинете, без push и Telegram")

    def handle(self, *args, **opts):
        stats = send_payment_reminders(today=opts["date"], push=not opts["no_push"])
        self.stdout.write(self.style.SUCCESS(
            f"Проверено строк графика: {stats['checked']}, новых уведомлений: {stats['created']}, "
            f"доставлено push: {stats['pushed']}, в Telegram: {stats['telegram']}"
        ))
