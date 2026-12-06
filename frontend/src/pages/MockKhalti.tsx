import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { npr } from "../lib/util";

/** Offline stand-in for Khalti's hosted checkout (used only when no Khalti key is configured). */
export default function MockKhalti() {
  const [p] = useSearchParams();
  const pidx = p.get("pidx") || "";
  const amount = Number(p.get("amount") || 0) / 100;
  const returnUrl = p.get("return_url") || "/payment/return";
  const [busy, setBusy] = useState(false);
  const [mpin, setMpin] = useState("");

  const finish = async (outcome: "completed" | "canceled" | "pending") => {
    setBusy(true);
    try {
      await api("/payments/mock-checkout/", { body: { pidx, outcome } });
    } catch {
      /* the verify step will report the real state */
    }
    const status = outcome === "completed" ? "Completed" : outcome === "pending" ? "Pending" : "User canceled";
    const url = new URL(returnUrl, window.location.origin);
    url.searchParams.set("pidx", pidx);
    url.searchParams.set("status", status);
    window.location.href = url.pathname + url.search;
  };

  return (
    <div className="khalti-page">
      <div className="khalti-card">
        <div className="khalti-top">
          <div className="khalti-logo">khalti</div>
          <span className="chip chip-light">Demo checkout</span>
        </div>
        <div className="khalti-merchant">
          <span>Paying to</span>
          <strong>Mama Cafe, New Baneshwor</strong>
        </div>
        <div className="khalti-amount">{npr(amount)}</div>
        <label className="field">
          <span>Khalti ID (mobile)</span>
          <input defaultValue="9800000001" inputMode="numeric" />
        </label>
        <label className="field">
          <span>MPIN</span>
          <input type="password" inputMode="numeric" maxLength={4} placeholder="••••" value={mpin} onChange={(e) => setMpin(e.target.value.replace(/\D/g, ""))} />
        </label>
        <button className="btn btn-khalti btn-block btn-lg" disabled={busy || mpin.length < 4} onClick={() => finish("completed")}>
          {busy ? "Processing…" : "Pay now"}
        </button>
        <div className="khalti-alt">
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => finish("pending")}>
            Simulate pending
          </button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => finish("canceled")}>
            Cancel payment
          </button>
        </div>
        <p className="muted small center">
          Simulated wallet for demos. Any 4 digits work. Set <code>KHALTI_SECRET_KEY</code> to use the real Khalti sandbox.
        </p>
      </div>
    </div>
  );
}
