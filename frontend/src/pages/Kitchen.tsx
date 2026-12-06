import { useRef, useState } from "react";
import { api, Category, Order, OrderStatus } from "../lib/api";
import { minutesSince, timeLabel, useAuth, useNow, usePolling, useToast } from "../lib/util";
import Modal from "../components/Modal";

const COLS: { key: OrderStatus; title: string; next?: OrderStatus; action?: string }[] = [
  { key: "received", title: "New", next: "preparing", action: "Start cooking" },
  { key: "preparing", title: "Preparing", next: "ready", action: "Mark ready" },
  { key: "ready", title: "Ready to serve", next: "served", action: "Served" },
];

export default function Kitchen() {
  const toast = useToast();
  const { has } = useAuth();
  const now = useNow(10000);
  const [orders, setOrders] = useState<Order[]>([]);
  const [served, setServed] = useState<Order[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [sound, setSound] = useState(true);
  const [stockOpen, setStockOpen] = useState(false);
  const seen = useRef<Set<number> | null>(null);

  const beep = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      o.start();
      o.stop(ctx.currentTime + 0.5);
    } catch {
      /* audio not available */
    }
  };

  const load = async () => {
    try {
      const r = await api<{ active: Order[]; recently_served: Order[] }>("/kitchen/orders/", { staff: true });
      const ids = new Set(r.active.map((o) => o.id));
      if (seen.current) {
        const fresh = r.active.filter((o) => o.status === "received" && !seen.current!.has(o.id));
        if (fresh.length) {
          if (sound) beep();
          toast(`New order${fresh.length > 1 ? "s" : ""}: table ${fresh.map((o) => o.table_number).join(", ")}`, "info");
        }
      }
      seen.current = ids;
      setOrders(r.active);
      setServed(r.recently_served);
      setOnline(true);
    } catch {
      setOnline(false);
    }
  };
  usePolling(load, 4000, [sound]);

  const move = async (o: Order, status: OrderStatus) => {
    setBusy(o.id);
    try {
      const updated = await api<Order>(`/orders/${o.id}/status/`, { method: "PATCH", staff: true, body: { status } });
      setOrders((list) =>
        status === "served" || status === "cancelled" ? list.filter((x) => x.id !== o.id) : list.map((x) => (x.id === o.id ? updated : x)),
      );
      if (status === "served") setServed((s) => [updated, ...s].slice(0, 12));
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="kds">
      <div className="page-head">
        <div>
          <h1>Kitchen display</h1>
          <p className="muted">
            <span className={`dot ${online ? "dot-live" : "dot-off"}`} /> {online ? "Live · refreshes every 4 s" : "Connection lost. Use paper tickets until it returns."}
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => setSound((s) => !s)}>
            {sound ? "🔔 Sound on" : "🔕 Sound off"}
          </button>
          <button className="btn btn-ghost" onClick={() => setStockOpen(true)}>
            🥡 Sold-out items
          </button>
        </div>
      </div>

      <div className="kds-cols">
        {COLS.map((col) => {
          const list = orders.filter((o) => o.status === col.key);
          return (
            <section key={col.key} className={`kds-col col-${col.key}`}>
              <header>
                <h2>{col.title}</h2>
                <span className="count">{list.length}</span>
              </header>
              {list.length === 0 && <div className="kds-empty">Nothing here</div>}
              {list.map((o) => {
                const waited = minutesSince(o.created_at, now);
                const late = col.key !== "ready" && waited > o.estimated_minutes + 5;
                return (
                  <article key={o.id} className={`ticket ${late ? "late" : ""}`}>
                    <div className="ticket-head">
                      <div className="table-no">T{o.table_number}</div>
                      <div className="ticket-meta">
                        <strong>#{o.id}</strong>
                        <span>
                          {timeLabel(o.created_at)} · {o.source === "staff" ? `by ${o.placed_by_name}` : "QR"}
                        </span>
                      </div>
                      <div className={`timer ${late ? "timer-late" : ""}`}>{waited}m</div>
                    </div>
                    <ul className="ticket-lines">
                      {o.items.map((l) => (
                        <li key={l.id}>
                          <b>{l.quantity}×</b> {l.name}
                          {l.note && <div className="line-note-k">↳ {l.note}</div>}
                        </li>
                      ))}
                    </ul>
                    {o.note && <div className="ticket-note">📝 {o.note}</div>}
                    <div className="ticket-actions">
                      {col.next && (
                        <button className="btn btn-primary btn-block" disabled={busy === o.id} onClick={() => move(o, col.next!)}>
                          {col.action}
                        </button>
                      )}
                      {col.key !== "ready" && has("kitchen", "manager") && (
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={busy === o.id}
                          onClick={() => window.confirm(`Cancel order #${o.id} for table ${o.table_number}?`) && move(o, "cancelled")}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>

      {served.length > 0 && (
        <div className="served-strip">
          <span className="muted small">Served in the last 30 min:</span>
          {served.map((o) => (
            <span className="chip" key={o.id}>
              T{o.table_number} · #{o.id}
            </span>
          ))}
        </div>
      )}

      {stockOpen && <StockModal onClose={() => setStockOpen(false)} />}
    </div>
  );
}

function StockModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [cats, setCats] = useState<Category[]>([]);
  usePolling(async () => setCats(await api<Category[]>("/staff/menu/", { staff: true })), 60000);
  const toggle = async (id: number) => {
    try {
      const it = await api<{ is_available: boolean; name: string }>(`/manager/menu-items/${id}/toggle-availability/`, { method: "POST", staff: true });
      setCats((cs) => cs.map((c) => ({ ...c, items: c.items?.map((i) => (i.id === id ? { ...i, is_available: it.is_available } : i)) })));
      toast(`${it.name} is now ${it.is_available ? "available" : "sold out"}`, "ok");
    } catch (e) {
      toast((e as Error).message, "err");
    }
  };
  return (
    <Modal title="Mark items sold out" onClose={onClose} wide>
      <div className="stock-grid">
        {cats.map((c) => (
          <div key={c.id}>
            <h4>
              {c.icon} {c.name}
            </h4>
            {c.items?.map((i) => (
              <label key={i.id} className="switch-row">
                <span className={i.is_available ? "" : "strike"}>{i.name}</span>
                <input type="checkbox" className="switch" checked={i.is_available} onChange={() => toggle(i.id)} />
              </label>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  );
}
