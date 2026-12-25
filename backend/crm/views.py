from datetime import date

from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Prefetch, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from . import services
from .contract import contract_data
from .filters import (
    ApartmentFilter, AuditLogFilter, BlockFilter, ClientFilter, DocumentFilter, InstallmentFilter, PaymentFilter,
    SaleFilter,
)
from .models import (
    ZERO, Apartment, ApartmentTour, AuditLog, Block, Client, Document, Installment, Payment, Project, Sale,
)
from .selectors import MONEY, annotate_sales
from .serializers import (
    ApartmentBulkCreateSerializer, ApartmentSerializer, ApartmentTourSerializer, AuditLogSerializer, BlockSerializer, ClientSerializer,
    DocumentSerializer, InstallmentRowSerializer, PaymentDaySerializer, PaymentSerializer, ProjectSerializer,
    ReasonSerializer, RegenerateScheduleSerializer, ReserveSerializer, SaleCreateSerializer, SaleDetailSerializer,
    SaleListSerializer, SaleUpdateSerializer, ScheduleRowSerializer, SchedulePreviewSerializer, SetTourSerializer,
)

FILE_PARSERS = [MultiPartParser, FormParser, JSONParser]


class AuditMixin:
    """Пишет создание/изменение/удаление в журнал действий."""

    def perform_create(self, serializer):
        extra = {}
        model = serializer.Meta.model if hasattr(serializer, "Meta") else None
        if model is not None and any(f.name == "created_by" for f in model._meta.fields):
            extra["created_by"] = self.request.user
        if model is not None and any(f.name == "uploaded_by" for f in model._meta.fields):
            extra["uploaded_by"] = self.request.user
        obj = serializer.save(**extra)
        services.log(self.request.user, "create", obj)

    def perform_update(self, serializer):
        obj = serializer.save()
        services.log(self.request.user, "update", obj, fields=",".join(serializer.validated_data.keys()))

    def perform_destroy(self, instance):
        services.log(self.request.user, "delete", instance)
        instance.delete()


def _apartment_counts(prefix: str):
    return {
        "apartments_total": Count(f"{prefix}", distinct=True),
        "apartments_free": Count(f"{prefix}", filter=Q(**{f"{prefix}__status": Apartment.Status.FREE}), distinct=True),
        "apartments_reserved": Count(
            f"{prefix}", filter=Q(**{f"{prefix}__status": Apartment.Status.RESERVED}), distinct=True
        ),
        "apartments_sold": Count(f"{prefix}", filter=Q(**{f"{prefix}__status": Apartment.Status.SOLD}), distinct=True),
    }


@extend_schema_view(
    list=extend_schema(tags=["objects"], summary="Объекты"),
    retrieve=extend_schema(tags=["objects"]), create=extend_schema(tags=["objects"]),
    update=extend_schema(tags=["objects"]), partial_update=extend_schema(tags=["objects"]),
    destroy=extend_schema(tags=["objects"]),
)
class ProjectViewSet(AuditMixin, viewsets.ModelViewSet):
    serializer_class = ProjectSerializer
    parser_classes = FILE_PARSERS
    search_fields = ["name", "address"]
    ordering_fields = ["name", "created_at"]
    filterset_fields = ["status"]

    def get_queryset(self):
        counts = _apartment_counts("blocks__apartments")
        counts.pop("apartments_reserved")
        return Project.objects.annotate(blocks_count=Count("blocks", distinct=True), **counts)


@extend_schema_view(
    list=extend_schema(tags=["objects"], summary="Блоки (дома)"),
    retrieve=extend_schema(tags=["objects"]), create=extend_schema(tags=["objects"]),
    update=extend_schema(tags=["objects"]), partial_update=extend_schema(tags=["objects"]),
    destroy=extend_schema(tags=["objects"]),
)
class BlockViewSet(AuditMixin, viewsets.ModelViewSet):
    serializer_class = BlockSerializer
    parser_classes = FILE_PARSERS
    filterset_class = BlockFilter
    search_fields = ["name", "project__name"]
    ordering_fields = ["name", "floors", "completion_date"]

    def get_queryset(self):
        return Block.objects.select_related("project").annotate(**_apartment_counts("apartments"))


@extend_schema_view(
    list=extend_schema(tags=["apartments"], summary="Квартиры (фильтры: объект, блок, подъезд, этаж, комнаты, цена…)"),
    retrieve=extend_schema(tags=["apartments"]), create=extend_schema(tags=["apartments"]),
    update=extend_schema(tags=["apartments"]), partial_update=extend_schema(tags=["apartments"]),
    destroy=extend_schema(tags=["apartments"]),
)
class ApartmentViewSet(AuditMixin, viewsets.ModelViewSet):
    serializer_class = ApartmentSerializer
    parser_classes = FILE_PARSERS
    filterset_class = ApartmentFilter
    search_fields = ["number", "notes", "reserved_for"]
    ordering_fields = ["number", "floor", "entrance", "area", "price", "rooms"]

    def get_queryset(self):
        if not getattr(self, "swagger_fake_view", False):
            Apartment.release_expired_reservations()
        active = Sale.objects.exclude(status=Sale.Status.CANCELLED).select_related("client")
        qs = Apartment.objects.select_related("block__project", "tour").prefetch_related(
            Prefetch("sales", queryset=active, to_attr="active_sales"),
            Prefetch("extra_sales", queryset=active, to_attr="active_extra_sales"),
        )
        return qs

    def perform_destroy(self, instance):
        if instance.sales.exists() or instance.extra_sales.exists():
            from rest_framework.exceptions import ValidationError

            raise ValidationError({"detail": "По квартире есть продажи (в т.ч. отменённые) — удалить нельзя."})
        super().perform_destroy(instance)

    @extend_schema(tags=["apartments"], request=ApartmentBulkCreateSerializer, responses=ApartmentSerializer(many=True),
                   summary="Массово создать квартиры блока по шаблону этажа")
    @action(detail=False, methods=["post"], url_path="bulk-create", parser_classes=[JSONParser])
    def bulk_create(self, request):
        ser = ApartmentBulkCreateSerializer(data=request.data, context={"request": request})
        ser.is_valid(raise_exception=True)
        created = ser.save()
        services.log(request.user, "bulk_create", ser.validated_data["block"], count=len(created))
        return Response(ApartmentSerializer(created, many=True, context={"request": request}).data,
                        status=status.HTTP_201_CREATED)

    @extend_schema(tags=["apartments"], request=SetTourSerializer, responses=OpenApiTypes.OBJECT,
                   summary="Прикрепить один 3D-тур сразу к нескольким квартирам (tour=null — открепить)")
    @action(detail=False, methods=["post"], url_path="set-tour", parser_classes=[JSONParser])
    def set_tour(self, request):
        ser = SetTourSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        apartments, tour = ser.validated_data["apartments"], ser.validated_data["tour"]
        updated = Apartment.objects.filter(pk__in=[a.pk for a in apartments]).update(
            tour=tour, updated_at=timezone.now())
        services.log(request.user, "set_tour" if tour else "clear_tour", tour or apartments[0],
                     apartments=", ".join(str(a.number) for a in apartments))
        return Response({"updated": updated})

    @extend_schema(tags=["apartments"], request=ReserveSerializer, responses=ApartmentSerializer, summary="Забронировать")
    @action(detail=True, methods=["post"], parser_classes=[JSONParser])
    def reserve(self, request, pk=None):
        apt = self.get_object()
        if apt.status != Apartment.Status.FREE:
            return Response({"detail": "Квартира не свободна."}, status=400)
        ser = ReserveSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        apt.status = Apartment.Status.RESERVED
        apt.reserved_until = ser.validated_data["reserved_until"]
        apt.reserved_for = ser.validated_data["reserved_for"]
        apt.save()
        services.log(request.user, "reserve", apt, until=apt.reserved_until)
        return Response(self.get_serializer(apt).data)

    @extend_schema(tags=["apartments"], request=None, responses=ApartmentSerializer, summary="Снять бронь")
    @action(detail=True, methods=["post"])
    def unreserve(self, request, pk=None):
        apt = self.get_object()
        if apt.status != Apartment.Status.RESERVED:
            return Response({"detail": "Квартира не в брони."}, status=400)
        apt.status = Apartment.Status.FREE
        apt.save()
        services.log(request.user, "unreserve", apt)
        return Response(self.get_serializer(apt).data)


@extend_schema_view(
    list=extend_schema(tags=["apartments"], summary="3D-туры квартир (один файл на все одинаковые квартиры)"),
    retrieve=extend_schema(tags=["apartments"]), create=extend_schema(tags=["apartments"]),
    destroy=extend_schema(tags=["apartments"], summary="Удалить тур вместе с файлом (у квартир он открепится)"),
)
class ApartmentTourViewSet(AuditMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                           mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = ApartmentTourSerializer
    parser_classes = [MultiPartParser, FormParser]
    search_fields = ["name"]
    ordering_fields = ["name", "created_at", "size"]

    def get_queryset(self):
        return ApartmentTour.objects.annotate(apartments_count=Count("apartments")).order_by("-created_at", "-id")

    @transaction.atomic
    def perform_destroy(self, instance):
        storage, name = instance.file.storage, instance.file.name
        super().perform_destroy(instance)
        transaction.on_commit(lambda: storage.delete(name))


def client_queryset():
    sales = annotate_sales(
        Sale.objects.filter(client=OuterRef("pk")).exclude(status=Sale.Status.CANCELLED)
    ).order_by().values("client")

    def agg(field):
        return Coalesce(
            Subquery(sales.annotate(s=Sum(field)).values("s")[:1], output_field=MONEY), Value(ZERO, output_field=MONEY)
        )

    return Client.objects.select_related("created_by").annotate(
        sales_count=Coalesce(
            Subquery(sales.annotate(c=Count("pk")).values("c")[:1], output_field=IntegerField()), Value(0)
        ),
        total_amount=agg("total_amount"),
        paid_total=agg("paid_total"),
        debt_total=agg("debt_total"),
        overdue_total=agg("overdue_total"),
    )


@extend_schema_view(
    list=extend_schema(tags=["clients"], summary="Клиенты (поиск по ФИО/телефону/почте)"),
    retrieve=extend_schema(tags=["clients"]), create=extend_schema(tags=["clients"]),
    update=extend_schema(tags=["clients"]), partial_update=extend_schema(tags=["clients"]),
    destroy=extend_schema(tags=["clients"]),
)
class ClientViewSet(AuditMixin, viewsets.ModelViewSet):
    serializer_class = ClientSerializer
    filterset_class = ClientFilter
    search_fields = ["full_name", "phone", "phone2", "email", "passport"]
    ordering_fields = ["full_name", "created_at", "debt_total", "overdue_total", "paid_total"]

    def get_queryset(self):
        return client_queryset()

    def perform_destroy(self, instance):
        if instance.sales.exists():
            from rest_framework.exceptions import ValidationError

            raise ValidationError({"detail": "У клиента есть продажи — удалить нельзя."})
        super().perform_destroy(instance)


@extend_schema_view(
    list=extend_schema(tags=["sales"], summary="Продажи (фильтры: объект, блок, продавец, период, просрочка…)"),
    retrieve=extend_schema(tags=["sales"], summary="Продажа: график, платежи, документы, итоги"),
    create=extend_schema(tags=["sales"], request=SaleCreateSerializer, responses=SaleDetailSerializer,
                         summary="Оформить продажу (график строится автоматически)"),
    partial_update=extend_schema(tags=["sales"], request=SaleUpdateSerializer, responses=SaleDetailSerializer),
    update=extend_schema(tags=["sales"], request=SaleUpdateSerializer, responses=SaleDetailSerializer),
)
class SaleViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                  mixins.UpdateModelMixin, viewsets.GenericViewSet):
    filterset_class = SaleFilter
    search_fields = ["contract_number", "client__full_name", "client__phone", "notes"]
    ordering_fields = ["contract_date", "contract_number", "price", "paid_total", "debt_total", "overdue_total",
                       "oldest_overdue", "next_due_date"]

    def get_queryset(self):
        qs = Sale.objects.select_related("apartment__block__project", "client", "seller").prefetch_related(
            "extra_apartments__block__project", "installments")
        if self.action == "retrieve":
            qs = qs.prefetch_related(
                "installments__notifications",
                Prefetch("payments", queryset=Payment.objects.select_related(
                    "created_by", "sale__client", "sale__apartment__block__project")),
                Prefetch("documents", queryset=Document.objects.select_related("uploaded_by", "sale__client")),
            )
        return annotate_sales(qs)

    def get_serializer_class(self):
        if self.action == "list":
            return SaleListSerializer
        if self.action == "create":
            return SaleCreateSerializer
        if self.action in ("update", "partial_update"):
            return SaleUpdateSerializer
        return SaleDetailSerializer

    def _detail(self, sale):
        sale = self.get_queryset().prefetch_related("installments__notifications", "payments", "documents").get(pk=sale.pk)
        return Response(SaleDetailSerializer(sale, context=self.get_serializer_context()).data)

    def create(self, request, *args, **kwargs):
        ser = SaleCreateSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        sale = ser.save()
        resp = self._detail(sale)
        resp.status_code = status.HTTP_201_CREATED
        return resp

    def update(self, request, *args, **kwargs):
        sale = self.get_object()
        ser = SaleUpdateSerializer(sale, data=request.data, partial=kwargs.get("partial", False))
        ser.is_valid(raise_exception=True)
        ser.save()
        services.log(request.user, "update", sale, fields=",".join(ser.validated_data.keys()))
        return self._detail(sale)

    @extend_schema(tags=["sales"], request=ScheduleRowSerializer(many=True), responses=SaleDetailSerializer,
                   summary="Сохранить отредактированный график (сумма = остаток после взноса)")
    @action(detail=True, methods=["put"], url_path="schedule")
    def schedule(self, request, pk=None):
        sale = self.get_object()
        ser = ScheduleRowSerializer(data=request.data, many=True)
        ser.is_valid(raise_exception=True)
        services.replace_schedule(sale, ser.validated_data, request.user)
        return self._detail(sale)

    @extend_schema(tags=["sales"], request=RegenerateScheduleSerializer, responses=SaleDetailSerializer,
                   summary="Пересоздать график по новым условиям")
    @action(detail=True, methods=["post"], url_path="regenerate-schedule")
    def regenerate_schedule(self, request, pk=None):
        sale = self.get_object()
        ser = RegenerateScheduleSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.regenerate_schedule(sale, request.user, **ser.validated_data)
        return self._detail(sale)

    @extend_schema(tags=["sales"], request=PaymentDaySerializer, responses=SaleDetailSerializer,
                   summary="Изменить день оплаты (сдвигаются только даты неоплаченных месяцев)")
    @action(detail=True, methods=["post"], url_path="payment-day")
    def payment_day(self, request, pk=None):
        sale = self.get_object()
        ser = PaymentDaySerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.change_payment_day(sale, ser.validated_data["payment_day"], request.user)
        return self._detail(sale)

    @extend_schema(tags=["sales"], request=ReasonSerializer, responses=SaleDetailSerializer,
                   summary="Отменить продажу (квартира освобождается)")
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        sale = self.get_object()
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.cancel_sale(sale, request.user, ser.validated_data["reason"])
        return self._detail(sale)

    @extend_schema(tags=["sales"], responses=OpenApiTypes.OBJECT, summary="Данные для печати договора (с подписью и печатью)")
    @action(detail=True, methods=["get"])
    def contract(self, request, pk=None):
        sale = self.get_object()
        services.log(request.user, "contract", sale)
        return Response(contract_data(sale))

    @extend_schema(tags=["sales"], responses=AuditLogSerializer(many=True),
                   summary="История продажи: кто оформил, принимал платежи, менял график, загружал документы")
    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        sale = self.get_object()
        sid = str(sale.pk)
        payments = [str(i) for i in sale.payments.values_list("pk", flat=True)]
        documents = [str(i) for i in sale.documents.values_list("pk", flat=True)]
        logs = AuditLog.objects.filter(
            Q(model="Sale", object_id=sid)
            | Q(model="Payment", object_id__in=payments)
            | Q(model="Document", object_id__in=documents)
            | Q(model="Document", details__sale=sid)
        ).select_related("user").order_by("-created_at", "-id")[:300]
        return Response(AuditLogSerializer(logs, many=True).data)

    @extend_schema(tags=["sales"], request=SchedulePreviewSerializer, responses=ScheduleRowSerializer(many=True),
                   summary="Предпросмотр графика до оформления")
    @action(detail=False, methods=["post"], url_path="preview-schedule")
    def preview_schedule(self, request):
        ser = SchedulePreviewSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        rows = services.build_schedule(d["total"] - d["down_payment"], d["months"], d["first_due_date"],
                                       d.get("payment_day"))
        return Response([{"number": r.number, "due_date": r.due_date, "amount": r.amount} for r in rows])

    @extend_schema(tags=["sales"], responses={200: dict}, summary="Следующий свободный номер договора")
    @action(detail=False, methods=["get"], url_path="next-number")
    def next_number(self, request):
        year = date.today().year
        prefix = f"SS-{year}-"
        nums = Sale.objects.filter(contract_number__startswith=prefix).values_list("contract_number", flat=True)
        last = max((int(n[len(prefix):]) for n in nums if n[len(prefix):].isdigit()), default=0)
        return Response({"contract_number": f"{prefix}{last + 1:04d}"})


@extend_schema_view(list=extend_schema(tags=["schedule"], summary="Строки графиков всех клиентов (фильтры)"),
                    retrieve=extend_schema(tags=["schedule"]))
class InstallmentViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = InstallmentRowSerializer
    filterset_class = InstallmentFilter
    ordering_fields = ["due_date", "amount", "number", "paid_amount"]
    ordering = ["due_date"]

    def get_queryset(self):
        return Installment.objects.select_related("sale__client", "sale__apartment__block__project").prefetch_related(
            "sale__extra_apartments__block__project", "notifications").exclude(sale__status=Sale.Status.CANCELLED)


@extend_schema_view(
    list=extend_schema(tags=["payments"], summary="Платежи (фильтры: период, способ, клиент, продавец…)"),
    retrieve=extend_schema(tags=["payments"]),
    create=extend_schema(tags=["payments"], summary="Принять платёж (распределяется по графику)"),
)
class PaymentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                     viewsets.GenericViewSet):
    serializer_class = PaymentSerializer
    filterset_class = PaymentFilter
    search_fields = ["sale__contract_number", "sale__client__full_name", "sale__client__phone", "receipt_number",
                     "comment"]
    ordering_fields = ["paid_at", "amount", "created_at"]

    def get_queryset(self):
        return Payment.objects.select_related("sale__client", "sale__apartment__block__project", "created_by").prefetch_related(
            "sale__extra_apartments__block__project")

    @extend_schema(tags=["payments"], request=ReasonSerializer, responses=PaymentSerializer,
                   summary="Отменить платёж (с причиной)")
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        payment = self.get_object()
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.cancel_payment(payment, request.user, ser.validated_data["reason"])
        return Response(self.get_serializer(payment).data)


@extend_schema_view(
    list=extend_schema(tags=["documents"], summary="Документы (договоры и др.)"),
    retrieve=extend_schema(tags=["documents"]), create=extend_schema(tags=["documents"]),
    destroy=extend_schema(tags=["documents"]),
)
class DocumentViewSet(AuditMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                      mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = DocumentSerializer
    parser_classes = [MultiPartParser, FormParser]
    filterset_class = DocumentFilter
    search_fields = ["title", "sale__contract_number", "sale__client__full_name"]
    ordering_fields = ["created_at", "size"]

    def get_queryset(self):
        return Document.objects.select_related("sale__client", "uploaded_by")

    # В журнал пишем и продажу: так удалённый документ остаётся в истории договора
    def perform_create(self, serializer):
        doc = serializer.save(uploaded_by=self.request.user)
        services.log(self.request.user, "create", doc, sale=doc.sale_id, doc_type=doc.doc_type)

    def perform_destroy(self, instance):
        services.log(self.request.user, "delete", instance, sale=instance.sale_id, doc_type=instance.doc_type)
        instance.delete()


@extend_schema_view(list=extend_schema(tags=["audit"], summary="Журнал действий"), retrieve=extend_schema(tags=["audit"]))
class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AuditLogSerializer
    filterset_class = AuditLogFilter
    search_fields = ["object_repr", "action"]
    queryset = AuditLog.objects.select_related("user")

