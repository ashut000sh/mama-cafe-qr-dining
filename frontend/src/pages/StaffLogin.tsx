import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { homeFor, useAuth } from "../lib/util";

export default function StaffLogin() {
  const { login, me } = useAuth();
  const nav = useNavigate();
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (me) nav(homeFor(me), { replace: true });
  }, [me, nav]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const u = await login(username.trim(), password);
      nav(homeFor(u), { replace: true });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-art">
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>Mama Cafe</strong>
            <small>Staff console</small>
          </div>
        </div>
        <h1>Every order, straight from the table to the kitchen.</h1>
        <ul>
          <li>👩‍🍳 Live kitchen display with wait timers</li>
          <li>🧾 Bills, staff-assisted orders and cash checkout</li>
          <li>📊 Menu, tables, QR cards and payment exceptions</li>
        </ul>
      </div>
      <form className="login-card" onSubmit={submit}>
        <h2>Sign in</h2>
        <p className="muted">Use the account your manager gave you.</p>
        <label className="field">
          <span>Username</span>
          <input autoFocus value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
        </label>
        {err && <div className="notice notice-err">{err}</div>}
        <button className="btn btn-primary btn-block btn-lg" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <div className="demo-creds">
          <span>Demo accounts</span>
          {[
            ["manager", "manager123"],
            ["kitchen", "kitchen123"],
            ["server", "server123"],
          ].map(([u, p]) => (
            <button type="button" key={u} className="chip" onClick={() => { setU(u); setP(p); }}>
              {u}
            </button>
          ))}
        </div>
        <Link to="/" className="muted small center">
          ← Back to guest site
        </Link>
      </form>
    </div>
  );
}
