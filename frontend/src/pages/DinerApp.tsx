import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { api, ApiError, Category, MenuItem, newRef, Order, Session } from "../lib/api";
import { npr, STATUS_LABEL, timeLabel, usePolling, useToast } from "../lib/util";

type Cart = Record<number, { qty: number; note: string }>;
const STEPS: Order["status"][] = ["received", "preparing", "ready", "served"];
const DIET_LABEL: Record<string, string> = { veg: "Veg", vegan: "Vegan", spicy: "Spicy", "gluten-free": "Gluten-free" };

const read = <T,>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

export default function DinerApp() {
  const { token = "" } = useParams();
  const toast = useToast();
  const keyName = `mama.session.${token}`;
  const cartName = `mama.cart.${token}`;

  const [table, setTable] = useState<{ number: number; label: string } | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState<string | null>(() => localStorage.getItem(keyName));
  const [session, setSession] = useState<Session | null>(null);
  const [ended, setEnded] = useState(false);
  const [cart, setCart] = useState<Cart>(() => read(cartName, {}));
  const [view, setView] = useState<"menu" | "orders">("menu");
  const [cartOpen, setCartOpen] = useState(false);
  const [orderNote, setOrderNote] = useState("");
  const [placing, setPlacing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [query, setQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [activeCat, setActiveCat] = useState<number | null>(null);
  const [detail, setDetail] = useState<MenuItem | null>(null);
  const [privacy, setPrivacy] = useState(() => !localStorage.getItem("mama.privacyOk"));
  const pendingRef = useRef<string | null>(localStorage.getItem(`mama.pending.${token}`));
  const sectionRefs = useRef<Record<number, HTMLElement | null>>({});

  useEffect(() => localStorage.setItem(cartName, JSON.stringify(cart)), [cart, cartName]);

  const items = useMemo(() => {
    const m = new Map<number, MenuItem>();
    cats.forEach((c) => c.items?.forEach((i) => m.set(i.id, i)));
    return m;
  }, [cats]);

  const loadMenu = useCallback(async () => {
    const r = await api<{ table: { number: number; label: string }; categories: Category[] }>(`/t/${token}/menu/`);
    setTable(r.table);
    setCats(r.categories);
  }, [token]);

  const openSession = useCallback(async () => {
    const r = await api<{ session_key: string }>(`/t/${token}/session/`, {
      body: { session_key: localStorage.getItem(keyName) || undefined },
    });
    localStorage.setItem(keyName, r.session_key);
    localStorage.setItem("mama.active", JSON.stringify({ token, key: r.session_key }));
    setSessionKey(r.session_key);
    setEnded(false);
    return r.session_key;
  }, [token, keyName]);

  const started = useRef(false);
  useEffect(() => {
    // Guard against React StrictMode's double effect so only one session request is made.
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        await loadMenu();
        await openSession();
      } catch (e) {
        setFatal((e as Error).message);
      }
    })();
  }, [loadMenu, openSession]);

  // Poll the bill and order statuses every 5 seconds (paper, Ch. 3).
  usePolling(
    async () => {
      if (!sessionKey) return;
      try {
        const s = await api<Session>("/session/", { sessionKey });
        setSession(s);
        if (s.status === "closed") setEnded(true);
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) setEnded(true);
      }
    },
    5000,
    [sessionKey],
  );
  // Refresh availability every 30 s so sold-out items update.
  usePolling(() => loadMenu().catch(() => {}), 30000, [loadMenu]);

  const cartLines = Object.entries(cart)
    .map(([id, v]) => ({ item: items.get(Number(id)), ...v }))
    .filter((l): l is { item: MenuItem; qty: number; note: string } => !!l.item && l.qty > 0);
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = cartLines.reduce((s, l) => s + Number(l.item.price) * l.qty, 0);

  const setQty = (id: number, qty: number) =>
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[id];
      else next[id] = { qty: Math.min(qty, 20), note: c[id]?.note || "" };
      return next;
    });

  const placeOrder = async () => {
    if (!sessionKey || cartLines.length === 0) return;
    const unavailable = cartLines.filter((l) => !l.item.is_available);
    if (unavailable.length) {
      toast(`Remove sold-out items: ${unavailable.map((l) => l.item.name).join(", ")}`, "err");
      return;
    }
    // Reuse the same reference on retry so a dropped connection never creates a duplicate ticket.
    if (!pendingRef.current) {
      pendingRef.current = newRef();
      localStorage.setItem(`mama.pending.${token}`, pendingRef.current);
    }
    setPlacing(true);
    try {
      await api<Order>("/orders/", {
        sessionKey,
        body: {
          client_ref: pendingRef.current,
          note: orderNote,
          items: cartLines.map((l) => ({ menu_item: l.item.id, quantity: l.qty, note: l.note })),
        },
      });
      pendingRef.current = null;
      localStorage.removeItem(`mama.pending.${token}`);
      setCart({});
      setOrderNote("");
      setCartOpen(false);
      setView("orders");
      toast("Order sent to the kitchen!", "ok");
      const s = await api<Session>("/session/", { sessionKey });
      setSession(s);
    } catch (e) {
      const err = e as ApiError;
      if (err.status !== 0) {
        // A real rejection (sold out, bill paid): a fresh reference is needed next time.
        pendingRef.current = null;
        localStorage.removeItem(`mama.pending.${token}`);
      }
      toast(err.message, "err");
      if (err.status === 400) loadMenu().catch(() => {});
    } finally {
      setPlacing(false);
    }
  };

  const pay = async () => {
    if (!sessionKey) return;
    setPaying(true);
    try {
      const r = await api<{ payment_url: string }>("/payments/initiate/", { sessionKey, body: {} });
      localStorage.setItem("mama.active", JSON.stringify({ token, key: sessionKey }));
      window.location.href = r.payment_url;
    } catch (e) {
      toast((e as Error).message, "err");
      setPaying(false);
    }
  };

  const restart = async () => {
    localStorage.removeItem(keyName);
    setSession(null);
    try {
      await openSession();
      setView("menu");
    } catch (e) {
      toast((e as Error).message, "err");
    }
  };

  const filteredCats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cats
      .map((c) => ({
        ...c,
        items: (c.items || []).filter(
          (i) =>
            (!q || i.name.toLowerCase().includes(q) || i.name_np.includes(q) || i.description.toLowerCase().includes(q)) &&
            (!vegOnly || i.dietary_tags.includes("veg") || i.dietary_tags.includes("vegan")),
        ),
      }))
      .filter((c) => c.items.length > 0);
  }, [cats, query, vegOnly]);

  const featured = useMemo(
    () => cats.flatMap((c) => c.items || []).filter((i) => i.is_featured && i.is_available).slice(0, 6),
    [cats],
  );

  // Highlight the category in view.
  useEffect(() => {
    if (view !== "menu") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActiveCat(Number((vis[0].target as HTMLElement).dataset.cat));
      },
      { rootMargin: "-130px 0px -60% 0px" },
    );
    Object.values(sectionRefs.current).forEach((el) => el && obs.observe(el));
    return () => obs.disconnect();
  }, [filteredCats, view]);

  const jumpTo = (id: number) => {
    const el = sectionRefs.current[id];
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: "smooth" });
  };

  if (fatal)
    return (
      <div className="diner center-screen">
        <div className="empty">
          <div className="empty-icon">🔍</div>
          <h2>Table code not recognised</h2>
          <p>{fatal}</p>
          <p className="muted">A server will be happy to take your order.</p>
        </div>
      </div>
    );

  if (!table)
    return (
      <div className="diner center-screen">
        <div className="spinner" />
        <p className="muted">Loading the menu…</p>
      </div>
    );

  const activeOrders = (session?.orders || []).filter((o) => o.status !== "cancelled");
  const liveCount = activeOrders.filter((o) => o.status !== "served").length;

  return (
    <div className="diner">
      <header className="diner-head">
        <div className="diner-brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>Mama Cafe</strong>
            <small>
              Table {table.number}
              {table.label ? ` · ${table.label}` : ""}
            </small>
          </div>
        </div>
        {session && Number(session.total) > 0 && (
          <button className="bill-pill" onClick={() => setView("orders")}>
            Bill {npr(session.total)}
          </button>
        )}
      </header>

      {privacy && (
        <div className="privacy">
          <span>🔒 We only keep your table, order and payment reference. No names or phone numbers.</span>
          <button
            onClick={() => {
              localStorage.setItem("mama.privacyOk", "1");
              setPrivacy(false);
            }}
          >
            OK
          </button>
        </div>
      )}

      {ended ? (
        <div className="empty diner-pad">
          <div className="empty-icon">🙏</div>
          <h2>Thank you for visiting!</h2>
          <p>This table's bill has been closed. If you're still here and hungry, start a new order.</p>
          <button className="btn btn-primary" onClick={restart}>
            Start a new order
          </button>
        </div>
      ) : view === "menu" ? (
        <>
          <div className="menu-tools">
            <div className="search">
              <span>🔎</span>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search momo, chiya, thukpa…" />
              {query && (
                <button className="icon-btn" onClick={() => setQuery("")} aria-label="Clear">
                  ✕
                </button>
              )}
            </div>
            <button className={`toggle ${vegOnly ? "on" : ""}`} onClick={() => setVegOnly((v) => !v)}>
              <span className="veg-dot" /> Veg
            </button>
          </div>
          <nav className="cat-tabs">
            {filteredCats.map((c) => (
              <button key={c.id} className={activeCat === c.id ? "active" : ""} onClick={() => jumpTo(c.id)}>
                {c.icon} {c.name}
              </button>
            ))}
          </nav>

          {session?.status === "paid" && (
            <div className="notice notice-ok diner-pad-x">
              ✓ Your bill is paid. To order more, please ask a server to start a new bill.
            </div>
          )}

          {!query && !vegOnly && featured.length > 0 && (
            <section className="featured">
              <h2 className="section-title">Mama's favourites</h2>
              <div className="featured-row">
                {featured.map((i) => (
                  <button key={i.id} className="feat-card" onClick={() => setDetail(i)}>
                    <div className="feat-emoji">{i.emoji}</div>
                    <strong>{i.name}</strong>
                    <span>{npr(i.price)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {filteredCats.length === 0 && (
            <div className="empty">
              <div className="empty-icon">🍽️</div>
              <p>Nothing matches “{query}”.</p>
            </div>
          )}

          {filteredCats.map((c) => (
            <section
              key={c.id}
              className="menu-section"
              data-cat={c.id}
              ref={(el) => {
                sectionRefs.current[c.id] = el;
              }}
            >
              <h2 className="section-title">
                {c.icon} {c.name}
              </h2>
              <div className="menu-grid">
                {c.items.map((i) => {
                  const qty = cart[i.id]?.qty || 0;
                  return (
                    <article key={i.id} className={`dish ${i.is_available ? "" : "soldout"}`}>
                      <button className="dish-main" onClick={() => setDetail(i)}>
                        <div className="dish-emoji">{i.emoji || "🍽️"}</div>
                        <div className="dish-info">
                          <h3>{i.name}</h3>
                          {i.name_np && <div className="np">{i.name_np}</div>}
                          <p>{i.description}</p>
                          <div className="tags">
                            {i.dietary_tags.map((t) => (
                              <span key={t} className={`tag tag-${t}`}>
                                {DIET_LABEL[t] || t}
                              </span>
                            ))}
                            <span className="tag tag-time">⏱ ~{i.prep_minutes} min</span>
                          </div>
                        </div>
                      </button>
                      <div className="dish-foot">
                        <strong className="price">{npr(i.price)}</strong>
                        {!i.is_available ? (
                          <span className="soldout-label">Sold out</span>
                        ) : session?.status !== "open" ? null : qty === 0 ? (
                          <button className="btn btn-add" onClick={() => setQty(i.id, 1)}>
                            + Add
                          </button>
                        ) : (
                          <Stepper qty={qty} onChange={(q) => setQty(i.id, q)} />
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
          <p className="muted small diner-pad">Preparation times are estimates. Prices include VAT, in Nepalese rupees.</p>
        </>
      ) : (
        <OrdersView session={session} onPay={pay} paying={paying} onMenu={() => setView("menu")} />
      )}

      {/* Bottom bar */}
      {!ended && (
        <div className="bottom-bar">
          {view === "menu" && cartCount > 0 ? (
            <button className="cart-bar" onClick={() => setCartOpen(true)}>
              <span className="cart-count">{cartCount}</span>
              <span>View cart</span>
              <strong>{npr(cartTotal)}</strong>
            </button>
          ) : (
            <div className="tabbar">
              <button className={view === "menu" ? "active" : ""} onClick={() => setView("menu")}>
                🍽️ Menu
              </button>
              <button className={view === "orders" ? "active" : ""} onClick={() => setView("orders")}>
                🧾 My orders {liveCount > 0 && <span className="badge">{liveCount}</span>}
              </button>
            </div>
          )}
        </div>
      )}

      {cartOpen && (
        <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setCartOpen(false)}>
          <div className="sheet">
            <div className="sheet-handle" />
            <div className="sheet-head">
              <h3>Your order · Table {table.number}</h3>
              <button className="icon-btn" onClick={() => setCartOpen(false)}>
                ✕
              </button>
            </div>
            <div className="sheet-body">
              {cartLines.map((l) => (
                <div className="cart-line" key={l.item.id}>
                  <div className="cart-emoji">{l.item.emoji}</div>
                  <div className="cart-info">
                    <strong>{l.item.name}</strong>
                    <span className="muted small">{npr(l.item.price)} each</span>
                    <input
                      className="line-note"
                      placeholder="Note (e.g. less spicy chutney)"
                      maxLength={160}
                      value={l.note}
                      onChange={(e) => setCart((c) => ({ ...c, [l.item.id]: { ...c[l.item.id], note: e.target.value } }))}
                    />
                  </div>
                  <div className="cart-right">
                    <Stepper qty={l.qty} onChange={(q) => setQty(l.item.id, q)} />
                    <strong>{npr(Number(l.item.price) * l.qty)}</strong>
                  </div>
                </div>
              ))}
              <label className="field">
                <span>Note for the kitchen</span>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                  placeholder="Allergies, serve drinks first…"
                />
              </label>
            </div>
            <div className="sheet-foot">
              <div className="total-row">
                <span>Total</span>
                <strong>{npr(cartTotal)}</strong>
              </div>
              <button className="btn btn-primary btn-block btn-lg" disabled={placing} onClick={placeOrder}>
                {placing ? "Sending to kitchen…" : "Place order"}
              </button>
              <p className="muted small center">Final prices are confirmed by the café when the order is placed.</p>
            </div>
          </div>
        </div>
      )}

      {detail && (
        <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="sheet">
            <div className="sheet-handle" />
            <div className="detail-hero">{detail.emoji || "🍽️"}</div>
            <div className="sheet-body">
              <h2 className="detail-title">{detail.name}</h2>
              {detail.name_np && <div className="np">{detail.name_np}</div>}
              <p>{detail.description}</p>
              <div className="tags">
                {detail.dietary_tags.map((t) => (
                  <span key={t} className={`tag tag-${t}`}>
                    {DIET_LABEL[t] || t}
                  </span>
                ))}
                <span className="tag tag-time">⏱ about {detail.prep_minutes} min</span>
              </div>
            </div>
            <div className="sheet-foot">
              {detail.is_available && session?.status === "open" ? (
                <button
                  className="btn btn-primary btn-block btn-lg"
                  onClick={() => {
                    setQty(detail.id, (cart[detail.id]?.qty || 0) + 1);
                    toast(`${detail.name} added`, "ok");
                    setDetail(null);
                  }}
                >
                  Add to order · {npr(detail.price)}
                </button>
              ) : (
                <button className="btn btn-block btn-lg" disabled>
                  {detail.is_available ? "Bill already paid" : "Sold out today"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stepper({ qty, onChange }: { qty: number; onChange: (q: number) => void }) {
  return (
    <div className="stepper">
      <button onClick={() => onChange(qty - 1)} aria-label="Decrease">
        −
      </button>
      <span>{qty}</span>
      <button onClick={() => onChange(qty + 1)} aria-label="Increase" disabled={qty >= 20}>
        +
      </button>
    </div>
  );
}

function OrdersView({
  session,
  onPay,
  paying,
  onMenu,
}: {
  session: Session | null;
  onPay: () => void;
  paying: boolean;
  onMenu: () => void;
}) {
  if (!session) return <div className="center-screen"><div className="spinner" /></div>;
  const orders = [...session.orders].reverse();
  if (orders.length === 0)
    return (
      <div className="empty diner-pad">
        <div className="empty-icon">🧾</div>
        <h2>No orders yet</h2>
        <p>Your orders and their progress will appear here.</p>
        <button className="btn btn-primary" onClick={onMenu}>
          Browse the menu
        </button>
      </div>
    );
  const allServedOrReady = orders.every((o) => ["ready", "served", "cancelled"].includes(o.status));
  return (
    <div className="orders-view">
      {orders.map((o) => {
        const idx = STEPS.indexOf(o.status);
        return (
          <div key={o.id} className={`order-card status-${o.status}`}>
            <div className="order-head">
              <div>
                <strong>Order #{o.id}</strong>
                <span className="muted small"> · {timeLabel(o.created_at)}</span>
              </div>
              <span className={`status-pill s-${o.status}`}>{STATUS_LABEL[o.status]}</span>
            </div>
            {o.status !== "cancelled" ? (
              <div className="progress">
                {STEPS.map((s, i) => (
                  <div key={s} className={`p-step ${i <= idx ? "done" : ""} ${i === idx ? "current" : ""}`}>
                    <div className="p-dot">{i < idx ? "✓" : i + 1}</div>
                    <span>{STATUS_LABEL[s]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small">This order was cancelled by the café. You have not been charged for it.</p>
            )}
            {(o.status === "received" || o.status === "preparing") && (
              <p className="eta">⏱ Estimated about {o.estimated_minutes} min from when the kitchen starts.</p>
            )}
            {o.status === "ready" && <p className="eta ready">🔔 Ready! Your server is bringing it over.</p>}
            <ul className="order-lines">
              {o.items.map((l) => (
                <li key={l.id}>
                  <span>
                    {l.quantity}× {l.name}
                    {l.note && <em> — {l.note}</em>}
                  </span>
                  <span>{npr(l.line_total)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      <div className="bill-card">
        <div className="bill-row">
          <span>Bill total</span>
          <strong>{npr(session.total)}</strong>
        </div>
        {session.status === "paid" ? (
          <div className="notice notice-ok">✓ Paid{session.paid_via ? ` via ${session.paid_via.replace("-", " ")}` : ""}. Thank you!</div>
        ) : (
          <>
            {!allServedOrReady && (
              <p className="muted small">You can pay now or after your food arrives.</p>
            )}
            <button className="btn btn-khalti btn-block btn-lg" disabled={paying || Number(session.total) <= 0} onClick={onPay}>
              {paying ? "Opening Khalti…" : `Pay ${npr(session.total)} with Khalti`}
            </button>
            <p className="muted small center">Prefer cash or another wallet? Pay at the counter. Just tell us your table number.</p>
          </>
        )}
        {session.payments && session.payments.some((p) => p.status === "pending" || p.status === "mismatch") && session.status === "open" && (
          <div className="notice notice-warn">
            A previous payment could not be confirmed yet. If money left your wallet, a manager will check it. Please don't pay twice.
          </div>
        )}
      </div>
    </div>
  );
}
