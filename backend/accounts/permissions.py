from rest_framework.permissions import SAFE_METHODS, BasePermission


class IsSellerOrReadOnly(BasePermission):
    """Чтение — любой авторизованный пользователь; запись — только продавец."""

    message = "Изменять данные может только продавец."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active):
            return False
        if request.method in SAFE_METHODS:
            return True
        return getattr(user, "can_write", False)
