"""Напоминания клиентам о платежах: уведомление в кабинете + Web Push + Telegram (crm/telegram.py).

Web Push (стандарт VAPID) работает без сторонних аккаунтов: Chrome/Android, Edge, Firefox,
Safari на Mac и iPhone (iOS 16.4+, если сайт установлен на экран «Домой»).
Ключи: `python manage.py vapid_keys` → VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY в .env.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from . import telegram
from .models import Installment, Notification, PushSubscription, Sale

log = logging.getLogger(__name__)

#: за сколько дней предупреждать о платеже
REMIND_BEFORE_DAYS = 3
#: на какой день просрочки напоминать (дальше — каждую неделю)
OVERDUE_DAYS = (1, 3, 7)

TEXTS = {
    "ru": {
        Notification.Kind.UPCOMING: ("Скоро платёж", "Через {days} дн., {date}, платёж ${amount} по договору №{contract}."),
        Notification.Kind.DUE_TODAY: ("Сегодня день платежа", "Сегодня, {date}, платёж ${amount} по договору №{contract}."),
        Notification.Kind.OVERDUE: (
            "Вы забыли оплатить",
            "Платёж ${amount} за {date} по договору №{contract} просрочен на {late} дн. Пожалуйста, оплатите.",
        ),
    },
    "uz": {
        Notification.Kind.UPCOMING: ("To'lov yaqinlashmoqda", "{days} kundan keyin, {date}, №{contract} shartnoma bo'yicha ${amount} to'lov."),
        Notification.Kind.DUE_TODAY: ("Bugun to'lov kuni", "Bugun, {date}, №{contract} shartnoma bo'yicha ${amount} to'lov."),
        Notification.Kind.OVERDUE: (
            "To'lovni unutdingiz",
            "№{contract} shartnoma bo'yicha {date} dagi ${amount} to'lov {late} kun kechikdi. Iltimos, to'lang.",
        ),
    },
}


def money(value: Decimal) -> str:
    return f"{value:,.2f}".replace(".00", "")


def render(kind: str, data: dict, lang: str = "ru") -> tuple[str, str]:
    title, body = TEXTS.get(lang, TEXTS["ru"]).get(kind, (data.get("title", ""), data.get("body", "")))
    return title, body.format(**data)


@dataclass
class Plan:
    kind: str
    key: str
    data: dict


def plan_for(inst: Installment, today: date) -> Plan | None:
    """Нужно ли сегодня напомнить по этой строке графика, и каким сообщением."""
    remaining = inst.amount - inst.paid_amount
    if remaining <= 0:
        return None
    days = (inst.due_date - today).days
    data = {
        "amount": money(remaining), "date": inst.due_date.strftime("%d.%m.%Y"),
        "contract": inst.sale.contract_number, "sale": inst.sale_id, "days": days, "late": -days,
    }
    if days == REMIND_BEFORE_DAYS:
        return Plan(Notification.Kind.UPCOMING, f"up:{inst.pk}:{inst.due_date}", data)
    if days == 0:
        return Plan(Notification.Kind.DUE_TODAY, f"today:{inst.pk}:{inst.due_date}", data)
    late = -days
    if late in OVERDUE_DAYS or (late > OVERDUE_DAYS[-1] and late % 7 == 0):
        return Plan(Notification.Kind.OVERDUE, f"late:{inst.pk}:{inst.due_date}:{late}", data)
    return None


def push_configured() -> bool:
    return bool(settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY)


def send_push(user, payload_for_lang) -> int:
    """Отправить push на все устройства пользователя. Возвращает, на сколько устройств доставлено."""
    if not push_configured():
        return 0
    from pywebpush import WebPushException, webpush

    delivered = 0
    for sub in PushSubscription.objects.filter(user=user):
        payload = payload_for_lang(sub.lang)
        try:
            webpush(
                subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data=json.dumps(payload, ensure_ascii=False),
                vapid_private_key=settings.VAPID_PRIVATE_KEY,
                vapid_claims={"sub": settings.VAPID_SUBJECT},
                ttl=24 * 3600,
                headers={"Urgency": "high"},  # иначе Android придержит push, пока телефон спит и приложение закрыто
                timeout=10,
            )
        except WebPushException as exc:
            status = getattr(exc.response, "status_code", None)
            if status in (404, 410):  # устройство отписалось или подписка устарела
                sub.delete()
            else:
                log.warning("web push failed (%s) for user %s", status, user.pk)
            continue
        except Exception:  # сеть и т.п. — не роняем рассылку
            log.exception("web push error for user %s", user.pk)
            continue
        PushSubscription.objects.filter(pk=sub.pk).update(last_ok_at=timezone.now())
        delivered += 1
    return delivered


def notify(user, kind: str, key: str, data: dict, installment=None, push: bool = True) -> Notification | None:
    """Создать уведомление (не чаще одного раза на ключ) и отправить push и в Telegram."""
    title, body = render(kind, data, "ru")
    try:
        with transaction.atomic():
            note = Notification.objects.create(
                user=user, installment=installment, kind=kind, key=key, title=title, body=body, data=data,
            )
    except IntegrityError:
        return None  # уже напоминали
    if push:

        def payload(lang):
            t, b = render(kind, data, lang)
            return {"title": t, "body": b, "tag": key, "url": "/my?chat=1", "id": note.pk}

        delivered = send_push(user, payload)
        if delivered:
            Notification.objects.filter(pk=note.pk).update(pushed=delivered)
        path = f"/my?sale={data['sale']}" if data.get("sale") else "/my"
        if telegram.send_reminder(user, lambda lang: render(kind, data, lang), path):
            Notification.objects.filter(pk=note.pk).update(telegram=True)
    return note


def send_payment_reminders(today: date | None = None, push: bool = True) -> dict:
    """Ежедневная рассылка: за 3 дня, в день платежа, и при просрочке (1, 3, 7 дней, затем раз в неделю)."""
    today = today or timezone.localdate()
    from accounts.models import User

    stats = {"checked": 0, "created": 0, "pushed": 0, "telegram": 0}
    rows = (
        Installment.objects.filter(
            paid_amount__lt=F("amount"),
            sale__status=Sale.Status.ACTIVE,
            sale__client__portal_user__is_active=True,
            sale__client__portal_user__role=User.Role.CLIENT,
        )
        .select_related("sale__client__portal_user")
        .order_by("due_date")
    )
    for inst in rows.iterator():
        stats["checked"] += 1
        plan = plan_for(inst, today)
        if not plan:
            continue
        note = notify(inst.sale.client.portal_user, plan.kind, plan.key, plan.data, installment=inst, push=push)
        if note:
            stats["created"] += 1
            note.refresh_from_db(fields=["pushed", "telegram"])
            stats["pushed"] += note.pushed
            stats["telegram"] += note.telegram
    return stats
