import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { npr } from "../lib/util";

type Result = { status: string; detail: string; amount: string; bill_status: string; table_number: number };

export default function PaymentReturn() {
  const [params] = useSearchParams();
  const pidx = params.get("pidx");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const active = (() => {
    try {
      return JSON.parse(localStorage.getItem("mama.active") || "null") as { token: string; key: string } | null;
    } catch {
      return null;
    }
  })();

  useEffect(() => {
    if (!pidx || !active) {
      setError("We couldn't find this payment on this device. Please show this screen to a server.");
      return;
    }
    let cancelled = false;
    api<Result>("/payments/verify/", { sessionKey: active.key, body: { pidx } })
      .then((r) => {
        if (cancelled) return;
        setResult(r);
        // Pending results are re-checked a few times, since the wallet may still be settling.
        if (r.status === "pending" && tries < 3) window.setTimeout(() => setTries((t) => t + 1), 3000);
      })
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pidx, tries]);

  const back = active ? `/t/${active.token}` : "/";
  const view = (() => {
    if (error) return { icon: "⚠️", cls: "warn", title: "Payment not confirmed", text: error };
    if (!result) return null;
    switch (result.status) {
      case "completed":
        return { icon: "✓", cls: "ok", title: "Payment successful", text: `Table ${result.table_number} · ${npr(result.amount)} verified with Khalti. Thank you for dining with us!` };
      case "pending":
        return { icon: "⏳", cls: "warn", title: "Payment pending", text: "Khalti hasn't confirmed the payment yet. Your bill stays open and a manager will check it. Please don't pay twice." };
      case "mismatch":
        return { icon: "⚠️", cls: "warn", title: "Payment needs a check", text: "The amount paid doesn't match your current bill (perhaps you ordered more). A manager will review it with you." };
      default:
        return { icon: "✕", cls: "err", title: "Payment not completed", text: "The payment was cancelled or failed. Nothing was charged by the café. You can try again or pay at the counter." };
    }
  })();

  return (
    <div className="pay-result center-screen">
      {!view ? (
        <>
          <div className="spinner" />
          <p className="muted">Confirming your payment with Khalti…</p>
        </>
      ) : (
        <div className="result-card">
          <div className={`result-icon r-${view.cls}`}>{view.icon}</div>
          <h1>{view.title}</h1>
          <p>{view.text}</p>
          {pidx && <code className="ref">Ref: {pidx}</code>}
          <Link className="btn btn-primary btn-block btn-lg" to={back}>
            Back to my table
          </Link>
        </div>
      )}
    </div>
  );
}
