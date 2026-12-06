"""Order placement with the five server-side checks from the design."""
from django.db import IntegrityError, transaction
from rest_framework.exceptions import NotFound, ValidationError

from .models import DiningTable, MenuItem, Order, OrderItem, TableSession


def get_active_table(token: str) -> DiningTable:
    # Check 1: token must map to an active table.
    try:
        return DiningTable.objects.get(token=token, is_active=True)
    except DiningTable.DoesNotExist:
        raise NotFound("This table code is not valid. Please ask a staff member for help.")


def open_or_join_session(table: DiningTable) -> TableSession:
    with transaction.atomic():
        DiningTable.objects.select_for_update().get(pk=table.pk)
        session = table.sessions.filter(status__in=[TableSession.OPEN, TableSession.PAID]).first()
        if session is None:
            session = TableSession.objects.create(table=table)
        return session


def place_order(*, session: TableSession, client_ref: str, lines: list, note: str = "", source="diner", user=None):
    """Create an order idempotently. Returns (order, created)."""
    with transaction.atomic():
        session = TableSession.objects.select_for_update().get(pk=session.pk)

        # Check 2: idempotent submission - a retry or double tap returns the existing ticket.
        existing = Order.objects.filter(session=session, client_ref=client_ref).first()
        if existing:
            return existing, False

        if session.status != TableSession.OPEN:
            raise ValidationError(
                "This bill is already paid. Please ask staff to start a new bill for more items."
                if session.status == TableSession.PAID
                else "This table session has ended."
            )
        if not session.table.is_active:
            raise ValidationError("This table is not taking orders right now.")

        # Check 3: ignore browser prices; recalculate from current menu and check availability.
        ids = {line["menu_item"] for line in lines}
        menu = {m.id: m for m in MenuItem.objects.filter(id__in=ids)}
        unavailable = []
        for line in lines:
            item = menu.get(line["menu_item"])
            if item is None:
                raise ValidationError("An item in your cart no longer exists. Please refresh the menu.")
            if not item.is_available:
                unavailable.append(item.name)
        if unavailable:
            raise ValidationError(f"Sorry, sold out: {', '.join(sorted(set(unavailable)))}. Please remove and try again.")

        # Check 4: order and lines saved in one atomic transaction.
        try:
            with transaction.atomic():
                order = Order.objects.create(
                    session=session, client_ref=client_ref, note=note, source=source, placed_by=user
                )
                OrderItem.objects.bulk_create(
                    [
                        OrderItem(
                            order=order,
                            menu_item=menu[line["menu_item"]],
                            name=menu[line["menu_item"]].name,
                            unit_price=menu[line["menu_item"]].price,
                            quantity=line["quantity"],
                            note=line.get("note", ""),
                        )
                        for line in lines
                    ]
                )
        except IntegrityError:
            return Order.objects.get(session=session, client_ref=client_ref), False
        return order, True
