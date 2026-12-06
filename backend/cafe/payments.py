"""Payment gateway module.

All gateway logic sits behind two functions, ``initiate`` and ``lookup``, so a
second provider (e.g. eSewa) can be added without touching the order flow.

Modes:
  * live  - Khalti KPG-2 web checkout (sandbox or production, by KHALTI_BASE_URL)
  * mock  - an offline simulation of the hosted checkout for demos and tests
"""
import logging
import secrets
from dataclasses import dataclass

from urllib.parse import quote

import requests
from django.conf import settings

log = logging.getLogger("cafe.payments")


class GatewayError(Exception):
    pass


@dataclass
class InitResult:
    pidx: str
    payment_url: str


@dataclass
class LookupResult:
    status: str  # Khalti status string: Completed, Pending, Initiated, User canceled, Expired, Refunded ...
    total_amount: int  # paisa
    transaction_id: str = ""


def mode() -> str:
    return settings.KHALTI_MODE


def _headers():
    return {"Authorization": f"Key {settings.KHALTI_SECRET_KEY}", "Content-Type": "application/json"}


def initiate(*, amount_paisa: int, order_id: str, order_name: str, return_url: str) -> InitResult:
    if mode() == "mock":
        pidx = "MOCK" + secrets.token_hex(10).upper()
        url = f"{settings.FRONTEND_URL}/mock-khalti?pidx={pidx}&amount={amount_paisa}&return_url={quote(return_url, safe='')}"
        return InitResult(pidx=pidx, payment_url=url)

    payload = {
        "return_url": return_url,
        "website_url": settings.FRONTEND_URL,
        "amount": amount_paisa,
        "purchase_order_id": order_id,
        "purchase_order_name": order_name,
    }
    try:
        resp = requests.post(
            settings.KHALTI_BASE_URL.rstrip("/") + "/epayment/initiate/",
            json=payload,
            headers=_headers(),
            timeout=15,
        )
    except requests.RequestException as exc:
        log.warning("Khalti initiate network error: %s", exc)
        raise GatewayError("Could not reach Khalti. Please try again or pay at the counter.") from exc
    if resp.status_code != 200:
        log.warning("Khalti initiate failed %s: %s", resp.status_code, resp.text[:300])
        raise GatewayError("Khalti rejected the payment request.")
    data = resp.json()
    return InitResult(pidx=data["pidx"], payment_url=data["payment_url"])


def lookup(pidx: str, mock_outcome: str = "", expected_amount: int = 0) -> LookupResult:
    """Server-to-server lookup of a payment's real status."""
    if mode() == "mock":
        status = {
            "completed": "Completed",
            "canceled": "User canceled",
            "pending": "Pending",
        }.get(mock_outcome, "Initiated")
        amount = expected_amount if status == "Completed" else 0
        return LookupResult(status=status, total_amount=amount, transaction_id=("MOCKTXN" + pidx[-8:]) if amount else "")

    try:
        resp = requests.post(
            settings.KHALTI_BASE_URL.rstrip("/") + "/epayment/lookup/",
            json={"pidx": pidx},
            headers=_headers(),
            timeout=15,
        )
    except requests.RequestException as exc:
        raise GatewayError("Could not reach Khalti to verify the payment.") from exc
    if resp.status_code not in (200, 400, 404):
        raise GatewayError(f"Unexpected Khalti response ({resp.status_code}).")
    data = resp.json()
    return LookupResult(
        status=data.get("status", "Unknown"),
        total_amount=int(data.get("total_amount") or 0),
        transaction_id=data.get("transaction_id") or "",
    )
