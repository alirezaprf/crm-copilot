import { NavLink, Outlet } from "react-router-dom";
import { L } from "./labels";

function IconHome() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 6.5L8 2l6 4.5V14a.5.5 0 01-.5.5h-3.75v-3.75h-3.5V14.5H2.5A.5.5 0 012 14V6.5z"
        stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"/>
    </svg>
  );
}

function IconUsers() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="6" cy="5" r="2.5" stroke="currentColor" strokeWidth="1.25"/>
      <path d="M1 13c0-2.761 2.239-4 5-4s5 1.239 5 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"/>
      <path d="M11 3.5c1.105 0 2 .895 2 2s-.895 2-2 2M11 9c1.5.2 4 1.2 4 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"/>
    </svg>
  );
}

function IconBox() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 5l6-3 6 3v6l-6 3-6-3V5z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"/>
      <path d="M8 2v12M2 5l6 3 6-3" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"/>
    </svg>
  );
}

function IconCopilot() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.25"/>
      <path d="M5.5 6.5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5c0 1.2-.84 2.2-2 2.45V10.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"/>
      <circle cx="8" cy="12" r=".75" fill="currentColor"/>
    </svg>
  );
}

export function AppShell() {
  return (
    <div className="shell">
      <nav className="nav" aria-label="ناوبری اصلی">
        <div className="nav-top">
          <div className="nav-brand">{L.app}</div>
          <div className="nav-sub">CRM هوشمند B2B</div>
        </div>
        <div className="nav-links">
          <NavLink to="/" end>
            <IconHome />
            {L.home}
          </NavLink>
          <NavLink to="/customers">
            <IconUsers />
            {L.customers}
          </NavLink>
          <NavLink to="/products">
            <IconBox />
            {L.products}
          </NavLink>
          <NavLink to="/copilot">
            <IconCopilot />
            {L.copilot}
          </NavLink>
        </div>
      </nav>
      <main className="main" id="main-content">
        <Outlet />
      </main>
    </div>
  );
}
