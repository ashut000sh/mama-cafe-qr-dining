import { useState } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../lib/api";
import { usePolling } from "../lib/util";

type PublicTable = { number: number; label: string; seats: number; token: string; busy: boolean };

/** Public page: a QR code for every table. No sign-in or account needed. */
export default function TableQRCodes() {
  const [tables, setTables] = useState<PublicTable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  usePolling(async () => {
    try {
      setTables(await api<PublicTable[]>("/public/tables/"));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, 20000);

  const base = window.location.origin;

  return (
    <div className="qr-public">
      <header className="landing-nav">
        <Link to="/" className="brand" style={{ textDecoration: "none" }}>
          <span className="brand-mark">M</span>
          <div>
            <strong>Mama Cafe</strong>
            <small>Table QR codes</small>
          </div>
        </Link>
        <button className="btn btn-ghost-light" onClick={() => window.print()}>
          🖨️ Print
        </button>
      </header>

      <section className="qr-public-intro">
        <h1>Find your table and scan</h1>
        <p>Point your phone camera at your table's code, or tap it. You can order and pay without signing in or creating an account.</p>
      </section>

      {error && <div className="notice notice-err qr-public-msg">{error}</div>}
      {!tables && !error && (
        <div className="center-pad">
          <div className="spinner" />
        </div>
      )}
      {tables && tables.length === 0 && <p className="qr-public-msg">No tables are open for ordering right now.</p>}

      <div className="qr-public-grid print-sheet">
        {tables?.map((t) => {
          const url = `${base}/t/${t.token}`;
          return (
            <Link key={t.token} to={`/t/${t.token}`} className="qr-public-card print-card">
              <div className="pc-brand">Mama Cafe</div>
              <div className="pc-table">Table {t.number}</div>
              <div className="qr-white">
                <QRCodeSVG value={url} size={168} level="M" marginSize={1} />
              </div>
              <div className="qr-public-meta">
                {t.label || "Dining"} · {t.seats} seats
                <span className={`status-pill ${t.busy ? "s-preparing" : "s-ready"}`}>{t.busy ? "In use" : "Free"}</span>
              </div>
              <div className="pc-steps">Scan · Order · Track · Pay</div>
              <span className="btn btn-primary btn-sm">Tap to order at this table</span>
            </Link>
          );
        })}
      </div>

      <footer className="landing-foot">
        <span>No smartphone? A server will happily take your order.</span>
        <span>We only store your table, order and payment reference.</span>
      </footer>
    </div>
  );
}
