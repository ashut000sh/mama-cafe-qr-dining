from django.contrib.auth.models import Group, User
from rest_framework import serializers

from .models import Category, DiningTable, MenuItem, Order, OrderItem, PaymentAttempt, TableSession
from .permissions import ROLES, user_roles


class MenuItemSerializer(serializers.ModelSerializer):
    dietary_tags = serializers.ListField(child=serializers.CharField(), read_only=True)
    category_name = serializers.CharField(source="category.name", read_only=True)

    class Meta:
        model = MenuItem
        fields = [
            "id", "category", "category_name", "name", "name_np", "description", "price",
            "prep_minutes", "dietary", "dietary_tags", "emoji", "is_available", "is_featured",
            "sort_order",
        ]

    def validate_price(self, value):
        if value <= 0:
            raise serializers.ValidationError("Price must be greater than zero.")
        return value


class CategorySerializer(serializers.ModelSerializer):
    item_count = serializers.IntegerField(source="items.count", read_only=True)

    class Meta:
        model = Category
        fields = ["id", "name", "icon", "sort_order", "item_count"]


class PublicCategorySerializer(serializers.ModelSerializer):
    items = MenuItemSerializer(many=True, read_only=True)

    class Meta:
        model = Category
        fields = ["id", "name", "icon", "items"]


class DiningTableSerializer(serializers.ModelSerializer):
    open_session = serializers.SerializerMethodField()

    class Meta:
        model = DiningTable
        fields = ["id", "number", "label", "seats", "token", "is_active", "open_session"]
        read_only_fields = ["token"]

    def get_open_session(self, obj):
        s = obj.open_session
        if not s:
            return None
        return {"id": s.id, "status": s.status, "total": str(s.total), "opened_at": s.opened_at}


class OrderItemSerializer(serializers.ModelSerializer):
    line_total = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)

    class Meta:
        model = OrderItem
        fields = ["id", "menu_item", "name", "unit_price", "quantity", "note", "line_total"]


class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    total = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    table_number = serializers.IntegerField(source="session.table.number", read_only=True)
    session_id = serializers.IntegerField(source="session.id", read_only=True)
    estimated_minutes = serializers.IntegerField(read_only=True)
    placed_by_name = serializers.CharField(source="placed_by.username", read_only=True, default=None)

    class Meta:
        model = Order
        fields = [
            "id", "session_id", "table_number", "status", "source", "note", "items", "total",
            "estimated_minutes", "placed_by_name", "created_at", "updated_at", "status_changed_at",
        ]


class OrderLineInput(serializers.Serializer):
    menu_item = serializers.IntegerField()
    quantity = serializers.IntegerField(min_value=1, max_value=20)
    note = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")


class OrderInput(serializers.Serializer):
    client_ref = serializers.CharField(max_length=64, min_length=8)
    note = serializers.CharField(max_length=240, required=False, allow_blank=True, default="")
    # Any price fields the browser sends are ignored; only ids and quantities are read.
    items = OrderLineInput(many=True)

    def validate_items(self, value):
        if not value:
            raise serializers.ValidationError("Your cart is empty.")
        if len(value) > 40:
            raise serializers.ValidationError("Too many lines in one order.")
        return value


class PaymentAttemptSerializer(serializers.ModelSerializer):
    amount = serializers.SerializerMethodField()
    table_number = serializers.IntegerField(source="session.table.number", read_only=True)
    session_status = serializers.CharField(source="session.status", read_only=True)
    session_total = serializers.DecimalField(source="session.total", max_digits=10, decimal_places=2, read_only=True)

    class Meta:
        model = PaymentAttempt
        fields = [
            "id", "session", "table_number", "session_status", "session_total", "provider", "pidx",
            "amount", "status", "provider_status", "transaction_id", "detail", "resolved",
            "created_at", "verified_at",
        ]

    def get_amount(self, obj):
        return f"{obj.amount_paisa / 100:.2f}"


class SessionSerializer(serializers.ModelSerializer):
    orders = OrderSerializer(many=True, read_only=True)
    total = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    table = serializers.SerializerMethodField()

    class Meta:
        model = TableSession
        fields = ["id", "table", "status", "paid_via", "total", "orders", "opened_at", "paid_at", "closed_at"]

    def get_table(self, obj):
        return {"id": obj.table.id, "number": obj.table.number, "label": obj.table.label}


class StaffUserSerializer(serializers.ModelSerializer):
    role = serializers.ChoiceField(choices=ROLES, write_only=True, required=False)
    roles = serializers.SerializerMethodField()
    password = serializers.CharField(write_only=True, required=False, min_length=6)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "is_active", "role", "roles", "password", "last_login"]
        read_only_fields = ["last_login"]

    def get_roles(self, obj):
        return user_roles(obj)

    def validate(self, attrs):
        if self.instance is None:
            if not attrs.get("password"):
                raise serializers.ValidationError({"password": "A password is required for new staff."})
            if not attrs.get("role"):
                raise serializers.ValidationError({"role": "Choose a role."})
        return attrs

    def _apply_role(self, user, role):
        if role:
            user.groups.remove(*Group.objects.filter(name__in=ROLES))
            group, _ = Group.objects.get_or_create(name=role)
            user.groups.add(group)

    def create(self, validated):
        role = validated.pop("role")
        password = validated.pop("password")
        user = User(**validated)
        user.set_password(password)
        user.save()
        self._apply_role(user, role)
        return user

    def update(self, instance, validated):
        role = validated.pop("role", None)
        password = validated.pop("password", None)
        for k, v in validated.items():
            setattr(instance, k, v)
        if password:
            instance.set_password(password)
        instance.save()
        self._apply_role(instance, role)
        return instance
