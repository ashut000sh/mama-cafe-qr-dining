from django.contrib import admin

from .models import Category, DiningTable, MenuItem, Order, OrderItem, PaymentAttempt, TableSession


@admin.register(DiningTable)
class DiningTableAdmin(admin.ModelAdmin):
    list_display = ("number", "label", "seats", "is_active", "token")


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "icon", "sort_order")


@admin.register(MenuItem)
class MenuItemAdmin(admin.ModelAdmin):
    list_display = ("name", "category", "price", "prep_minutes", "is_available")
    list_filter = ("category", "is_available")
    search_fields = ("name", "name_np")


class OrderItemInline(admin.TabularInline):
    model = OrderItem
    extra = 0


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "status", "source", "created_at")
    list_filter = ("status", "source")
    inlines = [OrderItemInline]


@admin.register(TableSession)
class TableSessionAdmin(admin.ModelAdmin):
    list_display = ("id", "table", "status", "paid_via", "opened_at", "paid_at")
    list_filter = ("status",)


@admin.register(PaymentAttempt)
class PaymentAttemptAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "provider", "pidx", "amount_paisa", "status", "resolved", "created_at")
    list_filter = ("status", "provider", "resolved")
