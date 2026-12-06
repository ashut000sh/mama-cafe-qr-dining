import { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/util";

export default function StaffShell({ children }: { children: ReactNode }) {
  const { me, has, logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="staff">
      <header className="staff-top">
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>Mama Cafe</strong>
            <small>Staff console</small>
          </div>
        </div>
        <nav className="staff-nav">
          {has("manager") && <NavLink to="/manager">Manager</NavLink>}
          {has("kitchen", "manager") && <NavLink to="/kitchen">Kitchen display</NavLink>}
          {has("server", "manager") && <NavLink to="/staff/order">Floor & bills</NavLink>}
        </nav>
        <div className="staff-user">
          <div className="avatar">{me?.name?.[0]?.toUpperCase()}</div>
          <div className="who">
            <strong>{me?.name}</strong>
            <small>{me?.roles.join(" · ")}</small>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              await logout();
              nav("/staff/login");
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="staff-main">{children}</main>
    </div>
  );
}
