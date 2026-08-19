import { NavLink, Outlet } from "react-router-dom";
import { L } from "./labels";

export function AppShell() {
  return (
    <div className="shell">
      <nav className="nav" aria-label="ناوبری">
        <div className="nav-brand">{L.app}</div>
        <NavLink to="/" end>
          {L.home}
        </NavLink>
        <NavLink to="/customers">{L.customers}</NavLink>
        <NavLink to="/products">{L.products}</NavLink>
      </nav>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
