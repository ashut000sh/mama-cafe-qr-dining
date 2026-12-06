"""Role-based access control. Roles are Django groups: manager, kitchen, server."""
from rest_framework.permissions import BasePermission

MANAGER, KITCHEN, SERVER = "manager", "kitchen", "server"
ROLES = [MANAGER, KITCHEN, SERVER]


def user_roles(user):
    if not user or not user.is_authenticated:
        return []
    if user.is_superuser:
        return list(ROLES)
    return list(user.groups.filter(name__in=ROLES).values_list("name", flat=True))


class HasRole(BasePermission):
    allowed: tuple = ()

    def has_permission(self, request, view):
        return bool(set(user_roles(request.user)) & set(self.allowed))


class IsManager(HasRole):
    allowed = (MANAGER,)


class IsKitchenOrManager(HasRole):
    allowed = (KITCHEN, MANAGER)


class IsFloorStaff(HasRole):
    """Servers and managers can take orders and confirm cash payments."""

    allowed = (SERVER, MANAGER)


class IsAnyStaff(HasRole):
    allowed = (MANAGER, KITCHEN, SERVER)
