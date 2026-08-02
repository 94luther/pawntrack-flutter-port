import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const NAV_ITEMS = [
  { to: "/auctions", label: "Auctions" },
  { to: "/broadcasts", label: "Broadcasts" },
  { to: "/payments", label: "Payments & Collections" },
  { to: "/activity", label: "Activity" }
];

export function Layout() {
  const { staff, signOut } = useAuth();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          Last Resort
          <span className="sidebar-brand-sub">Staff Console</span>
        </div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => (isActive ? "active" : "")}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="staff-email">{staff?.email}</div>
          <div className="staff-role mono">{staff?.role}</div>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>
      <div className="main">
        <div className="content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
