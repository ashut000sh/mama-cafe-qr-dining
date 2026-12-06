// Thin fetch wrapper. Diner requests carry X-Session-Key; staff requests carry a DRF token.

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const STAFF_TOKEN = "mama.staffToken";

export const staffToken = {
  get: () => localStorage.getItem(STAFF_TOKEN),
  set: (t: string) => localStorage.setItem(STAFF_TOKEN, t),
  clear: () => localStorage.removeItem(STAFF_TOKEN),
};

type Opts = { method?: string; body?: unknown; sessionKey?: string | null; staff?: boolean; signal?: AbortSignal };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.sessionKey) headers["X-Session-Key"] = opts.sessionKey;
  if (opts.staff) {
    const t = staffToken.get();
    if (t) headers["Authorization"] = `Token ${t}`;
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Connection problem. Check your Wi-Fi or mobile data and try again.", 0);
  }
  if (res.status === 204) return undefined as T;
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    if (res.status === 401 && opts.staff) staffToken.clear();
    const msg =
      (data && (data.detail as string)) ||
      (res.status === 429 ? "Too many requests. Please wait a moment." : `Request failed (${res.status}).`);
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export function newRef(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Types ----
export interface MenuItem {
  id: number;
  category: number;
  category_name?: string;
  name: string;
  name_np: string;
  description: string;
  price: string;
  prep_minutes: number;
  dietary: string;
  dietary_tags: string[];
  emoji: string;
  is_available: boolean;
  is_featured: boolean;
  sort_order: number;
}
export interface Category {
  id: number;
  name: string;
  icon: string;
  sort_order?: number;
  item_count?: number;
  items?: MenuItem[];
}
export interface OrderLine {
  id: number;
  menu_item: number | null;
  name: string;
  unit_price: string;
  quantity: number;
  note: string;
  line_total: string;
}
export type OrderStatus = "received" | "preparing" | "ready" | "served" | "cancelled";
export interface Order {
  id: number;
  session_id: number;
  table_number: number;
  status: OrderStatus;
  source: "diner" | "staff";
  note: string;
  items: OrderLine[];
  total: string;
  estimated_minutes: number;
  placed_by_name: string | null;
  created_at: string;
  updated_at: string;
  status_changed_at: string;
}
export interface Payment {
  id: number;
  session: number;
  table_number: number;
  session_status: string;
  session_total: string;
  provider: string;
  pidx: string | null;
  amount: string;
  status: "initiated" | "completed" | "pending" | "failed" | "mismatch";
  provider_status: string;
  transaction_id: string;
  detail: string;
  resolved: boolean;
  created_at: string;
  verified_at: string | null;
}
export interface Session {
  id: number;
  table: { id: number; number: number; label: string };
  status: "open" | "paid" | "closed";
  paid_via: string;
  total: string;
  orders: Order[];
  opened_at: string;
  paid_at: string | null;
  closed_at: string | null;
  payments?: Payment[];
}
export interface Table {
  id: number;
  number: number;
  label: string;
  seats: number;
  token: string;
  is_active: boolean;
  open_session: { id: number; status: string; total: string; opened_at: string } | null;
}
export interface StaffUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  is_active: boolean;
  roles: string[];
  last_login: string | null;
}
export interface Me {
  id: number;
  username: string;
  name: string;
  roles: string[];
}
