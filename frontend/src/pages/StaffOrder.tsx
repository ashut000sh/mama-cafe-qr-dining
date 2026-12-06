import { useMemo, useState } from "react";
import { api, Category, newRef, Order, Session, Table } from "../lib/api";
import { npr, STATUS_LABEL, timeLabel, useAuth, usePolling, useToast } from "../lib/util";

type Line = { qty: number; note: string };

export default function StaffOrder() {
  const toast = useToast();
  const { has } = useAuth();
  const [tables, setTables] = useState<Table[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [cart, setCart] = useState<Record<number, Line>>({});
  const [note, setNote] = useState("");
  const [ref, setRef] = useState(newRef());
  const [busy, setBusy] = useState(false);
  const [catFilter, setCatFilter] = useState<number | "all">("all");
  const [q, setQ] = useState("");

  const refresh = async () => {
    const [t, s] = await Promise.all([
      api<Table[]>("/tables/", { staff: true }),
      api<Session[]>("/staff/sessions/?status=active", { staff: true }),
    ]);
    setTables(t.filter((x) => x.is_active));
    setSessions(s);
  };
  usePolling(refresh, 6000);
  usePolling(async () => setCats(await api<Category[]>("/staff/menu/", { staff: true })), 30000);

  const items = useMemo(() => new Map(cats.flatMap((c) => c.items || []).map((i) => [i.id, i] as const)), [cats]);
  const table = tables.find((t) => t.id === selected) || null;
  const session = sessions.find((s) => s.table.id === selected) || null;
  const lines = Object.entries(cart)
    .map(([id, l]) => ({ item: items.get(Number(id))!, ...l }))
    .filter((l) => l.item && l.qty > 0);
  const cartTotal = lines.reduce((s, l) => s + Number(l.item.price) * l.qty, 0);

  const add = (id: number, d: number) =>
    setCart((c) => {
      const qty = Math.max(0, Math.min(20, (c[id]?.qty || 0) + d));
      const next = { ...c };
      if (qty === 0) delete next[id];
      else next[id] = { qty, note: c[id]?.note || "" };
      return next;
    });

  const submit = async () => {
    if (!table || lines.length === 0) return;
    setBusy(true);
    try {
      await api<Order>("/staff/orders/", {
        staff: true,
        body: {
          table: table.id,
          client_ref: ref,
          note,
          items: lines.map((l) => ({ menu_item: l.item.id, quantity: l.qty, note: l.note })),
        },
      });
      toast(`Order sent for table ${table.number}`, "ok");
      setCart({});
      setNote("");
      setRef(newRef());
      await refresh();
    } catch (e) {
      const err = e as { status?: number; message: string };
      if (err.status !== 0) setRef(newRef());
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  };

  const sessionAction = async (path: string, body: object, okMsg: string) => {
    if (!session) return;
    setBusy(true);
    try {
      await api(`/staff/sessions/${session.id}/${path}/`, { staff: true, body });
      toast(okMsg, "ok");
      await refresh();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
    }
  };

  const shownCats = cats
    .filter((c) => catFilter === "all" || c.id === catFilter)
    .map((c) => ({ ...c, items: (c.items || []).filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase())) }))
    .filter((c) => c.items.length);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Floor & bills</h1>
          <p className="muted">Take orders for guests without a phone, settle bills and close tables.</p>
        </div>
      </div>

      <div className="table-grid">
        {tables.map((t) => {
          const s = sessions.find((x) => x.table.id === t.id);
          const st = s ? s.status : "free";
          return (
            <button key={t.id} className={`table-tile tt-${st} ${selected === t.id ? "selected" : ""}`} onClick={() => { setSelected(t.id); setCart({}); }}>
              <span className="tt-num">{t.number}</span>
              <span className="tt-label">{t.label || `${t.seats} seats`}</span>
              <span className="tt-state">{st === "free" ? "Free" : st === "open" ? npr(s!.total) : "Paid"}</span>
            </button>
          );
        })}
      </div>

      {!table ? (
        <div className="empty">
          <div className="empty-icon">🪑</div>
          <p>Select a table to take an order or settle its bill.</p>
        </div>
      ) : (
        <div className="floor-split">
          <section className="panel">
            <div className="panel-head">
              <h2>Add items · Table {table.number}</h2>
              <input className="input-sm" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="chips-row">
              <button className={`chip ${catFilter === "all" ? "chip-on" : ""}`} onClick={() => setCatFilter("all")}>All</button>
              {cats.map((c) => (
                <button key={c.id} className={`chip ${catFilter === c.id ? "chip-on" : ""}`} onClick={() => setCatFilter(c.id)}>
                  {c.icon} {c.name}
                </button>
              ))}
            </div>
            {session?.status === "paid" ? (
              <div className="notice notice-warn">This bill is paid. Close the table to start a new bill before adding items.</div>
            ) : (
              <div className="pick-grid">
                {shownCats.flatMap((c) => c.items).map((i) => (
                  <button key={i.id} className={`pick ${i.is_available ? "" : "soldout"}`} disabled={!i.is_available} onClick={() => add(i.id, 1)}>
                    <span className="pick-emoji">{i.emoji}</span>
                    <span className="pick-name">{i.name}</span>
                    <span className="pick-price">{i.is_available ? npr(i.price) : "Sold out"}</span>
                    {cart[i.id] && <span className="pick-qty">{cart[i.id].qty}</span>}
                  </button>
                ))}
              </div>
            )}
          </section>

          <aside className="panel">
            <h2>New order</h2>
            {lines.length === 0 ? (
              <p className="muted">Tap menu items to add them.</p>
            ) : (
              <>
                {lines.map((l) => (
                  <div key={l.item.id} className="mini-line">
                    <div>
                      <strong>{l.item.name}</strong>
                      <input
                        className="line-note"
                        placeholder="Note"
                        value={l.note}
                        onChange={(e) => setCart((c) => ({ ...c, [l.item.id]: { ...c[l.item.id], note: e.target.value } }))}
                      />
                    </div>
                    <div className="stepper">
                      <button onClick={() => add(l.item.id, -1)}>−</button>
                      <span>{l.qty}</span>
                      <button onClick={() => add(l.item.id, 1)}>+</button>
                    </div>
                  </div>
                ))}
                <label className="field">
                  <span>Kitchen note</span>
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={240} />
                </label>
                <button className="btn btn-primary btn-block" disabled={busy} onClick={submit}>
                  Send to kitchen · {npr(cartTotal)}
                </button>
              </>
            )}

            <hr />
            <h2>Current bill</h2>
            {!session ? (
              <p className="muted">No open bill on this table.</p>
            ) : (
              <>
                {session.orders.map((o) => (
                  <div key={o.id} className={`bill-order ${o.status === "cancelled" ? "cancelled" : ""}`}>
                    <div className="bill-order-head">
                      <span>#{o.id} · {timeLabel(o.created_at)} · {o.source === "staff" ? "staff" : "QR"}</span>
                      <span className={`status-pill s-${o.status}`}>{STATUS_LABEL[o.status]}</span>
                    </div>
                    {o.items.map((l) => (
                      <div key={l.id} className="bill-line">
                        <span>{l.quantity}× {l.name}</span>
                        <span>{npr(l.line_total)}</span>
                      </div>
                    ))}
                  </div>
                ))}
                <div className="total-row big">
                  <span>Total</span>
                  <strong>{npr(session.total)}</strong>
                </div>
                {session.status === "open" ? (
                  <div className="btn-col">
                    <button className="btn btn-primary" disabled={busy || Number(session.total) <= 0} onClick={() => sessionAction("mark-paid", { method: "cash" }, "Marked paid in cash")}>
                      💵 Paid in cash
                    </button>
                    <button className="btn btn-ghost" disabled={busy || Number(session.total) <= 0} onClick={() => sessionAction("mark-paid", { method: "counter-qr" }, "Marked paid by counter QR")}>
                      📲 Paid by counter QR
                    </button>
                    {has("manager") && (
                      <button
                        className="btn btn-ghost btn-danger"
                        disabled={busy}
                        onClick={() => window.confirm("Close this table WITHOUT payment?") && sessionAction("close", { force: true }, "Table closed")}
                      >
                        Close unpaid
                      </button>
                    )}
                    {Number(session.total) === 0 && (
                      <button className="btn btn-ghost" disabled={busy} onClick={() => sessionAction("close", {}, "Table closed")}>
                        Close empty table
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="notice notice-ok">✓ Paid via {session.paid_via.replace("-", " ")}</div>
                    <button className="btn btn-primary btn-block" disabled={busy} onClick={() => sessionAction("close", {}, `Table ${table.number} is free again`)}>
                      Close table & clear for next guests
                    </button>
                  </>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
