import { NavLink, Outlet } from "react-router-dom";
import { L } from "./labels";
import { useAsOf } from "./AsOfContext";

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

function IconLot() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="4" width="12" height="9" rx="1" stroke="currentColor" strokeWidth="1.25"/>
      <path d="M5 4V3a1 1 0 011-1h4a1 1 0 011 1v1" stroke="currentColor" strokeWidth="1.25"/>
      <path d="M8 7v3M6.5 8.5h3" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"/>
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

function IconExplore() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.25"/>
      <path d="M2 6h12M6.5 6v7.5" stroke="currentColor" strokeWidth="1.25"/>
    </svg>
  );
}

/** Desktop: full label + date input + reset button */
function AsOfPickerFull() {
  const { asOf, setAsOf } = useAsOf();
  return (
    <div style={{ padding: "0.75rem 0.8rem", borderTop: "1px solid var(--line)" }}>
      <label
        htmlFor="as-of-picker-full"
        style={{ fontSize: "0.6rem", color: "var(--ink-dim)", display: "block", marginBlockEnd: "0.3rem", textTransform: "uppercase", letterSpacing: "0.08em" }}
      >
        ماشین زمان
      </label>
      <input
        id="as-of-picker-full"
        type="date"
        value={asOf ?? ""}
        onChange={(e) => setAsOf(e.target.value || null)}
        style={{
          width: "100%",
          fontSize: "0.72rem",
          padding: "0.25rem 0.4rem",
          background: "var(--surface-raised)",
          border: "1px solid var(--line-hi)",
          borderRadius: "4px",
          color: "var(--ink)",
          fontFamily: "inherit",
        }}
      />
      {asOf && (
        <button
          onClick={() => setAsOf(null)}
          style={{
            marginBlockStart: "0.25rem",
            fontSize: "0.65rem",
            color: "var(--ink-dim)",
            background: "none",
            border: "none",
            cursor: "pointer",
            padding: 0,
          }}
        >
          ← برگشت به امروز
        </button>
      )}
    </div>
  );
}

/** Mobile: compact date-only input shown in nav bar's trailing slot */
function AsOfPickerMini() {
  const { asOf, setAsOf } = useAsOf();
  return (
    <div className="nav-asof-mobile">
      <input
        aria-label="ماشین زمان"
        type="date"
        value={asOf ?? ""}
        onChange={(e) => setAsOf(e.target.value || null)}
        style={{
          fontSize: "0.68rem",
          padding: "0.2rem 0.35rem",
          background: "var(--surface-raised)",
          border: "1px solid var(--line-hi)",
          borderRadius: "4px",
          color: "var(--ink)",
          fontFamily: "inherit",
          maxWidth: "7.5rem",
        }}
      />
    </div>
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
          <NavLink to="/lots">
            <IconLot />
            {L.lotRadar}
          </NavLink>
          <NavLink to="/copilot">
            <IconCopilot />
            {L.copilot}
          </NavLink>
          <NavLink to="/explore">
            <IconExplore />
            {L.explore}
          </NavLink>
        </div>
        {/* mini picker: only visible on mobile via CSS */}
        <AsOfPickerMini />
        {/* full picker: hidden on mobile via CSS */}
        <div className="nav-asof-desktop" style={{ marginBlockStart: "auto" }}>
          <AsOfPickerFull />
        </div>
      </nav>
      <main className="main" id="main-content">
        <Outlet />
      </main>
    </div>
  );
}
