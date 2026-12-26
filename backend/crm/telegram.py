"""Telegram-бот для клиентов: напоминания о платежах приходят в чат.

Клиент в кабинете нажимает «Подключить Telegram» → открывается бот со ссылкой ?start=<код> → Start →
Telegram вызывает наш webhook, и чат привязывается к кабинету. Код действует час, после подключения другой чат по нему не привязать.

Затем бот просит поделиться номером: это обязательно, до этого Telegram не считается подключённым.
Номер, которого нет в карточке клиента, сохраняется как дополнительный.

Настройка: CLIENT_BOT_TOKEN в .env (отдельный бот, не тот, что шлёт бэкапы), затем
`python manage.py telegram_bot`. Без токена всё остальное работает как раньше.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
import time

import requests  # ставится вместе с pywebpush
from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from django.utils.crypto import salted_hmac
from django.utils.http import base36_to_int, int_to_base36, urlsafe_base64_encode

from accounts.models import User

from . import services
from .models import Client, TelegramLink

log = logging.getLogger(__name__)

API = "https://api.telegram.org"
CODE_MAX_AGE = 3600
WEBHOOK_PATH = "/api/telegram/webhook/"

TEXTS = {
    "ru": {
        "ask": "Здравствуйте, {name}!\n\nОстался один шаг: нажмите кнопку «📱 Поделиться номером» внизу. После этого сюда будут приходить напоминания о платежах.",
        "linked": "✅ Готово, {name}!\n\nСюда будут приходить напоминания о платежах: за 3 дня, в день платежа и при просрочке.",
        "already": "Напоминания подключены и приходят сюда.",
        "expired": "Ссылка устарела. Откройте личный кабинет и нажмите «Подключить Telegram» ещё раз.",
        "hello": f"Здравствуйте! Это бот {settings.BRAND_NAME}, он напоминает о платежах.\n\nЧтобы подключить его, войдите в личный кабинет и нажмите «Подключить Telegram».",
        "stopped": "Напоминания в Telegram отключены. Включить снова можно в личном кабинете.",
        "open": "Открыть кабинет",
        "share": "📱 Поделиться номером",
        "thanks": "Спасибо! Номер получили.",
        "not_yours": "Это чужой контакт. Нажмите кнопку «📱 Поделиться номером», чтобы отправить свой.",
    },
    "uz": {
        "ask": "Assalomu alaykum, {name}!\n\nBir qadam qoldi: pastdagi «📱 Raqamni yuborish» tugmasini bosing. Shundan so'ng to'lov eslatmalari shu yerga keladi.",
        "linked": "✅ Tayyor, {name}!\n\nTo'lov eslatmalari shu yerga keladi: 3 kun oldin, to'lov kuni va to'lov kechiksa.",
        "already": "Eslatmalar ulangan va shu yerga keladi.",
        "expired": "Havola eskirgan. Shaxsiy kabinetni oching va «Telegramni ulash» tugmasini qayta bosing.",
        "hello": f"Assalomu alaykum! Bu {settings.BRAND_NAME} boti, u to'lovlarni eslatadi.\n\nUlash uchun shaxsiy kabinetga kiring va «Telegramni ulash» tugmasini bosing.",
        "stopped": "Telegramdagi eslatmalar o'chirildi. Ularni shaxsiy kabinetda qayta yoqish mumkin.",
        "open": "Kabinetni ochish",
        "share": "📱 Raqamni yuborish",
        "thanks": "Rahmat! Raqamingizni oldik.",
        "not_yours": "Bu boshqa odamning kontakti. O'zingiznikini yuborish uchun «📱 Raqamni yuborish» tugmasini bosing.",
    },
}


class TelegramError(Exception):
    def __init__(self, status: int | None, description: str):
        super().__init__(f"{status}: {description}")
        self.status, self.description = status, description


def configured() -> bool:
    return bool(settings.CLIENT_BOT_TOKEN)


def call(method: str, payload: dict | None = None, timeout: int = 10):
    """Запрос к Bot API. Адрес содержит токен, поэтому текст сетевых ошибок наружу не отдаём."""
    try:
        r = requests.post(f"{API}/bot{settings.CLIENT_BOT_TOKEN}/{method}", json=payload or {}, timeout=timeout)
        data = r.json()
    except (requests.RequestException, ValueError) as exc:
        raise TelegramError(None, type(exc).__name__) from None
    if not data.get("ok"):
        raise TelegramError(r.status_code, str(data.get("description", "")))
    return data["result"]


def bot_username() -> str | None:
    """Имя бота для ссылки. Запоминаем на сутки, неудачу — на минуту, чтобы кабинет не ждал Telegram."""
    if not configured():
        return None
    key = "tg-bot:" + hashlib.sha256(settings.CLIENT_BOT_TOKEN.encode()).hexdigest()[:16]
    name = cache.get(key)
    if name is None:
        try:
            name = call("getMe", timeout=5)["username"]
            cache.set(key, name, 24 * 3600)
        except TelegramError as exc:
            log.warning("telegram getMe failed: %s", exc)
            name = ""
            cache.set(key, name, 60)
    return name or None


# --- код привязки -----------------------------------------------------------------

def _mac(user: User, lang: str, stamp: str) -> str:
    # В подпись входит текущая привязка: после подключения этот код больше не подходит
    link = TelegramLink.objects.filter(user=user).first()
    state = f"{link.pk}:{link.chat_id}:{link.created_at.isoformat()}" if link else "none"
    value = f"{user.pk}|{lang}|{stamp}|{state}|{user.password}"
    return urlsafe_base64_encode(salted_hmac("crm.telegram.link", value, algorithm="sha256").digest()[:16])


def make_code(user: User, lang: str) -> str:
    """Не длиннее 64 символов из A-Z a-z 0-9 _ - (ограничение Telegram)."""
    stamp = int_to_base36(int(time.time()))
    return f"{lang}-{int_to_base36(user.pk)}-{stamp}-{_mac(user, lang, stamp)}"


def user_by_code(code: str) -> tuple[User, str] | None:
    try:
        lang, pk, stamp, mac = code.split("-", 3)
        age = time.time() - base36_to_int(stamp)
        user_id = base36_to_int(pk)
    except ValueError:
        return None
    if lang not in TEXTS or not -60 <= age <= CODE_MAX_AGE:
        return None
    user = User.objects.filter(pk=user_id, is_active=True, role=User.Role.CLIENT).first()
    if user is None or not hmac.compare_digest(mac.encode(), _mac(user, lang, stamp).encode()):
        return None
    return user, lang


# --- входящие сообщения -------------------------------------------------------------

def webhook_secret() -> str:
    return salted_hmac("crm.telegram.webhook", settings.CLIENT_BOT_TOKEN, algorithm="sha256").hexdigest()


def _digits(phone: str) -> str:
    """Последние 9 цифр: +998 90 123-45-67 и 901234567 — один и тот же номер."""
    return re.sub(r"\D", "", phone or "")[-9:]


def _pretty(phone: str) -> str:
    d = re.sub(r"\D", "", phone)
    if len(d) == 12 and d.startswith("998"):
        return f"+998 {d[3:5]} {d[5:8]} {d[8:10]} {d[10:]}"
    return f"+{d}"


@transaction.atomic
def save_phone(user: User, phone: str) -> None:
    """Номер из Telegram → доп. телефон клиента, если такого ещё нет. Занятый доп. телефон не затираем: пишем в заметки."""
    key = _digits(phone)
    client = Client.objects.select_for_update().filter(pk=user.client_id).first()
    if client is None or len(key) < 7 or len(re.sub(r"\D", "", phone)) > 15:
        return
    if key in (_digits(client.phone), _digits(client.phone2)):
        return
    value = _pretty(phone)
    if not client.phone2.strip():
        client.phone2 = value
        fields = "phone2"
    elif value in client.notes:
        return
    else:
        client.notes = f"{client.notes}\nНомер из Telegram: {value}".strip()
        fields = "notes"
    client.save(update_fields=[fields, "updated_at"])
    services.log(user, "update", client, fields=fields, source="telegram")


def _name(user: User) -> str:
    return user.get_full_name() or user.username


def _ask_phone(user: User, lang: str) -> tuple[str, dict]:
    return TEXTS[lang]["ask"].format(name=_name(user)), {
        "resize_keyboard": True, "is_persistent": True,
        "keyboard": [[{"text": TEXTS[lang]["share"], "request_contact": True}]],
    }


def handle_update(update: dict) -> dict | None:
    """Обработать событие. Возвращает ответ боту (Telegram выполнит его как вызов метода) или None."""
    member = update.get("my_chat_member")
    if isinstance(member, dict):  # клиент заблокировал бота
        if (member.get("new_chat_member") or {}).get("status") == "kicked":
            TelegramLink.objects.filter(chat_id=(member.get("chat") or {}).get("id")).delete()
        return None
    message = update.get("message")
    if not isinstance(message, dict) or (message.get("chat") or {}).get("type") != "private":
        return None
    chat_id = message["chat"]["id"]
    links = TelegramLink.objects.filter(chat_id=chat_id)
    known = links.select_related("user").order_by("-created_at", "-pk").first()  # последний подключённый кабинет
    app_lang = str((message.get("from") or {}).get("language_code") or "")
    lang = known.lang if known else "uz" if app_lang.startswith("uz") else "ru"
    command, _, arg = str(message.get("text") or "").strip().partition(" ")
    contact = message.get("contact")
    markup = None

    if command == "/start" and arg:
        found = user_by_code(arg.strip())
        if found:
            user, lang = found
            TelegramLink.objects.filter(user=user).delete()
            TelegramLink.objects.create(user=user, chat_id=chat_id, lang=lang)
            text, markup = _ask_phone(user, lang)
        elif known and not known.confirmed:
            text, markup = _ask_phone(known.user, lang)
        else:
            text = TEXTS[lang]["already" if known else "expired"]
    elif command == "/stop" and known:  # в меню и текстах не показываем, но набравшему вручную не отказываем
        links.delete()
        text = TEXTS[lang]["stopped"]
        markup = {"remove_keyboard": True}
    elif known and isinstance(contact, dict):
        # свой номер Telegram присылает вместе с id владельца; пересланный чужой контакт не принимаем
        sender = (message.get("from") or {}).get("id")
        if sender and contact.get("user_id") == sender:
            waiting = list(links.filter(confirmed=False).select_related("user"))
            for link in waiting or [known]:
                save_phone(link.user, str(contact.get("phone_number") or ""))
            links.filter(confirmed=False).update(confirmed=True)
            text = TEXTS[lang]["linked" if waiting else "thanks"].format(name=_name(known.user))
            markup = {"remove_keyboard": True}
        else:
            text = TEXTS[lang]["not_yours"]
            markup = None if known.confirmed else _ask_phone(known.user, lang)[1]
    elif known and not known.confirmed:
        text, markup = _ask_phone(known.user, lang)
    else:
        text = TEXTS[lang]["already" if known else "hello"]
    reply = {"method": "sendMessage", "chat_id": chat_id, "text": text}
    return {**reply, "reply_markup": markup} if markup else reply


# --- отправка -----------------------------------------------------------------------

def send_reminder(user: User, message_for_lang, path: str = "/my") -> bool:
    """Отправить напоминание в чат клиента. message_for_lang(lang) → (заголовок, текст)."""
    if not configured():
        return False
    link = TelegramLink.objects.filter(user=user, confirmed=True).first()
    if link is None:
        return False
    title, body = message_for_lang(link.lang)
    payload = {"chat_id": link.chat_id, "text": f"{title}\n\n{body}"}
    if settings.SITE_URL.startswith("https://"):
        payload["reply_markup"] = {"inline_keyboard": [[
            {"text": TEXTS[link.lang]["open"], "url": settings.SITE_URL + path}]]}
    for attempt in range(2):
        try:
            call("sendMessage", payload)
        except TelegramError as exc:
            if exc.status == 403 or (exc.status == 400 and "chat not found" in exc.description):
                link.delete()  # клиент заблокировал бота или удалил чат
                return False
            # Обрыв связи не повторяем: сообщение могло дойти, второе было бы лишним
            if attempt == 0 and exc.status is not None and (exc.status == 429 or exc.status >= 500):
                time.sleep(2)
                continue
            log.warning("telegram send failed (%s) for user %s", exc, user.pk)
            return False
        TelegramLink.objects.filter(pk=link.pk).update(last_ok_at=timezone.now())
        return True
    return False
