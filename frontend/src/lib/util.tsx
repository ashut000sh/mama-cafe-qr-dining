import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, Me, staffToken } from "./api";

export const npr = (v: string | number) =>
  "Rs " + Number(v).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function minutesSince(iso: string, now = Date.now()) {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

export function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export const STATUS_LABEL: Record<string, string> = {
  received: "Received",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
};

/** Calls fn now and every `ms` while the tab is visible. */
export function usePolling(fn: () => void | Promise<void>, ms: number, deps: unknown[] = []) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      if (stop) return;
      if (document.visibilityState === "visible") {
        try {
          await saved.current();
        } catch {
          /* handled by caller */
        }
      }
      if (!stop) timer = window.setTimeout(tick, ms);
    };
    tick();
    const onVis = () => document.visibilityState === "visible" && saved.current();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

export function useNow(ms = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

// ---------------- Toasts ----------------
type Toast = { id: number; text: string; kind: "ok" | "err" | "info" };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast["kind"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span>{t.kind === "ok" ? "✓" : t.kind === "err" ? "!" : "i"}</span>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------- Staff auth ----------------
type AuthState = {
  me: Me | null;
  loading: boolean;
  login: (u: string, p: string) => Promise<Me>;
  logout: () => Promise<void>;
  has: (...roles: string[]) => boolean;
};
const AuthCtx = createContext<AuthState>(null as unknown as AuthState);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(!!staffToken.get());

  useEffect(() => {
    if (!staffToken.get()) return;
    api<Me>("/auth/me/", { staff: true })
      .then(setMe)
      .catch(() => staffToken.clear())
      .finally(() => setLoading(false));
  }, []);

  const login = async (username: string, password: string) => {
    const r = await api<{ token: string; user: Me }>("/auth/login/", { body: { username, password } });
    staffToken.set(r.token);
    setMe(r.user);
    return r.user;
  };
  const logout = async () => {
    try {
      await api("/auth/logout/", { method: "POST", staff: true });
    } catch {
      /* ignore */
    }
    staffToken.clear();
    setMe(null);
  };
  const has = (...roles: string[]) => !!me && roles.some((r) => me.roles.includes(r));
  return <AuthCtx.Provider value={{ me, loading, login, logout, has }}>{children}</AuthCtx.Provider>;
}

export function homeFor(me: Me) {
  if (me.roles.includes("manager")) return "/manager";
  if (me.roles.includes("kitchen")) return "/kitchen";
  return "/staff/order";
}
