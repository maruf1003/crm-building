from rest_framework.permissions import SAFE_METHODS, BasePermission


class IsSellerOrReadOnly(BasePermission):
    """Сотрудники: чтение — любой, запись — только продавец. Клиенту рабочие разделы CRM закрыты."""

    message = "Изменять данные может только продавец."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active):
            return False
        if not getattr(user, "is_staff_member", True):
            self.message = "Это раздел для сотрудников."
            return False
        if request.method in SAFE_METHODS:
            return True
        return getattr(user, "can_write", False)


class IsClient(BasePermission):
    """Только клиент со своим личным кабинетом."""

    message = "Этот раздел — личный кабинет клиента."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user and user.is_authenticated and user.is_active
            and getattr(user, "is_client", False) and user.client_id
        )
