"""Личный кабинет клиента (роль «Клиент») и выдача доступа к нему сотрудником.

Клиент видит только свои договоры: квартиры, первый взнос, график, оплаченные месяцы,
сколько оплачено и сколько осталось ($ и %), а также свои уведомления.
"""

import hmac
import re
import secrets
from decimal import Decimal

from django.conf import settings
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import permissions, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from accounts.permissions import IsClient, IsSellerOrReadOnly

from . import telegram
from .models import ZERO, Client, Installment, Notification, Payment, PushSubscription, Sale, TelegramLink
from .notify import push_configured, render, send_payment_reminders
from .selectors import annotate_sales

HUNDRED = Decimal("100")


def _pct(part: Decimal, whole: Decimal) -> float:
    if not whole:
        return 0.0
    return float((part * HUNDRED / whole).quantize(Decimal("0.1")))


def _sale_card(sale: Sale, today) -> dict:
    total = sale.total_amount
    paid = min(sale.paid_total, total)
    remaining = max(total - paid, ZERO)
    installments = sorted(sale.installments.all(), key=lambda i: i.number)
    rows = []
    for i in installments:
        rows.append({
            "number": i.number, "due_date": i.due_date, "amount": i.amount, "paid_amount": i.paid_amount,
            "remaining": i.remaining, "status": i.status_on(today), "paid_date": i.paid_date,
        })
    nxt = next((r for r in rows if r["remaining"] > 0 and r["due_date"] >= today), None)
    overdue_rows = [r for r in rows if r["status"] == Installment.Status.OVERDUE]
    apts = sale.all_apartments
    return {
        "id": sale.pk,
        "contract_number": sale.contract_number,
        "contract_date": sale.contract_date,
        "status": sale.status,
        "payment_type": sale.payment_type,
        "apartments": [
            {
                "project": a.block.project.name, "block": a.block.name, "number": a.number,
                "entrance": a.entrance, "floor": a.floor, "rooms": a.rooms, "area": a.area,
                "completion_date": a.block.completion_date,
            }
            for a in apts
        ],
        "apartments_label": sale.apartments_label,
        "total_area": sale.total_area,
        "price_per_m2": sale.price_per_m2,
        "price": sale.price,
        "discount": sale.discount,
        "total": total,
        "down_payment": sale.down_payment,
        "down_paid": min(sale.down_paid, sale.down_payment) if sale.down_payment else sale.down_paid,
        "months": sale.months,
        "payment_day": sale.payment_day,
        "monthly_amount": sale.monthly_amount,
        "paid": paid,
        "remaining": remaining,
        "paid_percent": _pct(paid, total),
        "remaining_percent": round(100 - _pct(paid, total), 1) if total else 0.0,
        "months_closed": sum(1 for r in rows if r["status"] == Installment.Status.PAID),
        "overdue_amount": sale.overdue_total,
        "overdue_months": len(overdue_rows),
        "next_due": {"date": nxt["due_date"], "amount": nxt["remaining"]} if nxt else None,
        "installments": rows,
        "payments": [
            {"paid_at": p.paid_at, "amount": p.amount, "kind": p.kind, "method": p.method,
             "receipt_number": p.receipt_number}
            for p in sale.payments.all() if not p.is_cancelled
        ],
    }


class MyCabinetView(APIView):
    permission_classes = [IsClient]

    @extend_schema(tags=["кабинет клиента"], summary="Мои покупки, график и оплаты", responses=dict)
    def get(self, request):
        today = timezone.localdate()
        client = request.user.client
        sales = (
            annotate_sales(Sale.objects.filter(client=client).exclude(status=Sale.Status.CANCELLED), today)
            .select_related("apartment__block__project")
            .prefetch_related(
                "extra_apartments__block__project", "installments",
                Prefetch("payments", queryset=Payment.objects.order_by("-paid_at", "-id")),
            )
            .order_by("contract_date", "id")
        )
        cards = [_sale_card(s, today) for s in sales]
        total = sum((c["total"] for c in cards), ZERO)
        paid = sum((c["paid"] for c in cards), ZERO)
        nexts = [c["next_due"] for c in cards if c["next_due"]]
        return Response({
            "client": {"id": client.pk, "full_name": client.full_name, "phone": client.phone},
            "today": today,
            "totals": {
                "total": total, "paid": paid, "remaining": max(total - paid, ZERO),
                "paid_percent": _pct(paid, total),
                "remaining_percent": round(100 - _pct(paid, total), 1) if total else 0.0,
                "overdue_amount": sum((c["overdue_amount"] for c in cards), ZERO),
                "monthly_amount": sum((c["monthly_amount"] for c in cards), ZERO),
                "next_due": min(nexts, key=lambda n: n["date"]) if nexts else None,
            },
            "sales": cards,
            "unread": Notification.objects.filter(user=request.user, read_at__isnull=True).count(),
        })


class MyNotificationsView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["кабинет клиента"], summary="Мои уведомления", responses=dict)
    def get(self, request):
        lang = "uz" if request.query_params.get("lang") == "uz" else "ru"
        items = []
        for n in Notification.objects.filter(user=request.user)[:100]:
            title, body = render(n.kind, n.data, lang) if n.data else (n.title, n.body)
            items.append({"id": n.pk, "kind": n.kind, "title": title, "body": body,
                          "created_at": n.created_at, "read": n.read_at is not None, "sale": n.data.get("sale") or None})
        return Response(items)

    @extend_schema(tags=["кабинет клиента"], summary="Отметить прочитанными (up_to — id последнего показанного)", request=dict, responses=dict)
    def post(self, request):
        notes = Notification.objects.filter(user=request.user, read_at__isnull=True)
        up_to = request.data.get("up_to") if isinstance(request.data, dict) else None
        if up_to is not None:  # сообщение, пришедшее уже после показа, остаётся непрочитанным
            try:
                notes = notes.filter(pk__lte=int(up_to))
            except (TypeError, ValueError):
                raise serializers.ValidationError({"up_to": "Нужен номер сообщения."})
        n = notes.update(read_at=timezone.now())
        return Response({"marked": n})


# --- Web Push -----------------------------------------------------------------

class PushKeyView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["push"], summary="Публичный VAPID-ключ", responses=dict)
    def get(self, request):
        return Response({"enabled": push_configured(), "public_key": settings.VAPID_PUBLIC_KEY or None})


class PushSubscriptionIn(serializers.Serializer):
    endpoint = serializers.URLField(max_length=800)
    keys = inline_serializer("PushKeys", {"p256dh": serializers.CharField(max_length=200),
                                          "auth": serializers.CharField(max_length=100)})
    lang = serializers.ChoiceField(choices=["ru", "uz"], default="ru")


class PushSubscribeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["push"], summary="Подписать это устройство", request=PushSubscriptionIn, responses=dict)
    def post(self, request):
        data = PushSubscriptionIn(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        PushSubscription.objects.update_or_create(
            endpoint=v["endpoint"],
            defaults={"user": request.user, "p256dh": v["keys"]["p256dh"], "auth": v["keys"]["auth"],
                      "lang": v["lang"], "user_agent": request.headers.get("User-Agent", "")[:300]},
        )
        return Response({"ok": True}, status=status.HTTP_201_CREATED)

    @extend_schema(tags=["push"], summary="Отписать устройство", request=None, responses={204: None})
    def delete(self, request):
        endpoint = request.data.get("endpoint") or request.query_params.get("endpoint")
        PushSubscription.objects.filter(user=request.user, endpoint=endpoint).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- Telegram -------------------------------------------------------------------

class MyTelegramView(APIView):
    """GET — подключён ли Telegram и ссылка на бота; PATCH — язык сообщений; DELETE — отключить."""

    permission_classes = [IsClient]

    def _lang(self, value):
        return "uz" if value == "uz" else "ru"

    @extend_schema(tags=["кабинет клиента"], summary="Напоминания в Telegram", responses=dict)
    def get(self, request):
        link = TelegramLink.objects.filter(user=request.user).first()
        name = telegram.bot_username()
        code = telegram.make_code(request.user, self._lang(request.query_params.get("lang")))
        return Response({
            "enabled": bool(name), "connected": link is not None, "lang": link.lang if link else None,
            "bot": name, "url": f"https://t.me/{name}?start={code}" if name else None,
        })

    @extend_schema(tags=["кабинет клиента"], summary="Язык сообщений в Telegram", request=dict, responses=dict)
    def patch(self, request):
        lang = self._lang(request.data.get("lang"))
        TelegramLink.objects.filter(user=request.user).update(lang=lang)
        return Response({"lang": lang})

    @extend_schema(tags=["кабинет клиента"], summary="Отключить Telegram", request=None, responses={204: None})
    def delete(self, request):
        TelegramLink.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class TelegramWebhookView(APIView):
    """Сообщения боту от Telegram. Чужие запросы отсекает секрет, заданный при подключении бота."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    throttle_classes = []

    @extend_schema(exclude=True)
    def post(self, request):
        given = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
        if not telegram.configured() or not hmac.compare_digest(given.encode(), telegram.webhook_secret().encode()):
            return Response({"detail": "forbidden"}, status=status.HTTP_403_FORBIDDEN)
        reply = telegram.handle_update(request.data) if isinstance(request.data, dict) else None
        return Response(reply or {})


class ReminderCronView(APIView):
    """Ежедневный запуск напоминаний (Vercel Cron или любой планировщик)."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    @extend_schema(tags=["push"], summary="Ежедневная рассылка напоминаний (по секрету)", responses=dict)
    def get(self, request):
        secret = settings.CRON_SECRET
        given = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not secret or not hmac.compare_digest(given, secret):
            return Response({"detail": "forbidden"}, status=status.HTTP_403_FORBIDDEN)
        return Response(send_payment_reminders())

    post = get


# --- Доступ клиента в кабинет (выдаёт продавец) ----------------------------------

def _username_for(client: Client) -> str:
    digits = re.sub(r"\D", "", client.phone or "")
    base = digits[-9:] if len(digits) >= 9 else f"client{client.pk}"
    username = base
    n = 2
    while User.objects.filter(username=username).exclude(client=client).exists():
        username = f"{base}-{n}"
        n += 1
    return username


def _new_password() -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


class ClientPortalAccessView(APIView):
    """GET — есть ли доступ; POST — выдать / сбросить пароль; DELETE — закрыть доступ."""

    permission_classes = [IsSellerOrReadOnly]

    def _state(self, client):
        user = getattr(client, "portal_user", None)
        return {"enabled": bool(user and user.is_active), "username": user.username if user else None,
                "last_login": user.last_login if user else None}

    @extend_schema(tags=["клиенты"], summary="Доступ клиента в личный кабинет", responses=dict)
    def get(self, request, pk):
        return Response(self._state(get_object_or_404(Client, pk=pk)))

    @extend_schema(tags=["клиенты"], summary="Выдать доступ / новый пароль (пароль показывается один раз)",
                   request=None, responses=dict)
    def post(self, request, pk):
        client = get_object_or_404(Client, pk=pk)
        password = _new_password()
        user = User.objects.filter(client=client).first()
        if user is None:
            first, _, last = client.full_name.partition(" ")
            user = User(username=_username_for(client), role=User.Role.CLIENT, client=client,
                        first_name=first[:150], last_name=last[:150], phone=client.phone)
        user.role = User.Role.CLIENT
        user.is_active = True
        user.is_staff = False
        user.set_password(password)
        user.save()
        return Response({**self._state(client), "password": password})

    @extend_schema(tags=["клиенты"], summary="Закрыть доступ клиента", request=None, responses=dict)
    def delete(self, request, pk):
        client = get_object_or_404(Client, pk=pk)
        User.objects.filter(client=client).update(is_active=False)
        PushSubscription.objects.filter(user__client=client).delete()
        TelegramLink.objects.filter(user__client=client).delete()
        return Response(self._state(client))
