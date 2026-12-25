"""Доменные модели CRM.

Объект (ЖК) → Блок (дом) → Квартира.
Клиент ← Продажа (договор) → Квартира; у продажи есть график рассрочки, платежи и документы.
Деньги — только в долларах США (Decimal, 2 знака).
"""

from collections import Counter
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from .validators import validate_document, validate_image, validate_model3d, validate_tour

ZERO = Decimal("0.00")


def _dated(prefix: str, filename: str) -> str:
    return f"{prefix}/{timezone.now():%Y/%m}/{filename}"


def cover_upload(instance, filename):
    return _dated("covers", filename)


def model3d_upload(instance, filename):
    return _dated("models3d", filename)


def layout_upload(instance, filename):
    return _dated("layouts", filename)


def tour_upload(instance, filename):
    return _dated("tours", filename)


def document_upload(instance, filename):
    return _dated("documents", filename)


class TimeStamped(models.Model):
    created_at = models.DateTimeField("Создано", auto_now_add=True)
    updated_at = models.DateTimeField("Изменено", auto_now=True)

    class Meta:
        abstract = True


class Project(TimeStamped):
    """Объект строительства (жилой комплекс)."""

    class Status(models.TextChoices):
        PLANNING = "planning", "Проектирование"
        CONSTRUCTION = "construction", "Строительство"
        COMPLETED = "completed", "Сдан"

    name = models.CharField("Название", max_length=200, unique=True)
    address = models.CharField("Адрес", max_length=300)
    description = models.TextField("Описание", blank=True)
    status = models.CharField("Статус", max_length=16, choices=Status.choices, default=Status.CONSTRUCTION)
    cover = models.ImageField("Обложка", upload_to=cover_upload, blank=True, validators=[validate_image])
    latitude = models.DecimalField("Широта", max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField("Долгота", max_digits=9, decimal_places=6, null=True, blank=True)

    class Meta:
        verbose_name = "Объект"
        verbose_name_plural = "Объекты"
        ordering = ["name"]

    def __str__(self):
        return self.name


class Block(TimeStamped):
    """Дом / блок внутри объекта. Хранит 3D-модель для демонстрации клиентам."""

    project = models.ForeignKey(Project, verbose_name="Объект", on_delete=models.PROTECT, related_name="blocks")
    name = models.CharField("Номер / название блока", max_length=50)
    floors = models.PositiveSmallIntegerField("Этажей", validators=[MinValueValidator(1)])
    entrances = models.PositiveSmallIntegerField("Подъездов", default=1, validators=[MinValueValidator(1)])
    completion_date = models.DateField("Срок сдачи", null=True, blank=True)
    description = models.TextField("Описание", blank=True)
    cover = models.ImageField("Фото", upload_to=cover_upload, blank=True, validators=[validate_image])
    model_3d = models.FileField(
        "3D-модель (GLB/GLTF)", upload_to=model3d_upload, blank=True, validators=[validate_model3d]
    )
    model_3d_poster = models.ImageField(
        "Превью 3D", upload_to=cover_upload, blank=True, validators=[validate_image]
    )
    tour_url = models.URLField("Ссылка на внешний 3D-тур", blank=True)
    default_price_per_m2 = models.DecimalField(
        "Цена за м² по умолчанию, $", max_digits=10, decimal_places=2, null=True, blank=True
    )

    class Meta:
        verbose_name = "Блок (дом)"
        verbose_name_plural = "Блоки (дома)"
        ordering = ["project__name", "name"]
        constraints = [models.UniqueConstraint(fields=["project", "name"], name="uniq_block_name_in_project")]

    def __str__(self):
        return f"{self.project.name} · блок {self.name}"


class ApartmentTour(TimeStamped):
    """3D-тур квартиры: один HTML-файл на все одинаковые квартиры."""

    name = models.CharField("Название", max_length=150)
    file = models.FileField("Файл тура (HTML)", upload_to=tour_upload, max_length=255, validators=[validate_tour])
    size = models.PositiveBigIntegerField("Размер, байт", default=0, editable=False)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Загрузил", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="+",
    )

    class Meta:
        verbose_name = "3D-тур квартиры"
        verbose_name_plural = "3D-туры квартир"
        ordering = ["-created_at", "-id"]

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.file:
            self.size = self.file.size
        super().save(*args, **kwargs)


class Apartment(TimeStamped):
    class Status(models.TextChoices):
        FREE = "free", "Свободна"
        RESERVED = "reserved", "Бронь"
        SOLD = "sold", "Продана"

    class Finish(models.TextChoices):
        SHELL = "shell", "Коробка"
        RENOVATED = "renovated", "С ремонтом"

    block = models.ForeignKey(Block, verbose_name="Блок", on_delete=models.PROTECT, related_name="apartments")
    number = models.PositiveIntegerField("Номер квартиры")
    entrance = models.PositiveSmallIntegerField("Подъезд", validators=[MinValueValidator(1)])
    floor = models.PositiveSmallIntegerField("Этаж", validators=[MinValueValidator(1)])
    rooms = models.PositiveSmallIntegerField("Комнат", validators=[MinValueValidator(1)])
    area = models.DecimalField("Площадь, м²", max_digits=8, decimal_places=2, validators=[MinValueValidator(Decimal("1"))])
    price_per_m2 = models.DecimalField("Цена за м², $", max_digits=10, decimal_places=2, validators=[MinValueValidator(ZERO)])
    price = models.DecimalField(
        "Цена, $", max_digits=12, decimal_places=2, blank=True,
        help_text="Если не указана — площадь × цена за м²",
    )
    finish = models.CharField("Отделка", max_length=16, choices=Finish.choices, default=Finish.SHELL)
    status = models.CharField("Статус", max_length=16, choices=Status.choices, default=Status.FREE, db_index=True)
    reserved_until = models.DateField("Бронь до", null=True, blank=True)
    reserved_for = models.CharField("Бронь для (ФИО/телефон)", max_length=200, blank=True)
    has_balcony = models.BooleanField("Балкон", default=False)
    layout = models.ImageField("Планировка", upload_to=layout_upload, blank=True, validators=[validate_image])
    tour = models.ForeignKey(
        ApartmentTour, verbose_name="3D-тур", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="apartments",
    )
    notes = models.TextField("Заметки", blank=True)

    class Meta:
        verbose_name = "Квартира"
        verbose_name_plural = "Квартиры"
        ordering = ["block__project__name", "block__name", "number"]
        constraints = [models.UniqueConstraint(fields=["block", "number"], name="uniq_apartment_number_in_block")]
        indexes = [models.Index(fields=["block", "entrance", "floor"])]

    def __str__(self):
        return f"{self.block} · кв. {self.number}"

    def clean(self):
        errors = {}
        if self.block_id:
            if self.floor and self.floor > self.block.floors:
                errors["floor"] = f"В блоке всего {self.block.floors} этажей."
            if self.entrance and self.entrance > self.block.entrances:
                errors["entrance"] = f"В блоке всего {self.block.entrances} подъездов."
        if errors:
            raise ValidationError(errors)

    def save(self, *args, **kwargs):
        if self.price in (None, ""):
            self.price = (Decimal(self.area) * Decimal(self.price_per_m2)).quantize(Decimal("0.01"))
        if self.status != self.Status.RESERVED:
            self.reserved_until = None
            self.reserved_for = ""
        super().save(*args, **kwargs)

    @classmethod
    def release_expired_reservations(cls) -> int:
        today = timezone.localdate()
        return cls.objects.filter(status=cls.Status.RESERVED, reserved_until__lt=today).update(
            status=cls.Status.FREE, reserved_until=None, reserved_for=""
        )


class Client(TimeStamped):
    full_name = models.CharField("ФИО", max_length=200, db_index=True)
    phone = models.CharField("Телефон", max_length=32, db_index=True)
    phone2 = models.CharField("Доп. телефон", max_length=32, blank=True)
    email = models.EmailField("Email", blank=True)
    passport = models.CharField("Паспорт (серия, номер)", max_length=32, blank=True)
    address = models.CharField("Адрес проживания", max_length=300, blank=True)
    notes = models.TextField("Заметки", blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Добавил", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="+",
    )

    class Meta:
        verbose_name = "Клиент"
        verbose_name_plural = "Клиенты"
        ordering = ["full_name"]

    def __str__(self):
        return f"{self.full_name} ({self.phone})"


class Sale(TimeStamped):
    """Продажа квартиры клиенту (договор)."""

    class PaymentType(models.TextChoices):
        FULL = "full", "Полная оплата"
        INSTALLMENT = "installment", "Рассрочка"

    class Status(models.TextChoices):
        ACTIVE = "active", "Активна"
        COMPLETED = "completed", "Оплачена полностью"
        CANCELLED = "cancelled", "Отменена"

    apartment = models.ForeignKey(Apartment, verbose_name="Квартира", on_delete=models.PROTECT, related_name="sales")
    extra_apartments = models.ManyToManyField(
        Apartment, verbose_name="Ещё квартиры в этом договоре", blank=True, related_name="extra_sales",
        help_text="Если клиент покупает несколько квартир одним договором: общая сумма и один график",
    )
    price_per_m2 = models.DecimalField(
        "Цена за м², $", max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(ZERO)],
        help_text="Вводится вручную при продаже; цена = общая площадь × цена за м²",
    )
    client = models.ForeignKey(Client, verbose_name="Клиент", on_delete=models.PROTECT, related_name="sales")
    seller = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Продавец", on_delete=models.PROTECT, related_name="sales"
    )
    contract_number = models.CharField("Номер договора", max_length=50, unique=True)
    contract_date = models.DateField("Дата договора", default=timezone.localdate)
    price = models.DecimalField("Цена квартиры, $", max_digits=12, decimal_places=2, validators=[MinValueValidator(ZERO)])
    discount = models.DecimalField(
        "Скидка, $", max_digits=12, decimal_places=2, default=ZERO, validators=[MinValueValidator(ZERO)]
    )
    payment_type = models.CharField("Тип оплаты", max_length=16, choices=PaymentType.choices)
    down_payment = models.DecimalField(
        "Первый взнос, $", max_digits=12, decimal_places=2, default=ZERO, validators=[MinValueValidator(ZERO)]
    )
    months = models.PositiveSmallIntegerField("Срок рассрочки, мес.", default=0)
    first_due_date = models.DateField("Дата первого платежа по графику", null=True, blank=True)
    payment_day = models.PositiveSmallIntegerField(
        "День оплаты каждого месяца", null=True, blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(31)],
        help_text="Число месяца, о котором договорились с клиентом (не дата договора). Пусто — ещё не указано",
    )
    status = models.CharField("Статус", max_length=16, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    cancel_reason = models.TextField("Причина отмены", blank=True)
    cancelled_at = models.DateTimeField("Отменена", null=True, blank=True)
    notes = models.TextField("Заметки", blank=True)

    class Meta:
        verbose_name = "Продажа (договор)"
        verbose_name_plural = "Продажи (договоры)"
        ordering = ["-contract_date", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["apartment"], condition=~Q(status="cancelled"), name="one_active_sale_per_apartment"
            ),
            models.CheckConstraint(condition=Q(discount__lte=models.F("price")), name="sale_discount_lte_price"),
        ]

    def __str__(self):
        return f"Договор №{self.contract_number} · {self.client.full_name}"

    @property
    def total(self) -> Decimal:
        """Сумма к оплате с учётом скидки."""
        return self.price - self.discount

    @property
    def all_apartments(self) -> list:
        """Все квартиры договора: основная и дополнительные."""
        return [self.apartment, *self.extra_apartments.all()]

    @property
    def apartments_label(self) -> str:
        apts = self.all_apartments
        block = apts[0].block
        if all(a.block_id == block.id for a in apts):
            return f"{block.project.name}, блок {block.name}, кв. " + ", ".join(str(a.number) for a in apts)
        return "; ".join(f"{a.block.project.name}, блок {a.block.name}, кв. {a.number}" for a in apts)

    @property
    def total_area(self) -> Decimal:
        return sum((a.area for a in self.all_apartments), ZERO)

    @property
    def monthly_amount(self) -> Decimal:
        """Обычный ежемесячный платёж: самая частая сумма в графике (без первого и последнего месяца)."""
        if self.payment_type != self.PaymentType.INSTALLMENT or not self.months:
            return ZERO
        amounts = [i.amount for i in sorted(self.installments.all(), key=lambda i: i.number)]
        if not amounts:
            return (self.installment_total / self.months).quantize(Decimal("0.01"))
        middle = amounts[1:-1] or amounts
        return Counter(middle).most_common(1)[0][0]

    @property
    def installment_total(self) -> Decimal:
        """Сумма, раскладываемая по графику."""
        return max(self.total - self.down_payment, ZERO)


class Installment(models.Model):
    """Строка графика рассрочки (один месяц)."""

    class Status(models.TextChoices):
        PAID = "paid", "Оплачен"
        PARTIAL = "partial", "Частично"
        OVERDUE = "overdue", "Просрочен"
        UPCOMING = "upcoming", "Предстоит"

    sale = models.ForeignKey(Sale, verbose_name="Продажа", on_delete=models.CASCADE, related_name="installments")
    number = models.PositiveSmallIntegerField("№ месяца")
    due_date = models.DateField("Срок оплаты", db_index=True)
    amount = models.DecimalField("Сумма, $", max_digits=12, decimal_places=2, validators=[MinValueValidator(ZERO)])
    paid_amount = models.DecimalField("Оплачено, $", max_digits=12, decimal_places=2, default=ZERO)
    paid_date = models.DateField("Дата полного погашения", null=True, blank=True)

    class Meta:
        verbose_name = "Строка графика"
        verbose_name_plural = "График платежей"
        ordering = ["sale", "number"]
        constraints = [models.UniqueConstraint(fields=["sale", "number"], name="uniq_installment_number")]

    def __str__(self):
        return f"{self.sale.contract_number} · месяц {self.number}"

    @property
    def remaining(self) -> Decimal:
        return max(self.amount - self.paid_amount, ZERO)

    def status_on(self, today=None) -> str:
        today = today or timezone.localdate()
        if self.paid_amount >= self.amount:
            return self.Status.PAID
        if self.due_date < today:
            return self.Status.OVERDUE
        if self.paid_amount > 0:
            return self.Status.PARTIAL
        return self.Status.UPCOMING

    @property
    def status(self) -> str:
        return self.status_on()


class Payment(TimeStamped):
    class Kind(models.TextChoices):
        DOWN_PAYMENT = "down_payment", "Первый взнос"
        INSTALLMENT = "installment", "По графику"
        FULL = "full", "Полная оплата"

    class Method(models.TextChoices):
        CASH = "cash", "Наличные"
        CARD = "card", "Карта"
        TRANSFER = "transfer", "Перечисление"

    sale = models.ForeignKey(Sale, verbose_name="Продажа", on_delete=models.PROTECT, related_name="payments")
    kind = models.CharField("Вид", max_length=16, choices=Kind.choices, default=Kind.INSTALLMENT)
    amount = models.DecimalField(
        "Сумма, $", max_digits=12, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))]
    )
    paid_at = models.DateField("Дата оплаты", default=timezone.localdate, db_index=True)
    method = models.CharField("Способ", max_length=16, choices=Method.choices, default=Method.CASH)
    receipt_number = models.CharField("№ квитанции", max_length=50, blank=True)
    comment = models.CharField("Комментарий", max_length=300, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Принял", on_delete=models.PROTECT, related_name="payments"
    )
    is_cancelled = models.BooleanField("Отменён", default=False)
    cancel_reason = models.CharField("Причина отмены", max_length=300, blank=True)

    class Meta:
        verbose_name = "Платёж"
        verbose_name_plural = "Платежи"
        ordering = ["-paid_at", "-id"]

    def __str__(self):
        return f"${self.amount} · {self.paid_at} · {self.sale.contract_number}"


class Document(TimeStamped):
    class DocType(models.TextChoices):
        CONTRACT = "contract", "Договор"
        PASSPORT = "passport", "Паспорт"
        RECEIPT = "receipt", "Квитанция"
        OTHER = "other", "Другое"

    sale = models.ForeignKey(Sale, verbose_name="Продажа", on_delete=models.CASCADE, related_name="documents")
    doc_type = models.CharField("Тип", max_length=16, choices=DocType.choices, default=DocType.CONTRACT)
    title = models.CharField("Название", max_length=200, blank=True)
    file = models.FileField("Файл", upload_to=document_upload, validators=[validate_document])
    size = models.PositiveBigIntegerField("Размер, байт", default=0)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Загрузил", on_delete=models.SET_NULL, null=True, related_name="+"
    )

    class Meta:
        verbose_name = "Документ"
        verbose_name_plural = "Документы"
        ordering = ["-created_at"]

    def __str__(self):
        return self.title or self.file.name

    def save(self, *args, **kwargs):
        if self.file and not self.size:
            self.size = self.file.size
        if not self.title and self.file:
            self.title = self.file.name.rsplit("/", 1)[-1]
        super().save(*args, **kwargs)


class AuditLog(models.Model):
    """Журнал действий пользователей в API."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, verbose_name="Пользователь")
    action = models.CharField("Действие", max_length=32)
    model = models.CharField("Модель", max_length=64)
    object_id = models.CharField("ID объекта", max_length=64)
    object_repr = models.CharField("Объект", max_length=300)
    details = models.JSONField("Детали", default=dict, blank=True)
    created_at = models.DateTimeField("Когда", auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "Запись журнала"
        verbose_name_plural = "Журнал действий"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.created_at:%d.%m.%Y %H:%M} {self.user} {self.action} {self.object_repr}"


class Notification(models.Model):
    """Уведомление в личном кабинете клиента (напоминание о платеже, просрочка)."""

    class Kind(models.TextChoices):
        UPCOMING = "upcoming", "Скоро платёж"
        DUE_TODAY = "due_today", "Платёж сегодня"
        OVERDUE = "overdue", "Платёж просрочен"
        INFO = "info", "Сообщение"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Кому", on_delete=models.CASCADE, related_name="notifications"
    )
    installment = models.ForeignKey(
        Installment, verbose_name="Строка графика", on_delete=models.CASCADE, null=True, blank=True,
        related_name="notifications",
    )
    kind = models.CharField("Вид", max_length=16, choices=Kind.choices, default=Kind.INFO)
    key = models.CharField("Ключ (защита от дублей)", max_length=120, unique=True)
    title = models.CharField("Заголовок", max_length=200)
    body = models.TextField("Текст")
    created_at = models.DateTimeField("Создано", auto_now_add=True, db_index=True)
    data = models.JSONField("Данные", default=dict, blank=True)
    read_at = models.DateTimeField("Прочитано", null=True, blank=True)
    pushed = models.PositiveSmallIntegerField("Доставлено push на устройств", default=0)
    telegram = models.BooleanField("Отправлено в Telegram", default=False)

    class Meta:
        verbose_name = "Уведомление клиенту"
        verbose_name_plural = "Уведомления клиентам"
        ordering = ["-created_at", "-id"]

    def __str__(self):
        return f"{self.user} · {self.title}"


class PushSubscription(models.Model):
    """Устройство (телефон/компьютер), подписанное на push-уведомления (Web Push, VAPID)."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="Пользователь", on_delete=models.CASCADE,
        related_name="push_subscriptions",
    )
    endpoint = models.URLField("Адрес push-сервиса", max_length=800, unique=True)
    p256dh = models.CharField("Ключ p256dh", max_length=200)
    auth = models.CharField("Ключ auth", max_length=100)
    user_agent = models.CharField("Устройство", max_length=300, blank=True)
    lang = models.CharField("Язык", max_length=2, default="ru", choices=[("ru", "Русский"), ("uz", "O'zbek")])
    created_at = models.DateTimeField("Подписан", auto_now_add=True)
    last_ok_at = models.DateTimeField("Последняя доставка", null=True, blank=True)

    class Meta:
        verbose_name = "Push-подписка"
        verbose_name_plural = "Push-подписки"

    def __str__(self):
        return f"{self.user} · {self.user_agent[:40]}"


class TelegramLink(models.Model):
    """Telegram-чат клиента, куда бот присылает напоминания."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, verbose_name="Пользователь", on_delete=models.CASCADE, related_name="telegram_link",
    )
    chat_id = models.BigIntegerField("Чат", db_index=True)
    confirmed = models.BooleanField("Поделился номером", default=False, help_text="До этого напоминания не отправляются")
    lang = models.CharField("Язык", max_length=2, default="ru", choices=[("ru", "Русский"), ("uz", "O'zbek")])
    created_at = models.DateTimeField("Подключён", auto_now_add=True)
    last_ok_at = models.DateTimeField("Последняя доставка", null=True, blank=True)

    class Meta:
        verbose_name = "Telegram клиента"
        verbose_name_plural = "Telegram клиентов"

    def __str__(self):
        return str(self.user)
