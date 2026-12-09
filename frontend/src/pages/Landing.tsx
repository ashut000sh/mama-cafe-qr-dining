import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

type Config = { payment_mode: string; demo_tables: { number: number; label: string; token: string }[] };

const STEPS = [
  { icon: "📱", title: "Scan", text: "Point your phone camera at the card on your table. No app to install." },
  { icon: "🥟", title: "Order", text: "Browse a live menu with prices, dietary notes and prep times." },
  { icon: "👩‍🍳", title: "Track", text: "Watch your order move from Received to Preparing to Ready." },
  { icon: "💜", title: "Pay", text: "Settle the bill with Khalti from your seat, or pay at the counter." },
];

export default function Landing() {
  const [cfg, setCfg] = useState<Config | null>(null);
  useEffect(() => {
    api<Config>("/config/").then(setCfg).catch(() => setCfg(null));
  }, []);

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>Mama Cafe</strong>
            <small>New Baneshwor · since 2011</small>
          </div>
        </div>
        <Link className="btn btn-ghost-light" to="/staff/login">
          Staff sign in
        </Link>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">QR table dining</span>
          <h1>
            Scan, order, track <br />
            <em>and pay from your table.</em>
          </h1>
          <p>
            Fresh momo, Thakali sets and masala chiya, ordered straight to the kitchen. Servers are always
            happy to take your order the classic way too.
          </p>
          <div className="hero-actions">
            <Link className="btn btn-add btn-lg" to="/tables">
              📱 Table QR codes: scan to order
            </Link>
            <span className="muted-light">No sign-in or account needed</span>
          </div>
          {cfg && cfg.demo_tables.length > 0 && (
            <div className="demo-tables">
              <span>Try it as a guest:</span>
              {cfg.demo_tables.map((t) => (
                <Link key={t.token} to={`/t/${t.token}`} className="chip chip-light">
                  Table {t.number}
                </Link>
              ))}
            </div>
          )}
        </div>
        <div className="hero-card" aria-hidden>
          <div className="phone">
            <div className="phone-notch" />
            <div className="phone-head">Table 4 · Mama Cafe</div>
            {[
              ["🥟", "Veg Steam Momo", "Rs 180"],
              ["🍛", "Veg Thakali Set", "Rs 380"],
              ["☕", "Masala Chiya", "Rs 60"],
            ].map(([e, n, p]) => (
              <div className="phone-row" key={n}>
                <span className="phone-emoji">{e}</span>
                <span>{n}</span>
                <b>{p}</b>
              </div>
            ))}
            <div className="phone-status">
              <span className="dot dot-live" /> Preparing · about 12 min
            </div>
            <div className="phone-pay">Pay Rs 620 with Khalti</div>
          </div>
        </div>
      </section>

      <section className="steps">
        {STEPS.map((s, i) => (
          <div className="step-card" key={s.title}>
            <div className="step-num">{i + 1}</div>
            <div className="step-icon">{s.icon}</div>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
          </div>
        ))}
      </section>

      <footer className="landing-foot">
        <span>We only store your table, order and payment reference. No names or phone numbers.</span>
        {cfg?.payment_mode === "mock" && <span className="chip">Demo payment mode</span>}
      </footer>
    </div>
  );
}
