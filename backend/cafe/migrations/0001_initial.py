import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models

import cafe.models


class Migration(migrations.Migration):
    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="Category",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=60, unique=True)),
                ("icon", models.CharField(blank=True, max_length=8)),
                ("sort_order", models.PositiveIntegerField(default=0)),
            ],
            options={"ordering": ["sort_order", "name"], "verbose_name_plural": "categories"},
        ),
        migrations.CreateModel(
            name="DiningTable",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("number", models.PositiveIntegerField(unique=True)),
                ("label", models.CharField(blank=True, max_length=60)),
                ("seats", models.PositiveSmallIntegerField(default=4)),
                ("token", models.CharField(default=cafe.models.new_table_token, max_length=40, unique=True)),
                ("is_active", models.BooleanField(default=True)),
            ],
            options={"ordering": ["number"]},
        ),
        migrations.CreateModel(
            name="MenuItem",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=100)),
                ("name_np", models.CharField(blank=True, max_length=100, verbose_name="Nepali name")),
                ("description", models.TextField(blank=True)),
                ("price", models.DecimalField(decimal_places=2, max_digits=8)),
                ("prep_minutes", models.PositiveSmallIntegerField(default=10)),
                ("dietary", models.CharField(blank=True, help_text="Comma-separated tags, e.g. veg,spicy,gluten-free", max_length=120)),
                ("emoji", models.CharField(blank=True, max_length=8)),
                ("is_available", models.BooleanField(default=True)),
                ("is_featured", models.BooleanField(default=False)),
                ("sort_order", models.PositiveIntegerField(default=0)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("category", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="items", to="cafe.category")),
            ],
            options={"ordering": ["category__sort_order", "sort_order", "name"]},
        ),
        migrations.CreateModel(
            name="TableSession",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("session_key", models.CharField(default=cafe.models.new_session_key, max_length=64, unique=True)),
                ("status", models.CharField(choices=[("open", "Open"), ("paid", "Paid"), ("closed", "Closed")], default="open", max_length=10)),
                ("paid_via", models.CharField(blank=True, max_length=20)),
                ("opened_at", models.DateTimeField(auto_now_add=True)),
                ("paid_at", models.DateTimeField(blank=True, null=True)),
                ("closed_at", models.DateTimeField(blank=True, null=True)),
                ("table", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="sessions", to="cafe.diningtable")),
            ],
            options={"ordering": ["-opened_at"]},
        ),
        migrations.CreateModel(
            name="Order",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("client_ref", models.CharField(max_length=64)),
                ("status", models.CharField(choices=[("received", "Received"), ("preparing", "Preparing"), ("ready", "Ready"), ("served", "Served"), ("cancelled", "Cancelled")], default="received", max_length=12)),
                ("source", models.CharField(choices=[("diner", "Diner QR"), ("staff", "Staff assisted")], default="diner", max_length=10)),
                ("note", models.CharField(blank=True, max_length=240)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("status_changed_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("ready_at", models.DateTimeField(blank=True, null=True)),
                ("placed_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to=settings.AUTH_USER_MODEL)),
                ("session", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="orders", to="cafe.tablesession")),
            ],
            options={"ordering": ["created_at"]},
        ),
        migrations.AddConstraint(
            model_name="order",
            constraint=models.UniqueConstraint(fields=("session", "client_ref"), name="unique_order_submission"),
        ),
        migrations.CreateModel(
            name="OrderItem",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=100)),
                ("unit_price", models.DecimalField(decimal_places=2, max_digits=8)),
                ("quantity", models.PositiveSmallIntegerField()),
                ("note", models.CharField(blank=True, max_length=160)),
                ("menu_item", models.ForeignKey(null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to="cafe.menuitem")),
                ("order", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="items", to="cafe.order")),
            ],
        ),
        migrations.CreateModel(
            name="PaymentAttempt",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("provider", models.CharField(default="khalti", max_length=20)),
                ("pidx", models.CharField(blank=True, max_length=80, null=True, unique=True)),
                ("amount_paisa", models.PositiveIntegerField()),
                ("status", models.CharField(choices=[("initiated", "Initiated"), ("completed", "Completed"), ("pending", "Pending"), ("failed", "Failed / cancelled"), ("mismatch", "Amount or reference mismatch")], default="initiated", max_length=12)),
                ("provider_status", models.CharField(blank=True, max_length=40)),
                ("transaction_id", models.CharField(blank=True, max_length=80)),
                ("detail", models.CharField(blank=True, max_length=255)),
                ("mock_outcome", models.CharField(blank=True, max_length=20)),
                ("resolved", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("verified_at", models.DateTimeField(blank=True, null=True)),
                ("resolved_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to=settings.AUTH_USER_MODEL)),
                ("session", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="payments", to="cafe.tablesession")),
            ],
            options={"ordering": ["-created_at"]},
        ),
    ]
