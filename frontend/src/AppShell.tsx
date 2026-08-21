import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { L } from "./labels";
import { useAsOf } from "./AsOfContext";
import { jalali } from "./format";

function IconTarget() {
  return (
    <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.25"/>
      <circle cx="8" cy="8" r="2.5" stroke="currentColor" strokeWidth="1.25"/>
      <circle cx="8" cy="8" r="0.9" fill="currentColor"/>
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

/**
 * Points at the inline-start edge — the side the rail collapses toward. The
 * glyph itself is drawn pointing physically left; CSS flips it for RTL and
 * again when collapsed, so it always reads "this way to the edge".
 */
function IconChevron() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M10 3.5L5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

const NAV_KEY = "nav-collapsed";

const DAY_MS = 86_400_000;

function dayNumber(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
}

function isoDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function GlobalAsOfBar() {
  const { asOf, setAsOf, range } = useAsOf();
  if (!range || !asOf) return null;
  const start = dayNumber(range.start);
  const end = dayNumber(range.end);
  const current = Math.min(end, Math.max(start, dayNumber(asOf)));

  return (
    <section className="global-asof" aria-label="تاریخ مرجع کل برنامه">
      <div className="global-asof-head">
        <strong>ماشین زمان سراسری</strong>
        <span>وضعیت تا <b className="mono">{jalali(asOf)}</b></span>
        <input
          type="date"
          min={range.start}
          max={range.end}
          value={asOf}
          aria-label="تاریخ مرجع"
          onChange={(event) => setAsOf(event.target.value || range.end)}
        />
        {asOf !== range.end && (
          <button type="button" onClick={() => setAsOf(range.end)}>رفتن به اکنون داده</button>
        )}
      </div>
      <div className="global-asof-slider" dir="ltr">
        <input
          type="range"
          min={start}
          max={end}
          value={current}
          aria-label="حرکت در تاریخ داده"
          aria-valuetext={jalali(asOf)}
          onChange={(event) => setAsOf(isoDay(Number(event.target.value)))}
        />
        <div className="global-asof-axis mono">
          <span>{jalali(range.start)}</span>
          <span>{jalali(range.end)}</span>
        </div>
      </div>
    </section>
  );
}

// AppShell is the layout for every route, so a storage read that throws here
// blanks the whole app. Blocked site data is worth a forgotten preference, not
// a white screen.
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(NAV_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed);

  useEffect(() => {
    try {
      localStorage.setItem(NAV_KEY, collapsed ? "1" : "0");
    } catch {
      /* preference is not persistable here — the session still works */
    }
  }, [collapsed]);

  return (
    <div className={`shell${collapsed ? " nav-collapsed" : ""}`}>
      <nav className="nav" aria-label="ناوبری اصلی">
        <div className="nav-top">
          <div className="nav-titles">
            <div className="nav-brand">{L.app}</div>
            <div className="nav-sub">CRM هوشمند B2B</div>
          </div>
          <button
            type="button"
            className="nav-toggle"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "باز کردن نوار کناری" : "جمع کردن نوار کناری"}
            title={collapsed ? "باز کردن نوار کناری" : "جمع کردن نوار کناری"}
          >
            <IconChevron />
          </button>
        </div>
        <div className="nav-links">
          <NavLink to="/overview" title={collapsed ? "اقدام‌ها" : undefined}>
            <IconTarget />
            <span className="nav-label">اقدام‌ها</span>
          </NavLink>
          <NavLink to="/explore" title={collapsed ? L.customers : undefined}>
            <IconUsers />
            <span className="nav-label">{L.customers}</span>
          </NavLink>
        </div>
      </nav>
      <main className="main" id="main-content">
        <GlobalAsOfBar />
        <Outlet />
      </main>
    </div>
  );
}
