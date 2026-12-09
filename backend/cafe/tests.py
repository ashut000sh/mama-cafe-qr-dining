"""Acceptance-gate tests (paper, Chapter 4): routing, duplicates, payment, access."""
from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import Category, DiningTable, MenuItem, Order, PaymentAttempt, TableSession


@override_settings(KHALTI_MODE="mock", REST_FRAMEWORK={
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.TokenAuthentication"],
    "DEFAULT_THROTTLE_RATES": {"diner_orders": "1000/min", "diner_read": "1000/min", "login": "1000/min"},
    "EXCEPTION_HANDLER": "cafe.exceptions.api_exception_handler",
})
class DinerFlowTests(APITestCase):
    def setUp(self):
        cache.clear()  # reset throttle counters between tests
        self.table = DiningTable.objects.create(number=1)
        cat = Category.objects.create(name="Momo")
        self.momo = MenuItem.objects.create(category=cat, name="Veg Momo", price=Decimal("180"))
        self.tea = MenuItem.objects.create(category=cat, name="Chiya", price=Decimal("60"))
        r = self.client.post(f"/api/t/{self.table.token}/session/", {}, format="json")
        self.key = r.data["session_key"]
        self.h = {"HTTP_X_SESSION_KEY": self.key}

    def order(self, ref="ref-00000001", items=None):
        items = items or [{"menu_item": self.momo.id, "quantity": 2, "price": "1"}]
        return self.client.post("/api/orders/", {"client_ref": ref, "items": items}, format="json", **self.h)

    def test_public_table_qr_list_needs_no_login(self):
        r = self.client.get("/api/public/tables/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data[0]["token"], self.table.token)
        self.table.is_active = False
        self.table.save()
        self.assertEqual(self.client.get("/api/public/tables/").data, [])

    def test_unknown_table_is_refused(self):
        self.assertEqual(self.client.get("/api/t/not-a-real-token/menu/").status_code, 404)
        self.table.is_active = False
        self.table.save()
        self.assertEqual(self.client.get(f"/api/t/{self.table.token}/menu/").status_code, 404)

    def test_routing_and_server_side_price(self):
        r = self.order()
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["table_number"], 1)
        self.assertEqual(Decimal(r.data["total"]), Decimal("360"))  # browser price ignored

    def test_duplicate_submission_creates_one_ticket(self):
        a, b = self.order(), self.order()
        self.assertEqual(a.status_code, 201)
        self.assertEqual(b.status_code, 200)
        self.assertEqual(a.data["id"], b.data["id"])
        self.assertEqual(Order.objects.count(), 1)

    def test_sold_out_rejected(self):
        self.momo.is_available = False
        self.momo.save()
        self.assertEqual(self.order().status_code, 400)

    def test_payment_verified_only_when_amount_matches(self):
        self.order()
        init = self.client.post("/api/payments/initiate/", {}, format="json", **self.h)
        pidx = init.data["pidx"]
        # Diner orders more after starting checkout -> amounts no longer match.
        self.order(ref="ref-00000002", items=[{"menu_item": self.tea.id, "quantity": 1}])
        self.client.post("/api/payments/mock-checkout/", {"pidx": pidx, "outcome": "completed"}, format="json")
        v = self.client.post("/api/payments/verify/", {"pidx": pidx}, format="json", **self.h)
        self.assertEqual(v.data["status"], PaymentAttempt.MISMATCH)
        self.assertEqual(TableSession.objects.get().status, TableSession.OPEN)

        init = self.client.post("/api/payments/initiate/", {}, format="json", **self.h)
        self.client.post("/api/payments/mock-checkout/", {"pidx": init.data["pidx"], "outcome": "completed"}, format="json")
        v = self.client.post("/api/payments/verify/", {"pidx": init.data["pidx"]}, format="json", **self.h)
        self.assertEqual(v.data["status"], PaymentAttempt.COMPLETED)
        self.assertEqual(TableSession.objects.get().status, TableSession.PAID)

    def test_cancelled_payment_leaves_bill_open(self):
        self.order()
        init = self.client.post("/api/payments/initiate/", {}, format="json", **self.h)
        self.client.post("/api/payments/mock-checkout/", {"pidx": init.data["pidx"], "outcome": "canceled"}, format="json")
        v = self.client.post("/api/payments/verify/", {"pidx": init.data["pidx"]}, format="json", **self.h)
        self.assertEqual(v.data["status"], PaymentAttempt.FAILED)
        self.assertEqual(TableSession.objects.get().status, TableSession.OPEN)

    def test_other_session_cannot_read_order(self):
        oid = self.order().data["id"]
        r = self.client.get(f"/api/orders/{oid}/", HTTP_X_SESSION_KEY="someone-else")
        self.assertEqual(r.status_code, 404)

    def test_rbac(self):
        kitchen = User.objects.create_user("k", password="pass1234")
        kitchen.groups.add(Group.objects.get_or_create(name="kitchen")[0])
        self.client.force_authenticate(kitchen)
        self.assertEqual(self.client.get("/api/manager/report/").status_code, 403)
        oid = self.order().data["id"]
        r = self.client.patch(f"/api/orders/{oid}/status/", {"status": "preparing"}, format="json")
        self.assertEqual(r.status_code, 200)
        r = self.client.patch(f"/api/orders/{oid}/status/", {"status": "received"}, format="json")
        self.assertEqual(r.status_code, 400)
