from decimal import Decimal

from django.db import transaction
from rest_framework import serializers

from accounts.serializers import UserShortSerializer

from . import services
from .media import signed_url
from .uploads import resolve_ref
from .validators import validate_document, validate_image, validate_model3d, validate_tour
from .models import Apartment, ApartmentTour, AuditLog, Block, Client, Document, Installment, Payment, Project, Sale


class SignedFileField(serializers.FileField):
    """При записи принимает файл, при чтении отдаёт подписанную ссылку."""

    def to_representation(self, value):
        return signed_url(value, self.context.get("request")) if value else None


class LargeFileField(SignedFileField):
    """Кроме самого файла принимает ref — файл, который браузер уже загрузил в хранилище (crm.uploads)."""

    def __init__(self, *, kind, **kwargs):
        self.kind = kind
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if isinstance(data, str) and data:
            request = self.context.get("request")
            return resolve_ref(data, self.kind, getattr(request, "user", None))
        return super().to_internal_value(data)


class SignedImageField(serializers.ImageField):
    def to_representation(self, value):
        return signed_url(value, self.context.get("request")) if value else None


class ModelCleanMixin:
    """Вызывает model.clean() для проверок, которые зависят от нескольких полей."""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        instance = self.instance or self.Meta.model()
        for k, v in attrs.items():
            setattr(instance, k, v)
        try:
            instance.clean()
        except Exception as exc:  # django ValidationError → DRF
            from django.core.exceptions import ValidationError as DjVE

            if isinstance(exc, DjVE):
                raise serializers.ValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages)
            raise
        return attrs


# --- Объекты / блоки / квартиры ----------------------------------------------

class ProjectSerializer(serializers.ModelSerializer):
    cover = SignedImageField(required=False, allow_null=True, validators=[validate_image])
    blocks_count = serializers.IntegerField(read_only=True)
    apartments_total = serializers.IntegerField(read_only=True)
    apartments_free = serializers.IntegerField(read_only=True)
    apartments_sold = serializers.IntegerField(read_only=True)

    class Meta:
        model = Project
        fields = (
            "id", "name", "address", "description", "status", "cover", "latitude", "longitude",
            "blocks_count", "apartments_total", "apartments_free", "apartments_sold", "created_at",
        )


class BlockSerializer(serializers.ModelSerializer):
    project_name = serializers.CharField(source="project.name", read_only=True)
    cover = SignedImageField(required=False, allow_null=True, validators=[validate_image])
    model_3d = LargeFileField(kind="model3d", required=False, allow_null=True, validators=[validate_model3d])
    model_3d_poster = SignedImageField(required=False, allow_null=True, validators=[validate_image])
    apartments_total = serializers.IntegerField(read_only=True)
    apartments_free = serializers.IntegerField(read_only=True)
    apartments_reserved = serializers.IntegerField(read_only=True)
    apartments_sold = serializers.IntegerField(read_only=True)

    class Meta:
        model = Block
        fields = (
            "id", "project", "project_name", "name", "floors", "entrances", "completion_date", "description",
            "cover", "model_3d", "model_3d_poster", "tour_url", "default_price_per_m2",
            "apartments_total", "apartments_free", "apartments_reserved", "apartments_sold", "created_at",
        )


class TourShortSerializer(serializers.ModelSerializer):
    file = SignedFileField(read_only=True)

    class Meta:
        model = ApartmentTour
        fields = ("id", "name", "file")


class ApartmentTourSerializer(serializers.ModelSerializer):
    file = LargeFileField(kind="tour", validators=[validate_tour])
    apartments_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = ApartmentTour
        fields = ("id", "name", "file", "size", "apartments_count", "created_at")
        read_only_fields = ("size",)


class SetTourSerializer(serializers.Serializer):
    apartments = serializers.PrimaryKeyRelatedField(queryset=Apartment.objects.all(), many=True, allow_empty=False)
    tour = serializers.PrimaryKeyRelatedField(
        queryset=ApartmentTour.objects.all(), allow_null=True, help_text="null — открепить тур",
    )


class ApartmentSerializer(ModelCleanMixin, serializers.ModelSerializer):
    block_name = serializers.CharField(source="block.name", read_only=True)
    project = serializers.IntegerField(source="block.project_id", read_only=True)
    project_name = serializers.CharField(source="block.project.name", read_only=True)
    layout = SignedImageField(required=False, allow_null=True, validators=[validate_image])
    price = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)
    tour = TourShortSerializer(read_only=True)
    active_sale = serializers.SerializerMethodField()

    class Meta:
        model = Apartment
        fields = (
            "id", "block", "block_name", "project", "project_name", "number", "entrance", "floor", "rooms",
            "area", "price_per_m2", "price", "finish", "status", "reserved_until", "reserved_for",
            "has_balcony", "layout", "tour", "notes", "active_sale", "created_at",
        )
        read_only_fields = ("status",)

    def get_active_sale(self, obj) -> dict | None:
        sales = getattr(obj, "active_sales", None)
        if sales is None:
            sales = list(obj.sales.exclude(status=Sale.Status.CANCELLED).select_related("client")[:1])
        if not sales:
            sales = getattr(obj, "active_extra_sales", None)
            if sales is None:
                sales = list(obj.extra_sales.exclude(status=Sale.Status.CANCELLED).select_related("client")[:1])
        sale = sales[0] if sales else None
        if sale is None:
            return None
        return {"id": sale.id, "contract_number": sale.contract_number, "client": sale.client.full_name}

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if attrs.get("price") is None:
            attrs.pop("price", None)
            if self.instance is not None and ("area" in attrs or "price_per_m2" in attrs):
                self.instance.price = None
        return attrs


class ApartmentBulkCreateSerializer(serializers.Serializer):
    """Быстрое заполнение блока: квартиры по шаблону этажа."""

    block = serializers.PrimaryKeyRelatedField(queryset=Block.objects.all())
    entrances = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False)
    floor_from = serializers.IntegerField(min_value=1)
    floor_to = serializers.IntegerField(min_value=1)
    start_number = serializers.IntegerField(min_value=1, default=1)
    price_per_m2 = serializers.DecimalField(max_digits=10, decimal_places=2)
    finish = serializers.ChoiceField(choices=Apartment.Finish.choices, default=Apartment.Finish.SHELL)
    layout = serializers.ListField(
        child=serializers.DictField(), allow_empty=False,
        help_text='Квартиры на одном этаже подъезда: [{"rooms": 2, "area": 51.2}, ...]',
    )

    def validate(self, attrs):
        block = attrs["block"]
        if attrs["floor_to"] < attrs["floor_from"] or attrs["floor_to"] > block.floors:
            raise serializers.ValidationError({"floor_to": f"Этажи 1–{block.floors}."})
        if max(attrs["entrances"]) > block.entrances:
            raise serializers.ValidationError({"entrances": f"Подъезды 1–{block.entrances}."})
        for row in attrs["layout"]:
            try:
                row["rooms"] = int(row["rooms"])
                row["area"] = Decimal(str(row["area"]))
            except Exception:
                raise serializers.ValidationError({"layout": "Каждая квартира: rooms и area."})
        return attrs

    @transaction.atomic
    def create(self, validated):
        block = validated["block"]
        number = validated["start_number"]
        created = []
        for entrance in sorted(validated["entrances"]):
            for floor in range(validated["floor_from"], validated["floor_to"] + 1):
                for row in validated["layout"]:
                    if Apartment.objects.filter(block=block, number=number).exists():
                        raise serializers.ValidationError({"start_number": f"Квартира №{number} уже есть."})
                    created.append(
                        Apartment.objects.create(
                            block=block, number=number, entrance=entrance, floor=floor, rooms=row["rooms"],
                            area=row["area"], price_per_m2=validated["price_per_m2"], finish=validated["finish"],
                        )
                    )
                    number += 1
        return created


class ReserveSerializer(serializers.Serializer):
    reserved_until = serializers.DateField()
    reserved_for = serializers.CharField(max_length=200)


# --- Клиенты -------------------------------------------------------------------

class ClientSerializer(serializers.ModelSerializer):
    created_by = UserShortSerializer(read_only=True)
    sales_count = serializers.IntegerField(read_only=True)
    total_amount = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    paid_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    debt_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    overdue_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)

    class Meta:
        model = Client
        fields = (
            "id", "full_name", "phone", "phone2", "email", "passport", "address", "notes",
            "created_by", "created_at", "sales_count", "total_amount", "paid_total", "debt_total", "overdue_total",
        )

    def validate_phone(self, value):
        digits = "".join(ch for ch in value if ch.isdigit() or ch == "+")
        if len([c for c in digits if c.isdigit()]) < 7:
            raise serializers.ValidationError("Некорректный номер телефона.")
        return value.strip()


# --- Продажи / график / платежи / документы -----------------------------------

class InstallmentSerializer(serializers.ModelSerializer):
    status = serializers.CharField(read_only=True)
    remaining = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    reminder = serializers.SerializerMethodField()

    class Meta:
        model = Installment
        fields = ("id", "number", "due_date", "amount", "paid_amount", "remaining", "paid_date", "status", "reminder")

    def get_reminder(self, obj) -> dict | None:
        """Последнее напоминание клиенту об этом платеже. Напоминания о прежней дате (срок перенесли) не считаем."""
        due = obj.due_date.strftime("%d.%m.%Y")
        notes = [n for n in obj.notifications.all() if n.data.get("date") == due]
        if not notes:
            return None
        n = max(notes, key=lambda n: (n.created_at, n.pk))
        return {"sent_at": n.created_at, "kind": n.kind, "push": n.pushed > 0, "telegram": n.telegram,
                "read": n.read_at is not None}


class InstallmentRowSerializer(InstallmentSerializer):
    """Строка графика с данными клиента — для общего списка графиков."""

    sale_id = serializers.IntegerField(source="sale.id", read_only=True)
    contract_number = serializers.CharField(source="sale.contract_number", read_only=True)
    client_id = serializers.IntegerField(source="sale.client_id", read_only=True)
    client_name = serializers.CharField(source="sale.client.full_name", read_only=True)
    client_phone = serializers.CharField(source="sale.client.phone", read_only=True)
    apartment_label = serializers.SerializerMethodField()

    class Meta(InstallmentSerializer.Meta):
        fields = InstallmentSerializer.Meta.fields + (
            "sale_id", "contract_number", "client_id", "client_name", "client_phone", "apartment_label",
        )

    def get_apartment_label(self, obj) -> str:
        return obj.sale.apartments_label


class ScheduleRowSerializer(serializers.Serializer):
    due_date = serializers.DateField()
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"))


class PaymentSerializer(serializers.ModelSerializer):
    created_by = UserShortSerializer(read_only=True)
    contract_number = serializers.CharField(source="sale.contract_number", read_only=True)
    client_name = serializers.CharField(source="sale.client.full_name", read_only=True)
    client_id = serializers.IntegerField(source="sale.client_id", read_only=True)
    apartment_label = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = (
            "id", "sale", "contract_number", "client_id", "client_name", "apartment_label", "kind", "amount",
            "paid_at", "method", "receipt_number", "comment", "created_by", "is_cancelled", "cancel_reason",
            "created_at",
        )
        read_only_fields = ("is_cancelled", "cancel_reason")

    def get_apartment_label(self, obj) -> str:
        return obj.sale.apartments_label

    def validate(self, attrs):
        sale = attrs.get("sale")
        if sale and sale.status == Sale.Status.CANCELLED:
            raise serializers.ValidationError({"sale": "Продажа отменена."})
        return attrs

    def create(self, validated):
        sale = validated.pop("sale")
        return services.add_payment(sale, self.context["request"].user, **validated)


class DocumentSerializer(serializers.ModelSerializer):
    file = SignedFileField(validators=[validate_document])
    uploaded_by = UserShortSerializer(read_only=True)
    client_name = serializers.CharField(source="sale.client.full_name", read_only=True)
    contract_number = serializers.CharField(source="sale.contract_number", read_only=True)

    class Meta:
        model = Document
        fields = (
            "id", "sale", "contract_number", "client_name", "doc_type", "title", "file", "size",
            "uploaded_by", "created_at",
        )
        read_only_fields = ("size",)


class ApartmentShortSerializer(serializers.ModelSerializer):
    block_name = serializers.CharField(source="block.name", read_only=True)
    project_name = serializers.CharField(source="block.project.name", read_only=True)
    project_address = serializers.CharField(source="block.project.address", read_only=True)

    class Meta:
        model = Apartment
        fields = (
            "id", "number", "entrance", "floor", "rooms", "area", "price", "finish", "block", "block_name",
            "project_name", "project_address",
        )


class ClientShortSerializer(serializers.ModelSerializer):
    class Meta:
        model = Client
        fields = ("id", "full_name", "phone", "email")


class SaleListSerializer(serializers.ModelSerializer):
    apartment = ApartmentShortSerializer(read_only=True)
    extra_apartments = ApartmentShortSerializer(many=True, read_only=True)
    total_area = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    monthly_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    client = ClientShortSerializer(read_only=True)
    seller = UserShortSerializer(read_only=True)
    total_amount = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    paid_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    debt_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    overdue_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    oldest_overdue = serializers.DateField(read_only=True)
    next_due_date = serializers.DateField(read_only=True)

    class Meta:
        model = Sale
        fields = (
            "id", "contract_number", "contract_date", "apartment", "extra_apartments", "total_area", "client",
            "seller", "price_per_m2", "price", "discount", "monthly_amount", "payment_type", "down_payment", "months", "first_due_date",
            "payment_day", "status", "total_amount", "paid_total",
            "debt_total", "overdue_total", "oldest_overdue", "next_due_date",
        )


class SaleDetailSerializer(SaleListSerializer):
    installments = InstallmentSerializer(many=True, read_only=True)
    payments = PaymentSerializer(many=True, read_only=True)
    documents = DocumentSerializer(many=True, read_only=True)
    summary = serializers.SerializerMethodField()

    class Meta(SaleListSerializer.Meta):
        fields = SaleListSerializer.Meta.fields + (
            "notes", "cancel_reason", "cancelled_at", "installments", "payments", "documents", "summary",
            "created_at",
        )

    def get_summary(self, obj) -> dict:
        return services.sale_summary(obj)


class SaleCreateSerializer(serializers.Serializer):
    apartment = serializers.PrimaryKeyRelatedField(queryset=Apartment.objects.all())
    extra_apartments = serializers.PrimaryKeyRelatedField(
        queryset=Apartment.objects.all(), many=True, required=False,
        help_text="Ещё квартиры в этом же договоре (общая сумма, один график)",
    )
    price_per_m2 = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True,
        help_text="Цена за 1 м² вручную: цена = общая площадь × цена за м²",
    )
    client = serializers.PrimaryKeyRelatedField(queryset=Client.objects.all(), required=False)
    new_client = ClientSerializer(required=False, help_text="Новый клиент, если client не указан")
    contract_number = serializers.CharField(max_length=50)
    contract_date = serializers.DateField()
    price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False)
    discount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"), default=Decimal("0"))
    payment_type = serializers.ChoiceField(choices=Sale.PaymentType.choices)
    down_payment = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"), default=Decimal("0"))
    months = serializers.IntegerField(min_value=0, max_value=240, default=0)
    first_due_date = serializers.DateField(required=False, allow_null=True)
    payment_day = serializers.IntegerField(
        min_value=1, max_value=31, required=False, allow_null=True,
        help_text="День оплаты каждого месяца (обязателен для рассрочки)",
    )
    down_payment_method = serializers.ChoiceField(choices=Payment.Method.choices, default=Payment.Method.CASH)
    record_down_payment = serializers.BooleanField(default=True)
    schedule = ScheduleRowSerializer(many=True, required=False, help_text="Свой график вместо автоматического")
    notes = serializers.CharField(required=False, allow_blank=True, default="")

    def validate_contract_number(self, value):
        if Sale.objects.filter(contract_number=value).exists():
            raise serializers.ValidationError("Договор с таким номером уже есть.")
        return value

    def validate(self, attrs):
        if not attrs.get("client") and not attrs.get("new_client"):
            raise serializers.ValidationError({"client": "Выберите клиента или заполните нового."})
        if attrs["payment_type"] == Sale.PaymentType.INSTALLMENT and not attrs.get("payment_day"):
            raise serializers.ValidationError({"payment_day": "Укажите день оплаты каждого месяца."})
        return attrs

    @transaction.atomic
    def create(self, validated):
        user = self.context["request"].user
        client = validated.pop("client", None)
        new_client = validated.pop("new_client", None)
        if client is None:
            client = Client.objects.create(created_by=user, **new_client)
        apartment = validated.pop("apartment")
        extras = validated.pop("extra_apartments", [])
        ppm = validated.pop("price_per_m2", None)
        apts = [apartment, *extras]
        price = validated.pop("price", None)
        if not price:
            if ppm:
                price = (sum((a.area for a in apts), Decimal("0")) * ppm).quantize(Decimal("0.01"))
            else:
                price = sum((a.price for a in apts), Decimal("0"))
        validated["extra_apartments"] = extras
        validated["price_per_m2"] = ppm
        if validated["payment_type"] == Sale.PaymentType.FULL:
            validated["down_payment"] = price - validated["discount"]
            validated["months"] = 0
        return services.create_sale(user=user, apartment=apartment, client=client, price=price, **validated)


class SchedulePreviewSerializer(serializers.Serializer):
    total = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"))
    down_payment = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"))
    months = serializers.IntegerField(min_value=1, max_value=240)
    first_due_date = serializers.DateField()
    payment_day = serializers.IntegerField(min_value=1, max_value=31, required=False, allow_null=True)


class RegenerateScheduleSerializer(serializers.Serializer):
    months = serializers.IntegerField(min_value=1, max_value=240, required=False)
    first_due_date = serializers.DateField(required=False)
    payment_day = serializers.IntegerField(min_value=1, max_value=31, required=False, allow_null=True)
    down_payment = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False)
    discount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False)


class PaymentDaySerializer(serializers.Serializer):
    payment_day = serializers.IntegerField(min_value=1, max_value=31)


class SaleUpdateSerializer(serializers.ModelSerializer):
    """Правка реквизитов договора без изменения денег (деньги — через график)."""

    class Meta:
        model = Sale
        fields = ("contract_number", "contract_date", "client", "notes")


class ReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=300)


class AuditLogSerializer(serializers.ModelSerializer):
    user = UserShortSerializer(read_only=True)

    class Meta:
        model = AuditLog
        fields = ("id", "user", "action", "model", "object_id", "object_repr", "details", "created_at")
