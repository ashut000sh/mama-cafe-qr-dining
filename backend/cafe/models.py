"""Data model for the QR dining system.

Tables carry an unguessable QR token. A scan opens (or joins) the table's
active TableSession, which is the bill. A session may hold several Orders,
each with OrderItems that copy the unit price at the time of ordering, so a
later menu change never alters a bill that is already open. Payment attempts
are recorded against the session.
"""
import secrets
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Sum
from django.utils import timezone


def new_table_token() -> str:
    return secrets.token_urlsafe(12)


def new_session_key() -> str:
    return secrets.token_urlsafe(24)


class DiningTable(models.Model):
    number = models.PositiveIntegerField(unique=True)
    label = models.CharField(max_length=60, blank=True)
    seats = models.PositiveSmallIntegerField(default=4)
    token = models.CharField(max_length=40, unique=True, default=new_table_token)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["number"]

    def __str__(self):
        return f"Table {self.number}"

    @property
    def open_session(self):
        return self.sessions.filter(status__in=[TableSession.OPEN, TableSession.PAID]).first()


class Category(models.Model):
    name = models.CharField(max_length=60, unique=True)
    icon = models.CharField(max_length=8, blank=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name_plural = "categories"

    def __str__(self):
        return self.name


class MenuItem(models.Model):
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="items")
    name = models.CharField(max_length=100)
    name_np = models.CharField("Nepali name", max_length=100, blank=True)
    description = models.TextField(blank=True)
    price = models.DecimalField(max_digits=8, decimal_places=2)
    prep_minutes = models.PositiveSmallIntegerField(default=10)
    dietary = models.CharField(
        max_length=120, blank=True, help_text="Comma-separated tags, e.g. veg,spicy,gluten-free"
    )
    emoji = models.CharField(max_length=8, blank=True)
    is_available = models.BooleanField(default=True)
    is_featured = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category__sort_order", "sort_order", "name"]

    def __str__(self):
        return self.name

    @property
    def dietary_tags(self):
        return [t.strip() for t in self.dietary.split(",") if t.strip()]


class TableSession(models.Model):
    """One party at one table: the bill that groups its orders."""

    OPEN, PAID, CLOSED = "open", "paid", "closed"
    STATUS_CHOICES = [(OPEN, "Open"), (PAID, "Paid"), (CLOSED, "Closed")]

    table = models.ForeignKey(DiningTable, on_delete=models.PROTECT, related_name="sessions")
    session_key = models.CharField(max_length=64, unique=True, default=new_session_key)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=OPEN)
    paid_via = models.CharField(max_length=20, blank=True)
    opened_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-opened_at"]

    def __str__(self):
        return f"Bill #{self.pk} ({self.table})"

    @property
    def total(self) -> Decimal:
        value = (
            OrderItem.objects.filter(order__session=self)
            .exclude(order__status=Order.CANCELLED)
            .aggregate(s=Sum(models.F("unit_price") * models.F("quantity"), output_field=models.DecimalField(max_digits=12, decimal_places=2)))["s"]
        )
        return (value or Decimal("0")).quantize(Decimal("0.01"))

    @property
    def total_paisa(self) -> int:
        return int(self.total * 100)

    def mark_paid(self, via: str):
        self.status = self.PAID
        self.paid_via = via
        self.paid_at = timezone.now()
        self.save(update_fields=["status", "paid_via", "paid_at"])

    def close(self):
        self.status = self.CLOSED
        self.closed_at = timezone.now()
        self.save(update_fields=["status", "closed_at"])


class Order(models.Model):
    RECEIVED, PREPARING, READY, SERVED, CANCELLED = "received", "preparing", "ready", "served", "cancelled"
    STATUS_CHOICES = [
        (RECEIVED, "Received"),
        (PREPARING, "Preparing"),
        (READY, "Ready"),
        (SERVED, "Served"),
        (CANCELLED, "Cancelled"),
    ]
    # Allowed kitchen transitions.
    TRANSITIONS = {
        RECEIVED: {PREPARING, CANCELLED},
        PREPARING: {READY, CANCELLED},
        READY: {SERVED},
        SERVED: set(),
        CANCELLED: set(),
    }
    SOURCE_CHOICES = [("diner", "Diner QR"), ("staff", "Staff assisted")]

    session = models.ForeignKey(TableSession, on_delete=models.CASCADE, related_name="orders")
    client_ref = models.CharField(max_length=64)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=RECEIVED)
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="diner")
    note = models.CharField(max_length=240, blank=True)
    placed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    status_changed_at = models.DateTimeField(default=timezone.now)
    ready_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(fields=["session", "client_ref"], name="unique_order_submission")
        ]

    def __str__(self):
        return f"Order #{self.pk}"

    @property
    def total(self) -> Decimal:
        return sum((i.line_total for i in self.items.all()), Decimal("0"))

    @property
    def estimated_minutes(self) -> int:
        return max((i.menu_item.prep_minutes for i in self.items.all() if i.menu_item), default=10)


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    menu_item = models.ForeignKey(MenuItem, null=True, on_delete=models.SET_NULL, related_name="+")
    name = models.CharField(max_length=100)
    unit_price = models.DecimalField(max_digits=8, decimal_places=2)
    quantity = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=160, blank=True)

    @property
    def line_total(self) -> Decimal:
        return self.unit_price * self.quantity


class PaymentAttempt(models.Model):
    INITIATED, COMPLETED, PENDING, FAILED, MISMATCH = "initiated", "completed", "pending", "failed", "mismatch"
    STATUS_CHOICES = [
        (INITIATED, "Initiated"),
        (COMPLETED, "Completed"),
        (PENDING, "Pending"),
        (FAILED, "Failed / cancelled"),
        (MISMATCH, "Amount or reference mismatch"),
    ]
    EXCEPTION_STATUSES = [PENDING, FAILED, MISMATCH]

    session = models.ForeignKey(TableSession, on_delete=models.CASCADE, related_name="payments")
    provider = models.CharField(max_length=20, default="khalti")
    pidx = models.CharField(max_length=80, unique=True, null=True, blank=True)
    amount_paisa = models.PositiveIntegerField()
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=INITIATED)
    provider_status = models.CharField(max_length=40, blank=True)
    transaction_id = models.CharField(max_length=80, blank=True)
    detail = models.CharField(max_length=255, blank=True)
    mock_outcome = models.CharField(max_length=20, blank=True)
    resolved = models.BooleanField(default=False)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    verified_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.provider} {self.pidx or self.pk} ({self.status})"
