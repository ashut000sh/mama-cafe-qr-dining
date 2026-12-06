import { FormEvent, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, Category, MenuItem, Payment, StaffUser, Table } from "../lib/api";
import { npr, timeLabel, useAuth, usePolling, useToast } from "../lib/util";
import Modal from "../components/Modal";

export default function Manager() {
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Manager</h1>
          <p className="muted">Today's trading, menu, tables and payment checks.</p>
        </div>
      </div>
      <nav className="subnav">
        <NavLink end to="/manager">📊 Overview</NavLink>
        <NavLink to="/manager/menu">🍽️ Menu</NavLink>
        <NavLink to="/manager/tables">🪑 Tables & QR</NavLink>
        <NavLink to="/manager/payments">💳 Payment exceptions</NavLink>
        <NavLink to="/manager/staff">👥 Staff</NavLink>
      </nav>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="menu" element={<MenuAdmin />} />
        <Route path="tables" element={<TablesAdmin />} />
        <Route path="payments" element={<Exceptions />} />
        <Route path="staff" element={<StaffAdmin />} />
      </Routes>
    </div>
  );
}

// ------------------------------------------------------------------ Overview
type Report = {
  orders_today: number;
  orders_by_source: Record<string, number>;
  cancelled_today: number;
  revenue_today: string;
  revenue_by_method: Record<string, number>;
  avg_prep_minutes: number | null;
  active_orders: number;
  open_bills: number;
  unresolved_exceptions: number;
  sold_out_items: number;
  orders_by_hour: { hour: number; orders: number }[];
  top_items: { name: string; qty: number; revenue: string }[];
};

function Overview() {
  const [r, setR] = useState<Report | null>(null);
  usePolling(async () => setR(await api<Report>("/manager/report/", { staff: true })), 15000);
  if (!r) return <div className="center-pad"><div className="spinner" /></div>;
  const max = Math.max(1, ...r.orders_by_hour.map((h) => h.orders));
  const qr = r.orders_by_source.diner || 0;
  const share = r.orders_today ? Math.round((qr / r.orders_today) * 100) : 0;
  return (
    <div className="overview">
      <div className="stats">
        <Stat label="Revenue today" value={npr(r.revenue_today)} hint="Paid bills" accent />
        <Stat label="Orders today" value={String(r.orders_today)} hint={`${share}% via QR · ${r.cancelled_today} cancelled`} />
        <Stat label="Avg. order → ready" value={r.avg_prep_minutes != null ? `${r.avg_prep_minutes} min` : "—"} hint="Kitchen time" />
        <Stat label="Live now" value={`${r.active_orders} orders`} hint={`${r.open_bills} open bills`} />
        <Stat label="Payment exceptions" value={String(r.unresolved_exceptions)} hint="Need review" warn={r.unresolved_exceptions > 0} />
        <Stat label="Sold-out items" value={String(r.sold_out_items)} hint="Hidden from ordering" />
      </div>
      <div className="two-col">
        <section className="panel">
          <h2>Orders by hour</h2>
          <div className="bars">
            {r.orders_by_hour.map((h) => (
              <div key={h.hour} className="bar-col" title={`${h.orders} orders`}>
                <div className="bar" style={{ height: `${(h.orders / max) * 100}%` }}>
                  {h.orders > 0 && <span>{h.orders}</span>}
                </div>
                <small>{h.hour}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2>Top dishes today</h2>
          {r.top_items.length === 0 ? (
            <p className="muted">No orders yet today.</p>
          ) : (
            <ol className="top-list">
              {r.top_items.map((t, i) => (
                <li key={t.name}>
                  <span className="rank">{i + 1}</span>
                  <span className="grow">{t.name}</span>
                  <span className="muted">{t.qty} sold</span>
                  <strong>{npr(t.revenue)}</strong>
                </li>
              ))}
            </ol>
          )}
          <h2 className="mt">Revenue by method</h2>
          {Object.keys(r.revenue_by_method).length === 0 ? (
            <p className="muted">No paid bills yet.</p>
          ) : (
            Object.entries(r.revenue_by_method).map(([m, v]) => (
              <div className="bill-line" key={m}>
                <span className="cap">{m.replace("-", " ")}</span>
                <strong>{npr(v)}</strong>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, accent, warn }: { label: string; value: string; hint?: string; accent?: boolean; warn?: boolean }) {
  return (
    <div className={`stat ${accent ? "stat-accent" : ""} ${warn ? "stat-warn" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

// ------------------------------------------------------------------ Menu
const EMPTY_ITEM: Partial<MenuItem> = { name: "", name_np: "", description: "", price: "", prep_minutes: 10, dietary: "", emoji: "🍽️", is_available: true, is_featured: false, sort_order: 0 };

function MenuAdmin() {
  const toast = useToast();
  const [items, setItems] = useState<MenuItem[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [edit, setEdit] = useState<Partial<MenuItem> | null>(null);
  const [catEdit, setCatEdit] = useState<Partial<Category> | null>(null);
  const [filter, setFilter] = useState<number | "all">("all");
  const [q, setQ] = useState("");

  const load = async () => {
    const [i, c] = await Promise.all([
      api<MenuItem[]>("/manager/menu-items/", { staff: true }),
      api<Category[]>("/manager/categories/", { staff: true }),
    ]);
    setItems(i);
    setCats(c);
  };
  usePolling(load, 60000);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    try {
      const body = { ...edit, category: edit.category || cats[0]?.id };
      if (edit.id) await api(`/manager/menu-items/${edit.id}/`, { method: "PATCH", staff: true, body });
      else await api("/manager/menu-items/", { staff: true, body });
      toast("Menu saved. Guests see it immediately.", "ok");
      setEdit(null);
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };
  const remove = async (i: MenuItem) => {
    if (!window.confirm(`Delete “${i.name}”? Past bills keep their copy of the item.`)) return;
    try {
      await api(`/manager/menu-items/${i.id}/`, { method: "DELETE", staff: true });
      toast("Item deleted", "ok");
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };
  const toggle = async (i: MenuItem) => {
    try {
      const u = await api<MenuItem>(`/manager/menu-items/${i.id}/toggle-availability/`, { method: "POST", staff: true });
      setItems((list) => list.map((x) => (x.id === u.id ? u : x)));
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };
  const saveCat = async (e: FormEvent) => {
    e.preventDefault();
    if (!catEdit) return;
    try {
      if (catEdit.id) await api(`/manager/categories/${catEdit.id}/`, { method: "PATCH", staff: true, body: catEdit });
      else await api("/manager/categories/", { staff: true, body: catEdit });
      setCatEdit(null);
      toast("Category saved", "ok");
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };
  const delCat = async (c: Category) => {
    if (!window.confirm(`Delete category “${c.name}”?`)) return;
    try {
      await api(`/manager/categories/${c.id}/`, { method: "DELETE", staff: true });
      setCatEdit(null);
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };

  const shown = items.filter((i) => (filter === "all" || i.category === filter) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const set = (k: keyof MenuItem, v: unknown) => setEdit((e) => ({ ...e, [k]: v }));

  return (
    <div>
      <div className="toolbar">
        <input className="input-sm" placeholder="Search items…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips-row">
          <button className={`chip ${filter === "all" ? "chip-on" : ""}`} onClick={() => setFilter("all")}>All ({items.length})</button>
          {cats.map((c) => (
            <button key={c.id} className={`chip ${filter === c.id ? "chip-on" : ""}`} onClick={() => setFilter(c.id)} onDoubleClick={() => setCatEdit(c)} title="Double-click to edit">
              {c.icon} {c.name} ({c.item_count})
            </button>
          ))}
          <button className="chip" onClick={() => setCatEdit({ name: "", icon: "🍽️", sort_order: cats.length })}>+ Category</button>
        </div>
        <button className="btn btn-primary" onClick={() => setEdit({ ...EMPTY_ITEM, category: filter === "all" ? cats[0]?.id : filter })}>+ New item</button>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th>Price</th>
              <th>Prep</th>
              <th>Tags</th>
              <th>Available</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} className={i.is_available ? "" : "row-off"}>
                <td>
                  <div className="cell-item">
                    <span className="cell-emoji">{i.emoji}</span>
                    <div>
                      <strong>{i.name}</strong> {i.is_featured && <span className="tag tag-feat">★ Featured</span>}
                      <div className="muted small">{i.name_np}</div>
                    </div>
                  </div>
                </td>
                <td>{i.category_name}</td>
                <td><strong>{npr(i.price)}</strong></td>
                <td>{i.prep_minutes} min</td>
                <td>{i.dietary_tags.map((t) => <span key={t} className={`tag tag-${t}`}>{t}</span>)}</td>
                <td><input type="checkbox" className="switch" checked={i.is_available} onChange={() => toggle(i)} aria-label="Available" /></td>
                <td className="right">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit(i)}>Edit</button>
                  <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(i)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : "New menu item"} onClose={() => setEdit(null)}>
          <form className="form-grid" onSubmit={save}>
            <label className="field span2"><span>Name</span><input required value={edit.name || ""} onChange={(e) => set("name", e.target.value)} /></label>
            <label className="field"><span>Nepali name</span><input value={edit.name_np || ""} onChange={(e) => set("name_np", e.target.value)} /></label>
            <label className="field"><span>Emoji</span><input value={edit.emoji || ""} maxLength={8} onChange={(e) => set("emoji", e.target.value)} /></label>
            <label className="field span2"><span>Description</span><textarea rows={2} value={edit.description || ""} onChange={(e) => set("description", e.target.value)} /></label>
            <label className="field"><span>Category</span>
              <select value={edit.category ?? ""} onChange={(e) => set("category", Number(e.target.value))}>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Price (NPR)</span><input required type="number" min="1" step="0.01" value={edit.price || ""} onChange={(e) => set("price", e.target.value)} /></label>
            <label className="field"><span>Prep time (min)</span><input type="number" min="0" max="120" value={edit.prep_minutes ?? 10} onChange={(e) => set("prep_minutes", Number(e.target.value))} /></label>
            <label className="field"><span>Sort order</span><input type="number" min="0" value={edit.sort_order ?? 0} onChange={(e) => set("sort_order", Number(e.target.value))} /></label>
            <div className="field span2">
              <span>Dietary tags</span>
              <div className="chips-row">
                {["veg", "vegan", "spicy", "gluten-free"].map((t) => {
                  const tags = (edit.dietary || "").split(",").map((x) => x.trim()).filter(Boolean);
                  const on = tags.includes(t);
                  return (
                    <button type="button" key={t} className={`chip ${on ? "chip-on" : ""}`} onClick={() => set("dietary", (on ? tags.filter((x) => x !== t) : [...tags, t]).join(","))}>
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="check"><input type="checkbox" checked={!!edit.is_available} onChange={(e) => set("is_available", e.target.checked)} /> Available to order</label>
            <label className="check"><input type="checkbox" checked={!!edit.is_featured} onChange={(e) => set("is_featured", e.target.checked)} /> Show in “Mama's favourites”</label>
            <div className="span2 form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
              <button className="btn btn-primary">Save item</button>
            </div>
          </form>
        </Modal>
      )}

      {catEdit && (
        <Modal title={catEdit.id ? "Edit category" : "New category"} onClose={() => setCatEdit(null)}>
          <form className="form-grid" onSubmit={saveCat}>
            <label className="field span2"><span>Name</span><input required value={catEdit.name || ""} onChange={(e) => setCatEdit({ ...catEdit, name: e.target.value })} /></label>
            <label className="field"><span>Icon</span><input value={catEdit.icon || ""} onChange={(e) => setCatEdit({ ...catEdit, icon: e.target.value })} /></label>
            <label className="field"><span>Order</span><input type="number" value={catEdit.sort_order ?? 0} onChange={(e) => setCatEdit({ ...catEdit, sort_order: Number(e.target.value) })} /></label>
            <div className="span2 form-actions">
              {catEdit.id && <button type="button" className="btn btn-ghost btn-danger" onClick={() => delCat(catEdit as Category)}>Delete</button>}
              <button className="btn btn-primary">Save</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Tables & QR
function TablesAdmin() {
  const toast = useToast();
  const [tables, setTables] = useState<Table[]>([]);
  const [edit, setEdit] = useState<Partial<Table> | null>(null);
  const [printing, setPrinting] = useState(false);
  const load = async () => setTables(await api<Table[]>("/tables/", { staff: true }));
  usePolling(load, 20000);
  const origin = window.location.origin;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    try {
      const body = { number: edit.number, label: edit.label, seats: edit.seats, is_active: edit.is_active };
      if (edit.id) await api(`/tables/${edit.id}/`, { method: "PATCH", staff: true, body });
      else await api("/tables/", { staff: true, body });
      setEdit(null);
      toast("Table saved", "ok");
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };
  const regen = async (t: Table) => {
    if (!window.confirm(`Generate a new QR code for table ${t.number}? The old printed card will stop working.`)) return;
    await api(`/tables/${t.id}/regenerate-token/`, { method: "POST", staff: true });
    toast("New QR code generated. Reprint the card.", "ok");
    load();
  };

  return (
    <div>
      <div className="toolbar">
        <p className="muted grow">Each card links to an unguessable table address. Inspect cards each shift for swaps or damage.</p>
        <button className="btn btn-ghost" onClick={() => setPrinting(true)}>🖨️ Print all cards</button>
        <button className="btn btn-primary" onClick={() => setEdit({ number: (tables.length ? tables[tables.length - 1].number : 0) + 1, label: "", seats: 4, is_active: true })}>+ Add table</button>
      </div>
      <div className="qr-grid">
        {tables.map((t) => (
          <div key={t.id} className={`qr-card ${t.is_active ? "" : "inactive"}`}>
            <div className="qr-head">
              <strong>Table {t.number}</strong>
              <span className={`status-pill ${t.open_session ? (t.open_session.status === "paid" ? "s-ready" : "s-preparing") : "s-served"}`}>
                {t.open_session ? (t.open_session.status === "paid" ? "Paid" : npr(t.open_session.total)) : t.is_active ? "Free" : "Inactive"}
              </span>
            </div>
            <div className="qr-box"><QRCodeSVG value={`${origin}/t/${t.token}`} size={132} level="M" /></div>
            <div className="muted small">{t.label} · {t.seats} seats</div>
            <div className="qr-actions">
              <a className="btn btn-ghost btn-sm" href={`/t/${t.token}`} target="_blank" rel="noreferrer">Open</a>
              <button className="btn btn-ghost btn-sm" onClick={() => setEdit(t)}>Edit</button>
              <button className="btn btn-ghost btn-sm" onClick={() => regen(t)}>New code</button>
            </div>
          </div>
        ))}
      </div>

      {edit && (
        <Modal title={edit.id ? `Table ${edit.number}` : "New table"} onClose={() => setEdit(null)}>
          <form className="form-grid" onSubmit={save}>
            <label className="field"><span>Number</span><input type="number" min="1" required value={edit.number ?? ""} onChange={(e) => setEdit({ ...edit, number: Number(e.target.value) })} /></label>
            <label className="field"><span>Seats</span><input type="number" min="1" value={edit.seats ?? 4} onChange={(e) => setEdit({ ...edit, seats: Number(e.target.value) })} /></label>
            <label className="field span2"><span>Area / label</span><input value={edit.label || ""} placeholder="Window, Terrace…" onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></label>
            <label className="check span2"><input type="checkbox" checked={!!edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Active (accepts QR orders)</label>
            <div className="span2 form-actions"><button className="btn btn-primary">Save table</button></div>
          </form>
        </Modal>
      )}

      {printing && (
        <Modal title="Printable table cards" onClose={() => setPrinting(false)} wide footer={<button className="btn btn-primary" onClick={() => window.print()}>Print</button>}>
          <div className="print-sheet">
            {tables.filter((t) => t.is_active).map((t) => (
              <div className="print-card" key={t.id}>
                <div className="pc-brand">Mama Cafe</div>
                <div className="pc-table">Table {t.number}</div>
                <QRCodeSVG value={`${origin}/t/${t.token}`} size={150} level="M" />
                <div className="pc-steps">Scan · Order · Track · Pay</div>
                <div className="pc-help">No smartphone? A server will happily take your order.</div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Payment exceptions
function Exceptions() {
  const toast = useToast();
  const [list, setList] = useState<Payment[]>([]);
  const [all, setAll] = useState(false);
  const load = async () => setList(await api<Payment[]>(`/manager/payment-exceptions/${all ? "?all=1" : ""}`, { staff: true }));
  usePolling(load, 15000, [all]);

  const resolve = async (p: Payment) => {
    const note = window.prompt("Resolution note (e.g. checked Khalti merchant app, refunded, paid cash):", "");
    if (note === null) return;
    try {
      await api(`/manager/payment-exceptions/${p.id}/resolve/`, { staff: true, body: { note } });
      toast("Marked resolved", "ok");
      load();
    } catch (e) {
      toast((e as Error).message, "err");
    }
  };
  const confirmPaid = async (p: Payment) => {
    if (!window.confirm(`Confirm table ${p.table_number}'s bill of ${npr(p.session_total)} as paid via Khalti after checking the merchant dashboard?`)) return;
    try {
      await api(`/staff/sessions/${p.session}/mark-paid/`, { staff: true, body: { method: "khalti-manual" } });
      await api(`/manager/payment-exceptions/${p.id}/resolve/`, { staff: true, body: { note: "Confirmed paid manually" } });
      toast("Bill marked paid", "ok");
      load();
    } catch (e) {
      toast((e as Error).message, "err");
    }
  };

  return (
    <div>
      <div className="toolbar">
        <p className="muted grow">Pending, cancelled or mismatched payments land here. A bill is only closed automatically when Khalti confirms the exact amount.</p>
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show full payment log</label>
      </div>
      {list.length === 0 ? (
        <div className="empty"><div className="empty-icon">✅</div><p>No payment exceptions. Everything reconciles.</p></div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr><th>Time</th><th>Table</th><th>Provider</th><th>Attempt</th><th>Bill now</th><th>Status</th><th>Detail</th><th /></tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>{timeLabel(p.created_at)}</td>
                  <td>T{p.table_number}</td>
                  <td className="cap">{p.provider}<div className="muted small mono">{p.pidx}</div></td>
                  <td>{npr(p.amount)}</td>
                  <td>{npr(p.session_total)} <span className="muted small">({p.session_status})</span></td>
                  <td><span className={`status-pill p-${p.status}`}>{p.status}</span>{p.resolved && <span className="tag">resolved</span>}</td>
                  <td className="small">{p.detail || p.provider_status}</td>
                  <td className="right nowrap">
                    {!p.resolved && p.session_status === "open" && p.provider === "khalti" && (
                      <button className="btn btn-ghost btn-sm" onClick={() => confirmPaid(p)}>Confirm paid</button>
                    )}
                    {!p.resolved && <button className="btn btn-primary btn-sm" onClick={() => resolve(p)}>Resolve</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Staff
function StaffAdmin() {
  const toast = useToast();
  const { me } = useAuth();
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [edit, setEdit] = useState<(Partial<StaffUser> & { role?: string; password?: string }) | null>(null);
  const load = async () => setUsers(await api<StaffUser[]>("/manager/staff/", { staff: true }));
  usePolling(load, 60000);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    const body: Record<string, unknown> = { username: edit.username, first_name: edit.first_name, last_name: edit.last_name, is_active: edit.is_active, role: edit.role };
    if (edit.password) body.password = edit.password;
    try {
      if (edit.id) await api(`/manager/staff/${edit.id}/`, { method: "PATCH", staff: true, body });
      else await api("/manager/staff/", { staff: true, body });
      toast("Staff account saved", "ok");
      setEdit(null);
      load();
    } catch (err) {
      toast((err as Error).message, "err");
    }
  };

  return (
    <div>
      <div className="toolbar">
        <p className="muted grow">Roles control what each person can open: managers see everything, kitchen sees the display, servers take orders and settle bills.</p>
        <button className="btn btn-primary" onClick={() => setEdit({ username: "", first_name: "", last_name: "", is_active: true, role: "server", password: "" })}>+ Add staff</button>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.is_active ? "" : "row-off"}>
                <td><div className="cell-item"><span className="avatar sm">{(u.first_name || u.username)[0]?.toUpperCase()}</span><strong>{`${u.first_name} ${u.last_name}`.trim() || u.username}</strong></div></td>
                <td className="mono">{u.username}</td>
                <td>{u.roles.length ? u.roles.map((r) => <span key={r} className={`tag role-${r}`}>{r}</span>) : <span className="muted">none</span>}</td>
                <td>{u.is_active ? "Active" : "Disabled"}</td>
                <td>{u.last_login ? new Date(u.last_login).toLocaleString() : "Never"}</td>
                <td className="right">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ ...u, role: u.roles[0] || "server", password: "" })}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <Modal title={edit.id ? `Edit ${edit.username}` : "New staff account"} onClose={() => setEdit(null)}>
          <form className="form-grid" onSubmit={save}>
            <label className="field"><span>First name</span><input value={edit.first_name || ""} onChange={(e) => setEdit({ ...edit, first_name: e.target.value })} /></label>
            <label className="field"><span>Last name</span><input value={edit.last_name || ""} onChange={(e) => setEdit({ ...edit, last_name: e.target.value })} /></label>
            <label className="field"><span>Username</span><input required value={edit.username || ""} onChange={(e) => setEdit({ ...edit, username: e.target.value })} /></label>
            <label className="field"><span>Role</span>
              <select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>
                <option value="server">Server</option><option value="kitchen">Kitchen</option><option value="manager">Manager</option>
              </select>
            </label>
            <label className="field span2"><span>{edit.id ? "New password (leave blank to keep)" : "Password"}</span><input type="password" minLength={6} required={!edit.id} value={edit.password || ""} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></label>
            <label className="check span2"><input type="checkbox" disabled={edit.id === me?.id} checked={!!edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Account active</label>
            <div className="span2 form-actions"><button className="btn btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
