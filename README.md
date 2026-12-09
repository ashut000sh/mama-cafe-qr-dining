# ☕ Mama Cafe — QR Code Dining System

A browser-based QR ordering system for **Mama Cafe, New Baneshwor, Kathmandu**, built for the CAP 490 Capstone Project (Presidential Graduate School).

Guests scan the card on their table, order from a live menu, watch their food go from **Received → Preparing → Ready**, and pay through **Khalti** without installing an app. Staff-assisted ordering and paper tickets remain available as a fallback.

**Stack:** Django 5 + Django REST Framework · React 18 + TypeScript (Vite) · PostgreSQL · Docker

---

## Features

| Role | What they get |
|---|---|
| **Diner** (no login) | Public QR board at `/tables` with a code for every table, tokenised table link `/t/<token>`, live menu with NPR prices, Nepali names, dietary tags and prep-time estimates, veg filter and search, cart with per-item notes, order tracker (polls every 5 s), Khalti checkout, privacy notice |
| **Kitchen** | Auto-refreshing kitchen display in three columns, wait timers that turn red when late, sound alert for new tickets, one-tap status buttons, mark dishes sold out |
| **Server** | Staff-assisted ordering for guests without a phone, live floor map of tables, bill view, mark paid by cash or counter QR, close a table for the next party |
| **Manager** | Today's dashboard (revenue, orders by hour, top dishes, average kitchen time), menu & category editor, tables with printable QR cards and token regeneration, payment-exception queue, staff accounts and roles |

### Server-side safeguards (paper, Chapter 3)

1. **Valid table token**: unknown or deactivated links are refused; diner endpoints are rate-limited.
2. **Idempotent submission**: each cart carries a unique `client_ref`; retries and double taps return the same ticket (database unique constraint + row lock).
3. **Server pricing**: browser prices are ignored; totals are recalculated from the current menu, and sold-out items are rejected.
4. **Atomic save**: an order and its lines are written in one transaction.
5. **Status polling**: diners poll `GET /api/orders/<id>/` and `GET /api/session/` with their session key; kitchen updates via `PATCH /api/orders/<id>/status/` with enforced transitions.

**Payments:** card and wallet details never touch the café server. A bill is marked paid **only** when a server-to-server Khalti lookup reports `Completed` **and** the amount equals both the saved attempt and the current bill total. Pending, cancelled or mismatched payments go to the manager's exception queue.

Order lines copy the unit price at ordering time, so later menu changes never alter an open bill. Closing a session ends the previous party's access to its order history.

---

## Quick start with Docker (recommended)

```bash
git clone https://github.com/ashut000sh/mama-cafe-qr-dining.git
cd mama-cafe-qr-dining
docker compose up --build
```

Open **http://localhost:8080**. Demo data loads automatically.

| Account | Username | Password |
|---|---|---|
| Manager | `manager` | `manager123` |
| Kitchen | `kitchen` | `kitchen123` |
| Server  | `server`  | `server123` |
| Django admin (`/admin/`) | `admin` | `admin12345` |

On the home page, click **Table 1** to act as a guest. Open `/kitchen` in another window as `kitchen` to see the order arrive.

## Run locally without Docker

**Easiest:** double-click `START-WINDOWS.bat` (Windows) or run `./start-mac-linux.sh` (Mac/Linux). It installs everything, loads demo data and opens http://localhost:5173.

Manual steps:

Needs Python 3.11+ and Node 18+. SQLite is used automatically when `POSTGRES_DB` is not set.

```bash
# Terminal 1: backend
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
python manage.py runserver

# Terminal 2: frontend
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api` to Django on port 8000.

To use PostgreSQL locally, set `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_HOST` before `migrate`.

### Testing on a phone

Run `npm run dev` (it listens on your LAN), then open `http://<your-laptop-ip>:5173` on the phone. Use **Manager → Tables & QR** to print the cards. Set `FRONTEND_URL=http://<your-laptop-ip>:5173` for the backend so Khalti returns to the right address.

---

## Payments: mock mode vs. Khalti sandbox

- **Mock mode** (default, no key needed): checkout opens a simulated Khalti page where you can pay, leave the payment pending, or cancel. The backend still runs the full verification logic, including amount matching.
- **Khalti sandbox**: create a merchant account at <https://test-admin.khalti.com>, copy the **test secret key**, then set:

  ```
  KHALTI_SECRET_KEY=<your test secret key>
  KHALTI_BASE_URL=https://dev.khalti.com/api/v2/
  FRONTEND_URL=<the address guests open>
  ```

  Payments then go through Khalti's real hosted checkout (`/epayment/initiate/`) and are confirmed with `/epayment/lookup/`. For production, change the base URL to `https://khalti.com/api/v2/` with a live key after merchant onboarding.

---

## Tests

```bash
cd backend
python manage.py test cafe
```

These cover the pilot acceptance gates: refusal of invalid table links, routing and server-side pricing, duplicate prevention, sold-out rejection, payment verification (amount mismatch and cancellation keep the bill open), order privacy between sessions, and RBAC. GitHub Actions runs them against PostgreSQL, type-checks and builds the frontend on every push.

---

## API overview

| Method & path | Who | Purpose |
|---|---|---|
| `GET /api/t/<token>/menu/` | public | Table info + menu |
| `POST /api/t/<token>/session/` | public | Open or join the table's bill |
| `GET /api/session/` | diner (`X-Session-Key`) | Bill, orders, payments |
| `POST /api/orders/` | diner | Place an order (idempotent) |
| `GET /api/orders/<id>/` | diner / staff | Order status |
| `PATCH /api/orders/<id>/status/` | kitchen, manager (served: any staff) | Move the order through its statuses |
| `POST /api/payments/initiate/` · `/verify/` | diner | Khalti hosted checkout and server-side check |
| `GET /api/kitchen/orders/` | staff | Kitchen display |
| `POST /api/staff/orders/` | server, manager | Staff-assisted order |
| `GET /api/staff/sessions/` · `POST …/<id>/mark-paid/` · `…/close/` | server, manager | Bills |
| `/api/manager/menu-items/`, `/categories/`, `/staff/`, `/payment-exceptions/`, `/report/` | manager | Administration |
| `/api/tables/` | staff read, manager write | Tables & QR tokens |

## Project structure

```
backend/
  config/            Django settings & URLs
  cafe/
    models.py        Tables, menu, sessions (bills), orders, payment attempts
    services.py      Order placement with the five server-side checks
    payments.py      Khalti gateway module (live + mock)
    views.py         REST API with role-based permissions
    tests.py         Acceptance-gate tests
    management/commands/seed_demo.py
frontend/
  src/pages/         Landing, DinerApp, PaymentReturn, MockKhalti,
                     StaffLogin, Kitchen, StaffOrder, Manager
  src/lib/           API client, auth, polling, toasts
docker-compose.yml   PostgreSQL + Django (gunicorn) + nginx-served React build
```

## Operations notes

- **Backups:** nightly `pg_dump` of the `pgdata` volume, kept apart from the server (paper, Chapter 5: 24-hour recovery point, 2-hour recovery time).
- **Outage fallback:** the kitchen display shows a red "connection lost" banner; switch to paper tickets and reconcile afterwards.
- **Releases:** run the tests in staging, deploy off-peak, then smoke-test the menu, ordering, permissions and payment.

This paper and system are not legal advice. Confirm Privacy Act 2075 and PCI DSS duties with counsel before taking live payments.
