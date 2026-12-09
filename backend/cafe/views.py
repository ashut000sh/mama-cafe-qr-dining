import logging
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count, DecimalField, F, Prefetch, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.authtoken.models import Token
from rest_framework.decorators import action, api_view, permission_classes, throttle_classes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import payments
from .models import Category, DiningTable, MenuItem, Order, OrderItem, PaymentAttempt, TableSession
from .permissions import IsAnyStaff, IsFloorStaff, IsKitchenOrManager, IsManager, user_roles
from .serializers import (
    CategorySerializer, DiningTableSerializer, MenuItemSerializer, OrderInput, OrderSerializer,
    PaymentAttemptSerializer, PublicCategorySerializer, SessionSerializer, StaffUserSerializer,
)
from .services import get_active_table, open_or_join_session, place_order

log = logging.getLogger("cafe")


def order_qs():
    return Order.objects.select_related("session__table", "placed_by").prefetch_related("items__menu_item")


def session_qs():
    return TableSession.objects.select_related("table").prefetch_related(
        Prefetch("orders", queryset=order_qs())
    )


def diner_session(request, allow_closed=False) -> TableSession:
    key = request.headers.get("X-Session-Key") or request.data.get("session_key")
    if not key:
        raise PermissionDenied("Missing table session. Please scan the table code again.")
    session = session_qs().filter(session_key=key).first()
    if session is None:
        raise PermissionDenied("Table session not found. Please scan the table code again.")
    if session.status == TableSession.CLOSED and not allow_closed:
        raise PermissionDenied("This table session has ended. Thank you for visiting Mama Cafe!")
    return session


# --------------------------------------------------------------------------- auth

class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        user = authenticate(username=request.data.get("username", ""), password=request.data.get("password", ""))
        if user is None or not user.is_active:
            raise ValidationError("Incorrect username or password.")
        roles = user_roles(user)
        if not roles:
            raise PermissionDenied("This account has no staff role. Ask the manager to assign one.")
        token, _ = Token.objects.get_or_create(user=user)
        user.last_login = timezone.now()
        user.save(update_fields=["last_login"])
        return Response({"token": token.key, "user": _me(user)})


def _me(user):
    return {"id": user.id, "username": user.username, "name": user.get_full_name() or user.username, "roles": user_roles(user)}


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(_me(request.user))


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        Token.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- diner (public)

@api_view(["GET"])
@permission_classes([AllowAny])
def config_view(request):
    data = {"payment_mode": payments.mode(), "cafe_name": "Mama Cafe", "currency": "NPR", "demo_tables": []}
    # Table links are only listed publicly in development/demo builds.
    if settings.DEBUG:
        data["demo_tables"] = list(
            DiningTable.objects.filter(is_active=True).values("number", "label", "token")[:6]
        )
    return Response(data)


@api_view(["GET"])
@permission_classes([AllowAny])
def public_tables_view(request):
    """Public list of active tables and their QR links (no login needed)."""
    tables = DiningTable.objects.filter(is_active=True).order_by("number")
    return Response([
        {"number": t.number, "label": t.label, "seats": t.seats, "token": t.token, "busy": t.open_session is not None}
        for t in tables
    ])


class TableMenuView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_read"

    def get(self, request, token):
        table = get_active_table(token)
        cats = Category.objects.prefetch_related(Prefetch("items", queryset=MenuItem.objects.all())).all()
        return Response({
            "table": {"id": table.id, "number": table.number, "label": table.label},
            "categories": PublicCategorySerializer(cats, many=True).data,
        })


class TableSessionView(APIView):
    """Open (or join) the active bill for a table."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_orders"

    def post(self, request, token):
        table = get_active_table(token)
        existing_key = request.data.get("session_key")
        if existing_key:
            s = TableSession.objects.filter(session_key=existing_key, table=table).exclude(status=TableSession.CLOSED).first()
            if s:
                return Response({"session_key": s.session_key, "session_id": s.id, "status": s.status})
        s = open_or_join_session(table)
        return Response({"session_key": s.session_key, "session_id": s.id, "status": s.status})


class MySessionView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_read"

    def get(self, request):
        session = diner_session(request, allow_closed=True)
        data = SessionSerializer(session).data
        data["payments"] = PaymentAttemptSerializer(session.payments.all()[:5], many=True).data
        return Response(data)


class DinerOrderView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_orders"

    def post(self, request):
        session = diner_session(request)
        payload = OrderInput(data=request.data)
        payload.is_valid(raise_exception=True)
        order, created = place_order(
            session=session,
            client_ref=payload.validated_data["client_ref"],
            lines=payload.validated_data["items"],
            note=payload.validated_data["note"],
        )
        order = order_qs().get(pk=order.pk)
        return Response(OrderSerializer(order).data, status=201 if created else 200)


class OrderDetailView(APIView):
    """GET /orders/<id>/ - diners poll with their session key; staff with their token."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_read"

    def get(self, request, pk):
        order = get_object_or_404(order_qs(), pk=pk)
        if not user_roles(request.user):
            key = request.headers.get("X-Session-Key")
            if not key or key != order.session.session_key:
                raise NotFound("Order not found.")
        return Response(OrderSerializer(order).data)


class OrderStatusView(APIView):
    """PATCH /orders/<id>/status/ - kitchen moves an order along."""

    permission_classes = [IsAnyStaff]

    def patch(self, request, pk):
        new = request.data.get("status")
        with transaction.atomic():
            order = get_object_or_404(Order.objects.select_for_update().select_related("session"), pk=pk)
            roles = set(user_roles(request.user))
            if new == Order.SERVED:
                pass  # any staff role may mark served
            elif not roles & {"kitchen", "manager"}:
                raise PermissionDenied("Only kitchen staff or managers can change preparation status.")
            if new not in Order.TRANSITIONS.get(order.status, set()):
                raise ValidationError(f"Cannot move an order from {order.status} to {new}.")
            if new == Order.CANCELLED and order.session.status != TableSession.OPEN:
                raise ValidationError("This bill is already paid or closed, so the order cannot be cancelled.")
            order.status = new
            order.status_changed_at = timezone.now()
            if new == Order.READY:
                order.ready_at = order.status_changed_at
            order.save(update_fields=["status", "status_changed_at", "ready_at", "updated_at"])
        return Response(OrderSerializer(order_qs().get(pk=pk)).data)


# --------------------------------------------------------------------------- payments

class PaymentInitiateView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_orders"

    def post(self, request):
        session = diner_session(request)
        if session.status == TableSession.PAID:
            raise ValidationError("This bill is already paid.")
        active = session.orders.exclude(status=Order.CANCELLED)
        if not active.exists():
            raise ValidationError("There is nothing to pay yet.")
        amount = session.total_paisa
        if amount < 1000:
            raise ValidationError("Khalti requires at least NPR 10. Please pay at the counter.")
        try:
            init = payments.initiate(
                amount_paisa=amount,
                order_id=f"MAMA-{session.id}-{timezone.now():%H%M%S}",
                order_name=f"Mama Cafe - Table {session.table.number}",
                return_url=f"{settings.FRONTEND_URL}/payment/return",
            )
        except payments.GatewayError as exc:
            raise ValidationError(str(exc))
        PaymentAttempt.objects.create(session=session, pidx=init.pidx, amount_paisa=amount)
        return Response({"pidx": init.pidx, "payment_url": init.payment_url, "amount": f"{amount / 100:.2f}"})


class MockCheckoutView(APIView):
    """Only in mock mode: records what the simulated wallet user chose."""

    permission_classes = [AllowAny]

    def post(self, request):
        if payments.mode() != "mock":
            raise NotFound()
        attempt = get_object_or_404(PaymentAttempt, pidx=request.data.get("pidx"))
        outcome = request.data.get("outcome")
        if outcome not in {"completed", "canceled", "pending"}:
            raise ValidationError("Unknown outcome.")
        if attempt.status == PaymentAttempt.INITIATED:
            attempt.mock_outcome = outcome
            attempt.save(update_fields=["mock_outcome"])
        return Response({"ok": True, "table": attempt.session.table.number, "amount": f"{attempt.amount_paisa / 100:.2f}"})


class PaymentVerifyView(APIView):
    """Server-to-server lookup. A bill is marked paid once, and only when the
    provider confirms a completed transaction matching both the saved
    reference and the exact NPR total."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "diner_orders"

    def post(self, request):
        pidx = request.data.get("pidx")
        if not pidx:
            raise ValidationError("Missing payment reference.")
        session = diner_session(request, allow_closed=True)
        attempt = PaymentAttempt.objects.filter(pidx=pidx, session=session).first()
        if attempt is None:
            raise NotFound("This payment reference does not belong to your table.")

        if attempt.status in (PaymentAttempt.COMPLETED,) or session.status == TableSession.PAID:
            return Response(self._result(attempt, session))

        try:
            res = payments.lookup(pidx, attempt.mock_outcome, attempt.amount_paisa)
        except payments.GatewayError as exc:
            attempt.status = PaymentAttempt.PENDING
            attempt.detail = str(exc)[:250]
            attempt.save(update_fields=["status", "detail"])
            return Response(self._result(attempt, session))

        with transaction.atomic():
            session = TableSession.objects.select_for_update().get(pk=session.pk)
            attempt.refresh_from_db()
            attempt.provider_status = res.status
            attempt.transaction_id = res.transaction_id
            attempt.verified_at = timezone.now()
            if res.status == "Completed":
                if res.total_amount == attempt.amount_paisa == session.total_paisa and session.status == TableSession.OPEN:
                    attempt.status = PaymentAttempt.COMPLETED
                    attempt.detail = "Verified with provider."
                    session.mark_paid("khalti")
                else:
                    attempt.status = PaymentAttempt.MISMATCH
                    attempt.detail = (
                        f"Provider amount {res.total_amount / 100:.2f}, attempt {attempt.amount_paisa / 100:.2f}, "
                        f"bill {session.total_paisa / 100:.2f}."
                    )
            elif res.status in ("Pending", "Initiated"):
                attempt.status = PaymentAttempt.PENDING
                attempt.detail = "Payment not completed yet."
            else:
                attempt.status = PaymentAttempt.FAILED
                attempt.detail = f"Provider status: {res.status}."
            attempt.save()
        log.info("Payment %s verified as %s", pidx, attempt.status)
        return Response(self._result(attempt, session))

    @staticmethod
    def _result(attempt, session):
        return {
            "status": attempt.status,
            "provider_status": attempt.provider_status,
            "detail": attempt.detail,
            "amount": f"{attempt.amount_paisa / 100:.2f}",
            "bill_status": session.status,
            "table_number": session.table.number,
        }


# --------------------------------------------------------------------------- kitchen & floor staff

class KitchenOrdersView(APIView):
    permission_classes = [IsAnyStaff]

    def get(self, request):
        qs = order_qs().filter(status__in=[Order.RECEIVED, Order.PREPARING, Order.READY]).exclude(
            session__status=TableSession.CLOSED
        )
        recent = order_qs().filter(status=Order.SERVED, status_changed_at__gte=timezone.now() - timedelta(minutes=30))
        return Response({
            "active": OrderSerializer(qs, many=True).data,
            "recently_served": OrderSerializer(recent.order_by("-status_changed_at")[:12], many=True).data,
            "server_time": timezone.now(),
        })


class StaffOrderView(APIView):
    """Staff-assisted ordering for guests without a phone or signal."""

    permission_classes = [IsFloorStaff]

    def post(self, request):
        table = get_object_or_404(DiningTable, pk=request.data.get("table"), is_active=True)
        payload = OrderInput(data=request.data)
        payload.is_valid(raise_exception=True)
        session = open_or_join_session(table)
        order, created = place_order(
            session=session,
            client_ref=payload.validated_data["client_ref"],
            lines=payload.validated_data["items"],
            note=payload.validated_data["note"],
            source="staff",
            user=request.user,
        )
        return Response(OrderSerializer(order_qs().get(pk=order.pk)).data, status=201 if created else 200)


class StaffMenuView(APIView):
    permission_classes = [IsAnyStaff]

    def get(self, request):
        cats = Category.objects.prefetch_related("items").all()
        return Response(PublicCategorySerializer(cats, many=True).data)


class SessionViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsFloorStaff]
    serializer_class = SessionSerializer

    def get_queryset(self):
        qs = session_qs()
        state = self.request.query_params.get("status", "active")
        if state == "active":
            qs = qs.exclude(status=TableSession.CLOSED)
        elif state in {"open", "paid", "closed"}:
            qs = qs.filter(status=state)
        return qs.order_by("table__number", "-opened_at")

    @action(detail=True, methods=["post"], url_path="mark-paid")
    def mark_paid(self, request, pk=None):
        """Staff-confirmed payment (cash, counter QR, or manager-reviewed exception)."""
        with transaction.atomic():
            s = TableSession.objects.select_for_update().get(pk=pk)
            if s.status != TableSession.OPEN:
                raise ValidationError("Only open bills can be marked paid.")
            if s.total <= 0:
                raise ValidationError("There is nothing to pay on this bill.")
            via = request.data.get("method", "cash")
            if via not in {"cash", "counter-qr", "khalti-manual"}:
                raise ValidationError("Unknown payment method.")
            if via == "khalti-manual" and "manager" not in user_roles(request.user):
                raise PermissionDenied("Only a manager can confirm a Khalti payment manually.")
            s.mark_paid(via)
            PaymentAttempt.objects.create(
                session=s, provider=via, amount_paisa=s.total_paisa, status=PaymentAttempt.COMPLETED,
                detail=f"Confirmed by {request.user.username}.", resolved=True, resolved_by=request.user,
                verified_at=timezone.now(),
            )
        return Response(SessionSerializer(session_qs().get(pk=pk)).data)

    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        s = get_object_or_404(TableSession, pk=pk)
        if s.status == TableSession.CLOSED:
            raise ValidationError("Already closed.")
        if s.status == TableSession.OPEN and s.total > 0 and not request.data.get("force"):
            raise ValidationError("This bill is unpaid. Confirm to close it anyway.")
        if s.status == TableSession.OPEN and s.total > 0 and "manager" not in user_roles(request.user):
            raise PermissionDenied("Only a manager can close an unpaid bill.")
        s.close()
        return Response(SessionSerializer(session_qs().get(pk=pk)).data)


# --------------------------------------------------------------------------- manager

class CategoryViewSet(viewsets.ModelViewSet):
    permission_classes = [IsManager]
    serializer_class = CategorySerializer
    queryset = Category.objects.all()

    def destroy(self, request, *args, **kwargs):
        if self.get_object().items.exists():
            raise ValidationError("Move or delete this category's items first.")
        return super().destroy(request, *args, **kwargs)


class MenuItemViewSet(viewsets.ModelViewSet):
    serializer_class = MenuItemSerializer
    queryset = MenuItem.objects.select_related("category").all()

    def get_permissions(self):
        # Kitchen staff may toggle availability (mark sold out); everything else is manager-only.
        if self.action in ("toggle_availability",):
            return [IsKitchenOrManager()]
        return [IsManager()]

    @action(detail=True, methods=["post"], url_path="toggle-availability")
    def toggle_availability(self, request, pk=None):
        item = self.get_object()
        item.is_available = not item.is_available
        item.save(update_fields=["is_available", "updated_at"])
        return Response(self.get_serializer(item).data)


class DiningTableViewSet(viewsets.ModelViewSet):
    serializer_class = DiningTableSerializer
    queryset = DiningTable.objects.all()

    def get_permissions(self):
        if self.action in ("list", "retrieve"):
            return [IsAnyStaff()]
        return [IsManager()]

    def destroy(self, request, *args, **kwargs):
        if self.get_object().sessions.exists():
            raise ValidationError("This table has order history. Deactivate it instead of deleting.")
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="regenerate-token")
    def regenerate_token(self, request, pk=None):
        from .models import new_table_token

        table = self.get_object()
        table.token = new_table_token()
        table.save(update_fields=["token"])
        return Response(self.get_serializer(table).data)


class PaymentExceptionViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsManager]
    serializer_class = PaymentAttemptSerializer

    def get_queryset(self):
        qs = PaymentAttempt.objects.select_related("session__table")
        if self.request.query_params.get("all"):
            return qs[:200]
        return qs.filter(status__in=PaymentAttempt.EXCEPTION_STATUSES, resolved=False)

    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        attempt = get_object_or_404(PaymentAttempt, pk=pk)
        attempt.resolved = True
        attempt.resolved_by = request.user
        note = (request.data.get("note") or "").strip()
        if note:
            attempt.detail = (attempt.detail + " | Manager: " + note)[:250]
        attempt.save(update_fields=["resolved", "resolved_by", "detail"])
        return Response(PaymentAttemptSerializer(attempt).data)


class StaffUserViewSet(viewsets.ModelViewSet):
    permission_classes = [IsManager]
    serializer_class = StaffUserSerializer
    queryset = User.objects.order_by("username")

    def destroy(self, request, *args, **kwargs):
        user = self.get_object()
        if user == request.user:
            raise ValidationError("You cannot remove your own account.")
        user.is_active = False
        user.save(update_fields=["is_active"])
        Token.objects.filter(user=user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def perform_update(self, serializer):
        user = serializer.save()
        if not user.is_active:
            Token.objects.filter(user=user).delete()


class ReportView(APIView):
    permission_classes = [IsManager]

    def get(self, request):
        now = timezone.localtime()
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        orders = Order.objects.filter(created_at__gte=start)
        lines = OrderItem.objects.filter(order__created_at__gte=start).exclude(order__status=Order.CANCELLED)
        paid = TableSession.objects.filter(paid_at__gte=start, status__in=[TableSession.PAID, TableSession.CLOSED])
        revenue = sum((s.total for s in paid), 0)
        by_method = {}
        for s in paid:
            by_method[s.paid_via or "unknown"] = float(by_method.get(s.paid_via or "unknown", 0)) + float(s.total)

        ready = orders.filter(ready_at__isnull=False)
        prep = [(o.ready_at - o.created_at).total_seconds() / 60 for o in ready]
        hours = {h: 0 for h in range(7, 23)}
        for o in orders:
            h = timezone.localtime(o.created_at).hour
            hours[h] = hours.get(h, 0) + 1

        top = (
            lines.values("name").annotate(qty=Sum("quantity"), revenue=Sum(F("unit_price") * F("quantity"), output_field=DecimalField(max_digits=12, decimal_places=2)))
            .order_by("-qty")[:6]
        )
        return Response({
            "date": start.date(),
            "orders_today": orders.count(),
            "orders_by_source": dict(orders.values_list("source").annotate(c=Count("id"))),
            "cancelled_today": orders.filter(status=Order.CANCELLED).count(),
            "revenue_today": f"{revenue:.2f}",
            "revenue_by_method": by_method,
            "avg_prep_minutes": round(sum(prep) / len(prep), 1) if prep else None,
            "active_orders": Order.objects.filter(status__in=[Order.RECEIVED, Order.PREPARING, Order.READY]).count(),
            "open_bills": TableSession.objects.filter(status=TableSession.OPEN).count(),
            "unresolved_exceptions": PaymentAttempt.objects.filter(
                status__in=PaymentAttempt.EXCEPTION_STATUSES, resolved=False
            ).count(),
            "sold_out_items": MenuItem.objects.filter(is_available=False).count(),
            "orders_by_hour": [{"hour": h, "orders": c} for h, c in sorted(hours.items())],
            "top_items": [
                {"name": t["name"], "qty": t["qty"], "revenue": f"{t['revenue']:.2f}"} for t in top
            ],
        })
