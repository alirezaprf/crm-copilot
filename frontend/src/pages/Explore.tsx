/**
 * Data explorer — raw per-customer view of every ERD entity.
 *
 * Deliberately independent of the Customers/360 pages and the metrics engine:
 * it reads /explore/* and shows the workbook rows as they are, nested the way
 * METADATA.xlsx says they join, with everything drillable.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  fetchExploreCustomer,
  fetchExploreIndex,
  fetchOfferReco,
  type ExploreBundle,
  type ExploreComplaint,
  type ExploreCrm,
  type ExploreIndexRow,
  type ExploreInvoice,
  type ExploreLine,
  type ExploreLot,
  type ExploreMetrics,
  type MonthlyPoint,
  type OfferReco,
  type Rec,
  type TimelineMonth,
} from "../api";
import { num } from "../format";
import "./Explore.css";

/* ── primitives ───────────────────────────────────────────────────── */

function val(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "بله" : "خیر";
  if (typeof v === "number") {
    if (Number.isInteger(v)) return num(v);
    return num(v, 1);
  }
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10);
  return s;
}

const ID_KEY = /(_id|_no|_key|_version|شماره فاکتور)$/i;
const exact = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

/** Raw-field value: IDs stay ungrouped, numbers keep full precision. */
function fieldVal(k: string, v: unknown): string {
  if (typeof v === "number" && ID_KEY.test(k)) return String(v);
  if (typeof v === "number") return exact.format(v);
  return val(v);
}

/** Key/value dump of a raw workbook row — shows real column names. */
function Fields({ rec, title }: { rec: Rec | null | undefined; title?: string }) {
  if (!rec) return null;
  const entries = Object.entries(rec).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (entries.length === 0) return null;
  return (
    <div className="xp-fields">
      {title && <h4>{title}</h4>}
      <dl>
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{fieldVal(k, v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`xp-badge ${tone}`}>{children}</span>;
}

function Caret({ open }: { open: boolean }) {
  return (
    <svg className={`xp-caret${open ? " open" : ""}`} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 4.5L6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type Col<T> = {
  key: string;
  label: string;
  cell: (r: T) => ReactNode;
  num?: boolean;
  wide?: boolean;
};

const PAGE = 40;

/** Table whose rows expand into a detail panel. */
function DrillTable<T>({
  cols,
  rows,
  id,
  detail,
  empty = "ردیفی نیست",
}: {
  cols: Col<T>[];
  rows: T[];
  id: (r: T) => string;
  detail?: (r: T) => ReactNode;
  empty?: string;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE);

  if (rows.length === 0) return <p className="xp-empty">{empty}</p>;

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const visible = rows.slice(0, shown);

  return (
    <>
      <div className="xp-table-wrap">
        <table className="xp-table">
          <thead>
            <tr>
              {detail && <th className="xp-th-caret" aria-label="باز کردن" />}
              {cols.map((c) => (
                <th key={c.key} className={c.num ? "num" : undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const key = id(r);
              const isOpen = open.has(key);
              return (
                <Fragment key={key}>
                  <tr
                    className={`${isOpen ? "open" : ""}${detail ? " clickable" : ""}`.trim() || undefined}
                    onClick={detail ? () => toggle(key) : undefined}
                  >
                    {detail && (
                      <td className="xp-td-caret">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(key);
                          }}
                          aria-expanded={isOpen}
                          aria-label="جزئیات"
                        >
                          <Caret open={isOpen} />
                        </button>
                      </td>
                    )}
                    {cols.map((c) => (
                      <td key={c.key} className={`${c.num ? "num" : ""} ${c.wide ? "wide" : ""}`.trim() || undefined}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                  {isOpen && detail && (
                    <tr className="xp-detail-row">
                      <td className="xp-detail-cell" colSpan={cols.length + 1}>
                        <div className="xp-detail">{detail(r)}</div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > shown && (
        <button type="button" className="xp-more" onClick={() => setShown((s) => s + PAGE * 4)}>
          نمایش بیشتر — {num(rows.length - shown)} ردیف باقی‌مانده
        </button>
      )}
    </>
  );
}

function Section({
  title,
  sub,
  count,
  children,
  defaultOpen = false,
}: {
  title: string;
  sub?: string;
  count: number;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const empty = count === 0;
  const isOpen = open && !empty;
  return (
    <section className={`xp-section${isOpen ? " open" : ""}${empty ? " empty" : ""}`}>
      <button
        type="button"
        className="xp-section-head"
        onClick={() => setOpen(!open)}
        aria-expanded={isOpen}
        disabled={empty}
      >
        <Caret open={isOpen} />
        <h2>{title}</h2>
        {sub && <span className="xp-section-sub">{sub}</span>}
        <span className="xp-section-count">{empty ? "موردی نیست" : num(count)}</span>
      </button>
      {isOpen && <div className="xp-section-body">{children}</div>}
    </section>
  );
}

/* ── customer index ───────────────────────────────────────────────── */

type SortKey = keyof Pick<
  ExploreIndexRow,
  "customer_id" | "sales_lines" | "invoices" | "revenue" | "kg" | "complaints" | "crm" | "offers" | "sow_months" | "last_sale"
>;

export function ExplorePage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<ExploreIndexRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<SortKey>("revenue");
  const [asc, setAsc] = useState(false);

  useEffect(() => {
    fetchExploreIndex()
      .then((d) => setRows(d.customers))
      .catch((e) => setErr(String(e)));
  }, []);

  const segments = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.segment).filter(Boolean))].sort() as string[],
    [rows],
  );
  const statuses = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.status).filter(Boolean))].sort() as string[],
    [rows],
  );

  const view = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (!seg || r.segment === seg) &&
        (!status || r.status === status) &&
        (!needle ||
          [r.customer_id, r.segment, r.status, r.location_id, r.sales_rep_id]
            .some((v) => String(v ?? "").toLowerCase().includes(needle))),
    );
    const dir = asc ? -1 : 1;
    return [...filtered].sort((a, b) => {
      const x = a[sort];
      const y = b[sort];
      if (typeof x === "number" && typeof y === "number") return dir * (y - x);
      return dir * String(y ?? "").localeCompare(String(x ?? ""));
    });
  }, [rows, q, seg, status, sort, asc]);

  function onSort(key: SortKey) {
    if (key === sort) setAsc((a) => !a);
    else {
      setSort(key);
      setAsc(false);
    }
  }

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!rows) return <div className="xp-page"><p className="xp-empty">در حال بارگذاری…</p></div>;

  const cols: { key: SortKey; label: string; num?: boolean }[] = [
    { key: "customer_id", label: "Customer_ID" },
    { key: "sales_lines", label: "خطوط فروش", num: true },
    { key: "invoices", label: "فاکتور", num: true },
    { key: "revenue", label: "درآمد", num: true },
    { key: "kg", label: "kg", num: true },
    { key: "complaints", label: "شکایت", num: true },
    { key: "crm", label: "CRM", num: true },
    { key: "offers", label: "آفر", num: true },
    { key: "sow_months", label: "ماه SOW", num: true },
    { key: "last_sale", label: "آخرین فروش", num: true },
  ];

  return (
    <div className="xp-page">
      <header className="xp-head">
        <h1>کاوش داده</h1>
        <p>نمای خام هر ۱۶ شیت بر اساس ERD. یک مشتری را انتخاب کنید.</p>
        <nav className="xp-tools">
          <Link to="/explore/backtest">🔮 بک‌تست هشدار ریزش</Link>
          <Link to="/explore/reps">🌅 کیف فروشنده</Link>
          <Link to="/explore/voc">🗣️ صدای مشتری</Link>
        </nav>
      </header>

      <div className="xp-toolbar">
        <input
          className="xp-search"
          placeholder="جستجو: Customer_ID، LOC، REP"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className="xp-filter" value={seg} onChange={(e) => setSeg(e.target.value)} aria-label="سگمنت">
          <option value="">سگمنت: همه</option>
          {segments.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select className="xp-filter" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="وضعیت">
          <option value="">وضعیت: همه</option>
          {statuses.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <span className="xp-toolbar-count">{num(view.length)} از {num(rows.length)} مشتری</span>
      </div>

      <div className="xp-table-wrap xp-index-wrap">
        <table className="xp-table xp-index">
          <thead>
            <tr>
              {cols.map((c) => (
                <th
                  key={c.key}
                  className={`${c.num ? "num" : ""} sortable${sort === c.key ? " active" : ""}`}
                  onClick={() => onSort(c.key)}
                >
                  {c.label}
                  {sort === c.key && <span className="xp-sort-dir">{asc ? "▲" : "▼"}</span>}
                </th>
              ))}
              <th>RFM</th>
              <th>سگمنت</th>
              <th>وضعیت</th>
            </tr>
          </thead>
          <tbody>
            {view.slice(0, 200).map((r) => (
              <tr
                key={r.customer_id}
                className="clickable"
                onClick={() => nav(`/explore/${encodeURIComponent(r.customer_id)}`)}
              >
                <td className="mono">
                  <Link to={`/explore/${encodeURIComponent(r.customer_id)}`} onClick={(e) => e.stopPropagation()}>
                    {r.customer_id}
                  </Link>
                </td>
                <td className="num">{num(r.sales_lines)}</td>
                <td className="num">{num(r.invoices)}</td>
                <td className="num">{num(r.revenue)}</td>
                <td className="num">{num(r.kg)}</td>
                <td className="num">{num(r.complaints)}</td>
                <td className="num">{num(r.crm)}</td>
                <td className="num">{num(r.offers)}</td>
                <td className="num">{num(r.sow_months)}</td>
                <td className="num mono">{val(r.last_sale)}</td>
                <td>
                  {r.rfm_segment ? (
                    <Badge tone={SEG_TONE[r.rfm_segment] ?? "warn"}>{r.rfm_segment}</Badge>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{val(r.segment)}</td>
                <td>{val(r.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.length > 200 && <p className="xp-empty">۲۰۰ ردیف اول نمایش داده شد — برای باریک‌تر کردن جستجو کنید.</p>}
    </div>
  );
}

/* ── one customer ─────────────────────────────────────────────────── */

const PAY_TONE: Record<string, string> = { paid: "ok", partial: "warn", unpaid: "risk" };
const PAY_LABEL: Record<string, string> = { paid: "تسویه‌شده", partial: "ناقص", unpaid: "بدون وصول" };
const COST_TONE: Record<string, string> = { actual: "ok", estimate: "warn", none: "risk" };
const COST_LABEL: Record<string, string> = { actual: "واقعی", estimate: "برآوردی", none: "ندارد" };

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className={`xp-tile${tone ? ` ${tone}` : ""}`}>
      <span className="xp-tile-label">{label}</span>
      <span className="xp-tile-value">{value}</span>
      {sub && <span className="xp-tile-sub">{sub}</span>}
    </div>
  );
}

/* ── time machine ─────────────────────────────────────────────────── */

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

function monthRange(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split("-").map(Number);
  const [ye, me] = b.split("-").map(Number);
  while (y < ye || (y === ye && m <= me)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/**
 * Timeline scrubber: monthly activity bars over the customer's full history,
 * with a slider that re-renders the page as it was known on that date.
 */
function TimeMachine({
  timeline,
  segments,
  dates,
  asOf,
  onChange,
  loading,
}: {
  timeline: TimelineMonth[];
  segments: { month: string; segment: string }[];
  dates: string[];
  asOf: string | null;
  onChange: (v: string | null) => void;
  loading: boolean;
}) {
  const segByMonth = new Map(segments.map((s) => [s.month, s.segment]));
  // segment changes over the FULL history — at-risk usually happens in quiet
  // months with no events, so these come from segments, not the event months
  const changes: { month: string; segment: string }[] = [];
  let prevSeg: string | undefined;
  for (const s of segments) {
    if (s.segment !== prevSeg) {
      changes.push(s);
      prevSeg = s.segment;
    }
  }
  // month axis: continuous from first activity to the last segment change,
  // so quiet months (where segments degrade) are visible
  const evMonths = timeline.map((t) => t.month);
  const lastChange = changes.length > 0 ? changes[changes.length - 1].month : null;
  const axisStart = [evMonths[0], segments[0]?.month].filter(Boolean).sort()[0];
  const axisEnd = [evMonths[evMonths.length - 1], lastChange]
    .filter((x): x is string => Boolean(x))
    .sort()
    .reverse()[0];
  const months = axisStart && axisEnd ? monthRange(axisStart, axisEnd) : evMonths;
  const eventByMonth = new Map(timeline.map((t) => [t.month, t]));
  const usedSegs = [...new Set(months.map((m) => segByMonth.get(m)).filter(Boolean))] as string[];
  // slider stops = every distinct date the knowable data changed
  const stops = dates.length > 0 ? dates : months.map(monthEnd);
  const max = stops.length; // last position = live / whole history
  let value = max;
  if (asOf) {
    // latest stop at or before asOf
    let lo = 0;
    for (let i = 0; i < stops.length; i++) {
      if (stops[i] <= asOf) lo = i;
      else break;
    }
    value = lo;
  }
  const peak = Math.max(1, ...timeline.map((t) => (t.invoices ?? 0) + (t.offers ?? 0) + (t.crm ?? 0) + (t.complaints ?? 0)));

  if (months.length === 0) return null;

  // six evenly-sampled axis labels (start + 4 middle + end)
  const TICKS = 6;
  const ticks =
    months.length <= TICKS
      ? months
      : Array.from({ length: TICKS }, (_, i) =>
          months[Math.round((i / (TICKS - 1)) * (months.length - 1))],
        );

  const atEnd = value >= max;
  const current = atEnd ? "کل تاریخچه" : stops[value];
  const currentMonth = atEnd ? null : current.slice(0, 7);

  // cursor position on the month-cell track
  let cursorPct = 100;
  if (currentMonth != null) {
    const exact = months.indexOf(currentMonth);
    if (exact >= 0) {
      const day = Number(current.slice(8, 10)) || 15;
      cursorPct = ((exact + day / 31) / months.length) * 100;
    } else {
      const before = months.filter((m) => m < currentMonth).length;
      cursorPct = (before / months.length) * 100;
    }
  }
  const isDim = (m: string) => currentMonth != null && m > currentMonth;

  return (
    <div className={`xp-tm${loading ? " loading" : ""}`}>
      <div className="xp-tm-head">
        <span className="xp-tm-title">ماشین زمان</span>
        <span className="xp-tm-label mono">{asOf ? `تا ${asOf}` : "کل تاریخچه"}</span>
        {asOf && (
          <button type="button" className="xp-tm-reset" onClick={() => onChange(null)}>
            نمایش همه
          </button>
        )}
      </div>
      {/* time axis flows left→right; dates and bars are numeric/LTR content */}
      <div className="xp-tm-strip" dir="ltr">
        <div className="xp-tm-track">
          <div className="xp-tm-bars" aria-hidden="true">
            {months.map((m) => {
              const t = eventByMonth.get(m);
              const total = t ? (t.invoices ?? 0) + (t.offers ?? 0) + (t.crm ?? 0) + (t.complaints ?? 0) : 0;
              return (
                <div key={m} className={`xp-tm-bar${isDim(m) ? " dim" : ""}`} title={`${m} — ${total} رویداد`}>
                  <i
                    style={{ height: total > 0 ? `${Math.max(8, (total / peak) * 100)}%` : "2px" }}
                    className={t?.complaints ? "cmp" : total === 0 ? "empty" : undefined}
                  />
                </div>
              );
            })}
          </div>
          <div
            className={`xp-tm-cursor${atEnd ? " end" : ""}`}
            style={{ insetInlineStart: `${cursorPct}%` }}
            aria-hidden="true"
          >
            <span className="xp-tm-bubble">{current}</span>
          </div>
        </div>
        {segments.length > 0 && (
          <div className="xp-tm-seg" aria-label="سگمنت RFM در طول زمان">
            {months.map((m) => {
              const sg = segByMonth.get(m);
              return (
                <span
                  key={m}
                  className={`xp-tm-seg-cell ${sg ? SEG_CLASS[sg] ?? "" : "none"}${isDim(m) ? " dim" : ""}`}
                  title={sg ? `${m} — ${sg}` : m}
                />
              );
            })}
          </div>
        )}
        <input
          type="range"
          min={0}
          max={max}
          value={value}
          aria-label="ماشین زمان"
          aria-valuetext={current}
          onChange={(e) => {
            const v = Number(e.target.value);
            onChange(v >= max ? null : stops[v]);
          }}
        />
        <div className="xp-tm-axis mono">
          {ticks.map((t, i) => (
            <span key={`${t}-${i}`}>{t}</span>
          ))}
        </div>
      </div>
      {changes.length > 0 && (
        <div className="xp-tm-events">
          <span className="xp-tm-events-label">تغییر سگمنت:</span>
          {changes.map((c) => (
            <button
              key={c.month}
              type="button"
              className={`xp-tm-event ${SEG_CLASS[c.segment] ?? ""}`}
              title={`پرش به ${c.month}`}
              onClick={() => onChange(monthEnd(c.month))}
            >
              <span className="mono">{c.month}</span> {c.segment}
            </button>
          ))}
          <span className="xp-tm-legend">
            {usedSegs.map((sg) => (
              <span key={sg} className="xp-tm-legend-item">
                <i className={`xp-tm-swatch ${SEG_CLASS[sg] ?? ""}`} /> {sg}
              </span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/* ── sparkline ────────────────────────────────────────────────────── */

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="xp-note">داده کافی نیست</span>;
  const w = 200;
  const h = 34;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = h - 3 - ((v - min) / span) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg className="xp-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={`0,${h} ${pts.join(" ")} ${w},${h}`} className="area" />
      <polyline points={pts.join(" ")} className="line" />
    </svg>
  );
}

function SparkCard({ label, monthly, field }: { label: string; monthly: MonthlyPoint[]; field: "revenue" | "kg" }) {
  const values = monthly.map((m) => m[field]);
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <div className="xp-spark-card">
      <div className="xp-spark-meta">
        <span className="xp-rfm-k">{label}</span>
        <span className="xp-rfm-v">{num(total)}</span>
      </div>
      <Sparkline values={values} />
      <div className="xp-tm-axis mono" dir="ltr">
        <span>{monthly[0]?.month ?? ""}</span>
        <span>{monthly[monthly.length - 1]?.month ?? ""}</span>
      </div>
    </div>
  );
}

/* ── causal chain ─────────────────────────────────────────────────── */

function ChainNode({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <span className={`xp-chain-node${tone ? ` ${tone}` : ""}`}>
      <em>{k}</em>
      {v}
    </span>
  );
}

/** Complaint traceability as a scannable flow instead of prose. */
function ChainFlow({ c }: { c: ExploreComplaint }) {
  const sevTone = c.severity === "بحرانی" || c.severity === "زیاد" ? "risk" : "warn";
  return (
    <div className="xp-chains">
      {c.links.map((l) => {
        const lab = l.quality?.["Lab_Result"];
        return (
          <div key={l.sales_line_id} className="xp-chain">
            <ChainNode k="شکایت" v={<span className="mono">{c.complaint_id}</span>} tone={sevTone} />
            <span className="xp-chain-arrow">←</span>
            <ChainNode k="فاکتور" v={<span className="mono">{l.invoice_no ?? "—"}</span>} />
            <span className="xp-chain-arrow">←</span>
            <ChainNode k="لات" v={<span className="mono">{l.lot_id ?? "—"}</span>} />
            <span className="xp-chain-arrow">←</span>
            <ChainNode
              k="آزمایشگاه"
              v={lab != null ? String(lab) : "بدون رکورد"}
              tone={lab === "رد" ? "risk" : lab != null ? "ok" : undefined}
            />
            {Number(l.return_qty) > 0 && (
              <ChainNode k="برگشتی" v={`${num(Number(l.return_qty))} kg`} tone="warn" />
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── offer recommender ────────────────────────────────────────────── */

function OfferRecoPanel({ id }: { id: string }) {
  const [reco, setReco] = useState<OfferReco | null>(null);
  useEffect(() => {
    setReco(null);
    fetchOfferReco(id).then(setReco).catch(() => setReco(null));
  }, [id]);

  if (!reco) return null;
  return (
    <section className="xp-metrics" aria-label="پیشنهادساز">
      <div className="xp-metrics-head">
        <h2>💸 پیشنهادساز</h2>
        <span className="xp-metrics-ref">
          بر پایه {num(reco.pool_offers)} آفر تصمیم‌خورده از {num(reco.peer_count)} مشتری مشابه
          (سگمنت {reco.segment ?? "—"}، چارک درآمد {reco.revenue_quartile ?? "—"})
          {reco.own_accept_rate != null && ` · نرخ قبول خود مشتری: ${pct(reco.own_accept_rate)}`}
        </span>
      </div>
      {reco.signal && !reco.signal.is_significant && (
        <div className="xp-finding">
          نرخ پذیرش نمونه {pct(reco.signal.overall_accept_rate)} است. این مقایسه اثر علّی تخفیف را نشان نمی‌دهد.
        </div>
      )}
      {reco.recommendations.length === 0 ? (
        <p className="xp-empty">آفر تصمیم‌خورده کافی در گروه مشابه نیست (حداقل ۸ نمونه در هر ترکیب).</p>
      ) : (
        <div className="xp-reco-grid">
          {reco.recommendations.map((r, i) => (
            <div key={`${r.offer_type}-${r.band}`} className={`xp-reco${i === 0 ? " best" : ""}`}>
              <div className="xp-reco-head">
                <b>{r.offer_type}</b>
                <span>{r.band}</span>
                {i === 0 && (
                  <Badge tone={reco.signal?.is_significant ? "ok" : "neutral"}>
                    {reco.signal?.is_significant ? "بهترین شانس" : "بیشترین نرخ (در حد نوسان)"}
                  </Badge>
                )}
                {r.over_margin && <Badge tone="risk">بیش از حاشیه سود!</Badge>}
              </div>
              <div className="xp-reco-bar" dir="ltr" aria-hidden="true">
                <i style={{ width: `${Math.round(r.win_rate * 100)}%` }} />
              </div>
              <div className="xp-reco-meta">
                <span>نرخ قبول <b>{pct(r.win_rate, 0)}</b></span>
                <span>{num(r.accepted)} قبول از {num(r.n)}</span>
                <span>تخفیف میانگین قبولی‌ها <b>{r.avg_discount == null ? "—" : pct(r.avg_discount)}</b></span>
              </div>
              {r.evidence_offers.length > 0 && (
                <div className="xp-reco-evidence">
                  شواهد: {r.evidence_offers.map((o) => <span key={o} className="mono">{o}</span>)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="xp-note">
        جست‌وجوی تجربی روی آفرهای تاریخی مشتریان مشابه — مدل پیش‌بینی نیست. حاشیه سود مشتری:{" "}
        {reco.margin_pct == null ? "نامشخص" : pct(reco.margin_pct)}.
      </p>
    </section>
  );
}

/* ── marketing metrics panel ──────────────────────────────────────── */

const SEG_TONE: Record<string, string> = {
  "طلایی": "info",
  "وفادار": "ok",
  "امیدبخش": "ok",
  "نیازمند توجه": "warn",
  "در خطر ریزش (باارزش)": "risk",
  "راکد": "neutral",
};

/** timeline band color classes per RFM segment */
const SEG_CLASS: Record<string, string> = {
  "طلایی": "gold",
  "وفادار": "loyal",
  "امیدبخش": "promising",
  "نیازمند توجه": "attention",
  "در خطر ریزش (باارزش)": "atrisk",
  "راکد": "dormant",
};

function pct(v: number | null | undefined, digits = 1): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

function ScoreDots({ score }: { score: number | null }) {
  return (
    <span className="xp-dots" aria-label={score == null ? "—" : `${score} از ۵`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={score != null && i <= score ? "on" : undefined} />
      ))}
    </span>
  );
}

function MRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="xp-mrow">
      <span className="xp-mrow-label">{label}</span>
      <span className="xp-mrow-value" title={hint}>{value}</span>
    </div>
  );
}

function MGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="xp-mgroup">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function MetricsPanel({ m, monthly }: { m: ExploreMetrics; monthly: MonthlyPoint[] }) {
  const seg = m.rfm.segment;
  const b = m.benchmark;
  return (
    <section className="xp-metrics" aria-label="شاخص‌های بازاریابی">
      <div className="xp-metrics-head">
        <h2>شاخص‌های بازاریابی</h2>
        {seg && <Badge tone={SEG_TONE[seg] ?? "warn"}>{seg}</Badge>}
        {m.rfm.churn_flag && (
          <Badge tone="risk">
            سیگنال ریزش: {m.rfm.churn_ratio != null && m.rfm.churn_ratio > 99 ? "+۹۹" : num(m.rfm.churn_ratio, 1)}× فاصله عادی خرید
          </Badge>
        )}
        <span className="xp-metrics-ref">مرجع تازگی: {m.reference_date}</span>
      </div>

      {monthly.length > 1 && (
        <div className="xp-sparks">
          <SparkCard label="درآمد ماهانه" monthly={monthly} field="revenue" />
          <SparkCard label="kg ماهانه" monthly={monthly} field="kg" />
        </div>
      )}

      <div className="xp-rfm">
        <div className="xp-rfm-card">
          <span className="xp-rfm-k">Recency — تازگی</span>
          <ScoreDots score={m.rfm.r_score} />
          <span className="xp-rfm-v">{num(m.rfm.recency_days)} روز از آخرین خرید</span>
        </div>
        <div className="xp-rfm-card">
          <span className="xp-rfm-k">Frequency — بسامد</span>
          <ScoreDots score={m.rfm.f_score} />
          <span className="xp-rfm-v">{num(m.rfm.frequency)} فاکتور</span>
        </div>
        <div className="xp-rfm-card">
          <span className="xp-rfm-k">Monetary — ارزش</span>
          <ScoreDots score={m.rfm.m_score} />
          <span className="xp-rfm-v">{num(m.rfm.monetary)} درآمد کل</span>
        </div>
      </div>

      <div className="xp-mgrid">
        <MGroup title="ارزش">
          <MRow label="CLV تاریخی (سود ناخالص تجمعی)" value={num(m.value.clv_historic)} />
          <MRow label="حاشیه سود" value={pct(m.value.margin_pct)} />
          <MRow label="میانگین مبلغ فاکتور (AOV)" value={num(m.value.aov)} />
          <MRow label="درآمد در ماه فعال" value={num(m.value.monthly_revenue)} />
          <MRow label="رتبه درآمد بین مشتریان" value={pct(m.value.revenue_rank_pct, 0)} hint="صدک" />
          <MRow label="رتبه سود بین مشتریان" value={pct(m.value.profit_rank_pct, 0)} hint="صدک" />
        </MGroup>

        <MGroup title="رفتار خرید">
          <MRow label="طول رابطه فعال" value={`${num(m.behavior.tenure_days)} روز`} />
          <MRow label="ماه‌های دارای خرید" value={num(m.behavior.active_months)} />
          <MRow label="فاصله میانگین دو فاکتور" value={`${num(m.behavior.avg_interval_days, 1)} روز`} />
          <MRow label="خط در هر فاکتور" value={num(m.behavior.lines_per_invoice, 1)} />
          <MRow label="تنوع محصول" value={`${num(m.behavior.product_count)} کالا / ${num(m.behavior.family_count)} گروه`} />
          <MRow label="اولین ← آخرین خرید" value={`${m.behavior.first_sale ?? "—"} ← ${m.behavior.last_sale ?? "—"}`} />
        </MGroup>

        <MGroup title="پرداخت">
          <MRow label="میانگین تأخیر وصول" value={`${num(m.payment.avg_delay_days, 1)} روز`} />
          <MRow label="وصول به‌موقع" value={pct(m.payment.on_time_pct)} />
          <MRow label="نسبت وصول‌شده" value={pct(m.payment.collected_pct)} />
          <MRow label="مانده وصول‌نشده" value={num(m.payment.outstanding)} />
          <MRow label="چک برگشتی" value={num(m.payment.bounced_count)} />
        </MGroup>

        <MGroup title="کیفیت">
          <MRow label="شکایت (باز / کل)" value={`${num(m.quality.open_complaints)} / ${num(m.quality.complaint_count)}`} />
          <MRow label="شکایت به ازای ۱۰۰ فاکتور" value={num(m.quality.complaints_per_100_inv, 1)} />
          <MRow label="نرخ ردی آزمایشگاه" value={pct(m.quality.qc_fail_rate)} />
          <MRow label="نرخ برگشتی (مبلغ)" value={pct(m.quality.return_rate, 2)} />
          <MRow label="مبلغ برگشتی" value={num(m.quality.returned_amount)} />
        </MGroup>

        <MGroup title="تعامل">
          <MRow label="تعامل CRM" value={num(m.engagement.crm_count)} />
          <MRow label="آخرین تعامل" value={m.engagement.last_crm ?? "—"} />
          <MRow label="آفر (نرخ قبول)" value={`${num(m.engagement.offer_count)} (${pct(m.engagement.offer_accept_rate)})`} />
          <MRow label="درخواست توسعه (تأیید نمونه)" value={`${num(m.engagement.dev_count)} (${num(m.engagement.dev_approved)})`} />
        </MGroup>

        <MGroup title="بازار">
          <MRow label="سهم سبد — میانگین" value={pct(m.market.sow_avg_pct)} />
          <MRow label="سهم سبد — آخرین ماه" value={pct(m.market.sow_last_pct)} />
          <MRow label="رقیب اصلی" value={m.market.main_competitor ?? "—"} />
        </MGroup>

        {b && (
          <MGroup title={`در برابر میانه سگمنت ${b.segment}`}>
            <MRow label="حاشیه سود" value={`${pct(m.value.margin_pct)} / ${pct(b.margin_pct_median)}`} />
            <MRow label="تأخیر وصول" value={`${num(m.payment.avg_delay_days, 1)} / ${num(b.avg_delay_median, 1)} روز`} />
            <MRow label="شکایت در ۱۰۰ فاکتور" value={`${num(m.quality.complaints_per_100_inv, 1)} / ${num(b.complaints_per_100_median, 1)}`} />
            <MRow label="میانگین فاکتور (AOV)" value={`${num(m.value.aov)} / ${num(b.aov_median)}`} />
            <MRow label="سهم سبد میانگین" value={`${pct(m.market.sow_avg_pct)} / ${pct(b.sow_avg_median)}`} />
          </MGroup>
        )}
      </div>
      <p className="xp-note">
        امتیازهای RFM پنجک نسبی بین همه مشتریان‌اند. CLV تاریخی است، نه پیش‌بینی. هزینه: واقعی و در نبود
        آن برآورد ماهانه. <b>توجه:</b> تاریخ مرجع {m.reference_date} است. داده‌ها ساختگی هستند.
      </p>
    </section>
  );
}

function QualityBlock({ q }: { q: Rec | null | undefined }) {
  if (!q) return <p className="xp-note">رکورد آزمایشگاه برای این خط وجود ندارد.</p>;
  const fail = q["Lab_Result"] === "رد";
  return (
    <div className="xp-sub">
      <h4>
        کیفیت لات <Badge tone={fail ? "risk" : "ok"}>{val(q["Lab_Result"])}</Badge>
      </h4>
      <Fields rec={q} />
    </div>
  );
}

function LineDetail({ line, complaintById }: { line: ExploreLine; complaintById: Map<string, ExploreComplaint> }) {
  return (
    <>
      <div className="xp-kpis">
        <span>مقدار <b>{num(line.quantity, 1)}</b></span>
        <span>فی <b>{num(line.unit_price ?? undefined, 1)}</b></span>
        <span>مبلغ <b>{num(line.total_amount ?? undefined)}</b></span>
        <span>
          هزینه واحد <b>{num(line.unit_cost ?? undefined, 1)}</b>{" "}
          <Badge tone={COST_TONE[line.cost_source]}>{COST_LABEL[line.cost_source]}</Badge>
        </span>
        <span>سود ناخالص <b>{num(line.gross_profit ?? undefined)}</b></span>
      </div>

      {line.complaint_ids.length > 0 && (
        <div className="xp-sub">
          <h4>شکایت‌های متصل</h4>
          <ul className="xp-links">
            {line.complaint_ids.map((cid) => {
              const c = complaintById.get(cid);
              return (
                <li key={cid}>
                  <span className="mono">{cid}</span>
                  {c && (
                    <>
                      {" "}<Badge tone={c.severity === "بحرانی" || c.severity === "زیاد" ? "risk" : "warn"}>{val(c.severity)}</Badge>{" "}
                      <span className="xp-note">{val(c.status)} — {val(c.title)}</span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <QualityBlock q={line.quality} />
      {line.cost_record && <Fields rec={line.cost_record} title="هزینه تحقق‌یافته" />}
      <Fields rec={line.raw} title="ردیف خام فروش" />
    </>
  );
}

function InvoiceDetail({ inv, complaintById }: { inv: ExploreInvoice; complaintById: Map<string, ExploreComplaint> }) {
  const lineCols: Col<ExploreLine>[] = [
    { key: "id", label: "Sales_Line_ID", cell: (l) => <span className="mono">{l.sales_line_id}</span> },
    { key: "product", label: "Product_ID", cell: (l) => <span className="mono">{val(l.product_id)}</span> },
    { key: "lot", label: "Lot_ID", cell: (l) => <span className="mono">{val(l.lot_id)}</span> },
    { key: "qty", label: "مقدار", cell: (l) => num(l.quantity, 1), num: true },
    { key: "price", label: "فی", cell: (l) => num(l.unit_price ?? undefined, 1), num: true },
    { key: "total", label: "مبلغ", cell: (l) => num(l.total_amount ?? undefined), num: true },
    {
      key: "cost",
      label: "هزینه",
      cell: (l) => <Badge tone={COST_TONE[l.cost_source]}>{COST_LABEL[l.cost_source]}</Badge>,
    },
    {
      key: "qc",
      label: "QC",
      cell: (l) =>
        l.quality ? (
          <Badge tone={l.quality["Lab_Result"] === "رد" ? "risk" : "ok"}>{val(l.quality["Lab_Result"])}</Badge>
        ) : (
          <span className="xp-note">—</span>
        ),
    },
    {
      key: "cmp",
      label: "شکایت",
      cell: (l) => (l.complaint_ids.length ? <Badge tone="risk">{num(l.complaint_ids.length)}</Badge> : <span className="xp-note">—</span>),
    },
  ];

  return (
    <>
      <div className="xp-kpis">
        <span>مبلغ فاکتور <b>{num(inv.total_amount)}</b></span>
        <span>وصول‌شده <b>{num(inv.collected_amount)}</b></span>
        <span>مانده <b>{num(inv.outstanding)}</b></span>
        <span>سررسید <b className="mono">{val(inv.due_date)}</b></span>
        <span>بیشترین تأخیر <b>{val(inv.max_delay_days)}</b> روز</span>
      </div>

      <div className="xp-sub">
        <h4>خطوط فروش ({num(inv.lines.length)})</h4>
        <DrillTable
          cols={lineCols}
          rows={inv.lines}
          id={(l) => l.sales_line_id}
          detail={(l) => <LineDetail line={l} complaintById={complaintById} />}
        />
      </div>

      <div className="xp-sub">
        <h4>رویدادهای وصول ({num(inv.collections.length)})</h4>
        <DrillTable
          cols={[
            { key: "id", label: "Collection_ID", cell: (c: Rec) => <span className="mono">{val(c["Collection_ID"])}</span> },
            { key: "due", label: "سررسید", cell: (c: Rec) => <span className="mono">{val(c["Due_Date"])}</span> },
            { key: "event", label: "تاریخ وصول", cell: (c: Rec) => <span className="mono">{val(c["Event_Date"])}</span> },
            { key: "amount", label: "مبلغ", cell: (c: Rec) => val(c["Collected_Amount"]), num: true },
            { key: "delay", label: "تأخیر (روز)", cell: (c: Rec) => val(c["Delay_Days"]), num: true },
            {
              key: "bounce",
              label: "چک برگشتی",
              cell: (c: Rec) => (c["Bounced_Check"] === "بله" ? <Badge tone="risk">بله</Badge> : <span className="xp-note">خیر</span>),
            },
          ]}
          rows={inv.collections}
          id={(c) => String(c["Collection_ID"])}
          detail={(c) => <Fields rec={c} title="ردیف خام وصول" />}
          empty="این فاکتور هیچ رکورد وصولی ندارد."
        />
      </div>

      <Fields rec={inv.raw} title="هدر خام فاکتور" />
    </>
  );
}

export function ExploreCustomerPage() {
  const { id = "" } = useParams();
  const [data, setData] = useState<ExploreBundle | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  useEffect(() => {
    setData(null);
    setAsOf(null);
  }, [id]);

  useEffect(() => {
    setErr(null);
    setScrubbing(true);
    // debounce: the range input fires on every step while dragging
    const t = window.setTimeout(() => {
      fetchExploreCustomer(id, asOf)
        .then((d) => {
          setData(d);
          setScrubbing(false);
        })
        .catch((e) => {
          setErr(String(e));
          setScrubbing(false);
        });
    }, 250);
    return () => window.clearTimeout(t);
  }, [id, asOf]);

  const complaintById = useMemo(
    () => new Map((data?.complaints ?? []).map((c) => [c.complaint_id, c])),
    [data],
  );

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!data) return <div className="xp-page"><p className="xp-empty">در حال بارگذاری {id}…</p></div>;

  const t = data.totals;
  const c = data.customer;
  const productName = (pid: unknown) => {
    const p = data.products[String(pid)];
    return p ? String(p["Product_Name"] ?? "") : "";
  };

  return (
    <div className="xp-page">
      <header className="xp-head">
        <Link className="xp-back" to="/explore">← همه مشتریان</Link>
        <h1 className="mono">{String(c["Customer_ID"])}</h1>
        <div className="xp-meta">
          <span>سگمنت <b>{val(c["Customer_Segment"])}</b></span>
          <span>وضعیت <b>{val(c["Customer_Status"])}</b></span>
          <span>محل <b className="mono">{val(c["Location_ID"])}</b></span>
          <span>فروشنده <b className="mono">{val(c["Sales_Rep_ID"])}</b></span>
          <span>سقف اعتبار <b>{val(c["Credit_Limit"])}</b></span>
          <span>مهلت پرداخت <b>{val(c["Payment_Terms_Days"])}</b> روز</span>
          <span>شروع رابطه <b className="mono">{val(c["Relationship_Start_Date"])}</b></span>
          <span>بازه خرید <b className="mono">{val(t.first_sale)} → {val(t.last_sale)}</b></span>
        </div>
      </header>

      <div className="xp-tiles">
        <Tile label="درآمد" value={num(t.revenue)} sub={`${num(t.quantity, 1)} kg`} />
        <Tile
          label="فاکتور"
          value={num(t.invoices)}
          sub={`${num(t.invoices_paid)} تسویه · ${num(t.invoices_partial)} ناقص · ${num(t.invoices_unpaid)} بدون وصول`}
          tone={t.invoices_unpaid > 0 ? "warn" : undefined}
        />
        <Tile label="مانده" value={num(t.outstanding)} sub={`از ${num(t.revenue)}`} tone={t.outstanding > 0 ? "warn" : "ok"} />
        <Tile
          label="چک برگشتی"
          value={num(t.bounced_invoices)}
          sub="فاکتور"
          tone={t.bounced_invoices > 0 ? "risk" : "ok"}
        />
        <Tile
          label="پوشش هزینه"
          value={`${num(t.lines_cost_actual)} / ${num(t.sales_lines)}`}
          sub={`${num(t.lines_cost_estimate)} برآوردی · ${num(t.lines_cost_missing)} ندارد`}
        />
        <Tile
          label="سود ناخالص"
          value={num(t.gross_profit_known)}
          sub={`روی ${num(t.revenue_with_cost)} درآمد با هزینه`}
        />
        <Tile
          label="پوشش QC"
          value={`${num(t.lines_with_qc)} / ${num(t.sales_lines)}`}
          sub={`${num(t.qc_fail)} مردود`}
          tone={t.qc_fail > 0 ? "risk" : undefined}
        />
        <Tile
          label="شکایت"
          value={num(t.complaints)}
          sub={`${num(t.complaints_open)} بدون تاریخ رفع`}
          tone={t.complaints_open > 0 ? "risk" : undefined}
        />
      </div>

      <TimeMachine
        timeline={data.timeline ?? []}
        segments={data.segments ?? []}
        dates={data.event_dates ?? []}
        asOf={asOf}
        onChange={setAsOf}
        loading={scrubbing}
      />

      {data.metrics && <MetricsPanel m={data.metrics} monthly={data.monthly ?? []} />}

      <OfferRecoPanel id={id} />

      <Section title="فاکتورها" sub="فاکتور ← خط فروش ← هزینه / QC / شکایت" count={t.invoices} defaultOpen>
        <DrillTable
          cols={[
            { key: "no", label: "شماره فاکتور", cell: (i: ExploreInvoice) => <span className="mono">{i.invoice_no}</span> },
            { key: "date", label: "تاریخ", cell: (i) => <span className="mono">{val(i.invoice_date)}</span> },
            { key: "lines", label: "خط", cell: (i) => num(i.line_count), num: true },
            { key: "qty", label: "مقدار", cell: (i) => num(i.quantity, 1), num: true },
            { key: "amount", label: "مبلغ", cell: (i) => num(i.total_amount), num: true },
            {
              key: "status",
              label: "وضعیت پرداخت",
              cell: (i) => <Badge tone={PAY_TONE[i.payment_status]}>{PAY_LABEL[i.payment_status]}</Badge>,
            },
            { key: "out", label: "مانده", cell: (i) => (i.outstanding > 0.5 ? num(i.outstanding) : "—"), num: true },
            { key: "delay", label: "تأخیر", cell: (i) => val(i.max_delay_days), num: true },
            {
              key: "flags",
              label: "نشانه",
              cell: (i) => (
                <>
                  {i.bounced && <Badge tone="risk">چک برگشتی</Badge>}
                  {i.complaint_ids.length > 0 && <Badge tone="warn">{num(i.complaint_ids.length)} شکایت</Badge>}
                </>
              ),
            },
          ]}
          rows={data.invoices}
          id={(i) => i.invoice_no}
          detail={(i) => <InvoiceDetail inv={i} complaintById={complaintById} />}
        />
      </Section>

      <Section title="شکایات" sub="شکایت ← اتصال_شکایت ← خط فروش ← QC" count={t.complaints}>
        <DrillTable
          cols={[
            { key: "id", label: "Complaint_ID", cell: (c: ExploreComplaint) => <span className="mono">{c.complaint_id}</span> },
            { key: "date", label: "ثبت", cell: (c) => <span className="mono">{val(c.created_at)}</span> },
            {
              key: "sev",
              label: "شدت",
              cell: (c) => (
                <Badge tone={c.severity === "بحرانی" || c.severity === "زیاد" ? "risk" : "warn"}>{val(c.severity)}</Badge>
              ),
            },
            { key: "status", label: "وضعیت", cell: (c) => val(c.status) },
            { key: "title", label: "عنوان", cell: (c) => val(c.title), wide: true },
            { key: "product", label: "Product_ID", cell: (c) => <span className="mono">{val(c.product_id)}</span> },
            { key: "links", label: "خط متصل", cell: (c) => num(c.link_count), num: true },
            {
              key: "fail",
              label: "QC مردود",
              cell: (c) => (c.qc_fail_count > 0 ? <Badge tone="risk">{num(c.qc_fail_count)}</Badge> : <span className="xp-note">—</span>),
            },
            { key: "resolved", label: "رفع", cell: (c) => <span className="mono">{val(c.resolved_at)}</span> },
          ]}
          rows={data.complaints}
          id={(c) => c.complaint_id}
          detail={(c) => (
            <>
              <ChainFlow c={c} />
              <p className="xp-text">{val(c.text)}</p>
              {c.resolution_text && (
                <p className="xp-text xp-resolution"><b>رسیدگی:</b> {val(c.resolution_text)}</p>
              )}
              <div className="xp-sub">
                <h4>خطوط فروش متصل ({num(c.links.length)})</h4>
                <DrillTable
                  cols={[
                    { key: "line", label: "Sales_Line_ID", cell: (l) => <span className="mono">{l.sales_line_id}</span> },
                    { key: "inv", label: "شماره فاکتور", cell: (l) => <span className="mono">{val(l.invoice_no)}</span> },
                    { key: "lot", label: "Lot_ID", cell: (l) => <span className="mono">{val(l.lot_id)}</span> },
                    { key: "date", label: "خرید", cell: (l) => <span className="mono">{val(l.purchase_date)}</span> },
                    { key: "qty", label: "مقدار", cell: (l) => val(l.quantity), num: true },
                    { key: "ret", label: "برگشتی", cell: (l) => val(l.return_qty), num: true },
                    { key: "result", label: "نتیجه", cell: (l) => val(l.complaint_result) },
                    {
                      key: "qc",
                      label: "QC",
                      cell: (l) =>
                        l.quality ? (
                          <Badge tone={l.quality["Lab_Result"] === "رد" ? "risk" : "ok"}>{val(l.quality["Lab_Result"])}</Badge>
                        ) : (
                          <span className="xp-note">—</span>
                        ),
                    },
                  ]}
                  rows={c.links}
                  id={(l) => `${c.complaint_id}-${l.sales_line_id}`}
                  detail={(l) => (
                    <>
                      <QualityBlock q={l.quality} />
                      <Fields rec={l.raw} title="ردیف خام اتصال_شکایت" />
                    </>
                  )}
                />
              </div>
              <Fields rec={c.raw} title="ردیف خام شکایت" />
            </>
          )}
        />
      </Section>

      <Section title="لات‌ها" sub="از Lot_ID خطوط فروش این مشتری" count={t.lots}>
        <DrillTable
          cols={[
            { key: "lot", label: "Lot_ID", cell: (l: ExploreLot) => <span className="mono">{l.lot_id}</span> },
            { key: "lines", label: "خط فروش", cell: (l) => num(l.line_count), num: true },
            { key: "qty", label: "مقدار", cell: (l) => num(l.quantity, 1), num: true },
            { key: "products", label: "محصول", cell: (l) => <span className="mono">{l.products.join("، ")}</span>, wide: true },
            { key: "qc", label: "رکورد QC", cell: (l) => num(l.qc_records), num: true },
            {
              key: "fail",
              label: "مردود",
              cell: (l) => (l.qc_fail > 0 ? <Badge tone="risk">{num(l.qc_fail)}</Badge> : <span className="xp-note">—</span>),
            },
            {
              key: "cmp",
              label: "شکایت",
              cell: (l) => (l.complaint_ids.length ? <Badge tone="warn">{num(l.complaint_ids.length)}</Badge> : <span className="xp-note">—</span>),
            },
          ]}
          rows={data.lots}
          id={(l) => l.lot_id}
          detail={(l) => (
            <>
              {l.complaint_ids.length > 0 && (
                <p className="xp-note">شکایت‌ها: <span className="mono">{l.complaint_ids.join("، ")}</span></p>
              )}
              <p className="xp-note">خطوط فروش: <span className="mono">{l.lines.join("، ")}</span></p>
            </>
          )}
        />
      </Section>

      <Section title="تعاملات CRM" sub="نسخه‌دار — آخرین Record_Version نمایش داده می‌شود" count={t.crm}>
        <DrillTable
          cols={[
            { key: "id", label: "Interaction_ID", cell: (r: ExploreCrm) => <span className="mono">{r.interaction_id}</span> },
            { key: "time", label: "زمان", cell: (r) => <span className="mono">{val(r.event_time)}</span> },
            { key: "type", label: "نوع", cell: (r) => val(r.interaction_type) },
            { key: "summary", label: "خلاصه", cell: (r) => val(r.summary_text), wide: true },
            { key: "next", label: "Next_Action", cell: (r) => val(r.next_action) },
            { key: "status", label: "وضعیت رکورد", cell: (r) => val(r.record_status) },
            { key: "v", label: "نسخه", cell: (r) => num(r.version_count), num: true },
          ]}
          rows={data.crm}
          id={(r) => r.interaction_id}
          detail={(r) => (
            <>
              {r.versions.map((v, i) => (
                <Fields key={i} rec={v} title={`نسخه ${val(v["Record_Version"])}`} />
              ))}
            </>
          )}
        />
      </Section>

      <Section title="آفرها" count={t.offers}>
        <DrillTable
          cols={[
            { key: "id", label: "Offer_ID", cell: (o: Rec) => <span className="mono">{val(o["Offer_ID"])}</span> },
            { key: "date", label: "تاریخ", cell: (o) => <span className="mono">{val(o["Offer_Date"])}</span> },
            {
              key: "product",
              label: "محصول",
              cell: (o) => <span className="mono">{val(o["Product_ID"])}</span>,
            },
            { key: "base", label: "قیمت پایه", cell: (o) => val(o["Base_Price_per_unit"]), num: true },
            { key: "offered", label: "قیمت پیشنهادی", cell: (o) => val(o["Offered_Price_per_unit"]), num: true },
            {
              key: "disc",
              label: "تخفیف",
              cell: (o) =>
                o["Offer_Discount_Pct"] == null ? "—" : `${(Number(o["Offer_Discount_Pct"]) * 100).toFixed(1)}%`,
              num: true,
            },
            { key: "type", label: "نوع", cell: (o) => val(o["Offer_Type"]) },
            { key: "reason", label: "دلیل", cell: (o) => val(o["Offer_Reason"]), wide: true },
            {
              key: "result",
              label: "نتیجه",
              cell: (o) => {
                const r = String(o["Result"] ?? "");
                const tone = r === "قبول" ? "ok" : r === "رد" ? "risk" : "warn";
                return <Badge tone={tone}>{val(r)}</Badge>;
              },
            },
          ]}
          rows={data.offers}
          id={(o) => String(o["Offer_ID"])}
          detail={(o) => (
            <>
              <p className="xp-note">{productName(o["Product_ID"])}</p>
              <Fields rec={o} title="ردیف خام آفر" />
            </>
          )}
        />
      </Section>

      <Section title="درخواست‌های توسعه" count={t.dev_requests}>
        <DrillTable
          cols={[
            { key: "id", label: "Request_ID", cell: (r: Rec) => <span className="mono">{val(r["Request_ID"])}</span> },
            { key: "date", label: "ثبت", cell: (r) => <span className="mono">{val(r["Created_At"])}</span> },
            { key: "type", label: "نوع", cell: (r) => val(r["Request_Type"]) },
            { key: "product", label: "محصول", cell: (r) => <span className="mono">{val(r["Product_ID"])}</span> },
            { key: "req", label: "نیازمندی", cell: (r) => val(r["Requirement_Text"]), wide: true },
            { key: "status", label: "وضعیت", cell: (r) => val(r["Status"]) },
            { key: "owner", label: "واحد", cell: (r) => val(r["Owner_Unit"]) },
            { key: "decision", label: "تصمیم", cell: (r) => <span className="mono">{val(r["Decision_At"])}</span> },
          ]}
          rows={data.dev_requests}
          id={(r) => String(r["Request_ID"])}
          detail={(r) => <Fields rec={r} title="ردیف خام درخواست توسعه" />}
        />
      </Section>

      <Section title="سهم سبد" sub="ماهانه" count={t.sow_months}>
        <DrillTable
          cols={[
            { key: "month", label: "Month_Key", cell: (r: Rec) => <span className="mono">{val(r["Month_Key"])}</span> },
            { key: "demo", label: "خرید از شرکت", cell: (r) => val(r["Company_Purchase"]), num: true },
            { key: "total", label: "برآورد کل خرید", cell: (r) => val(r["Estimated_Total_Purchase"]), num: true },
            {
              key: "share",
              label: "سهم",
              cell: (r) => {
                const n = Number(r["Company_Purchase"]);
                const d = Number(r["Estimated_Total_Purchase"]);
                return Number.isFinite(n) && d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "—";
              },
              num: true,
            },
            { key: "comp", label: "رقیب اصلی", cell: (r) => val(r["Main_Competitor"]) },
            { key: "src", label: "منبع برآورد", cell: (r) => val(r["Estimate_Source"]) },
          ]}
          rows={data.share_of_wallet}
          id={(r) => String(r["Month_Key"])}
          detail={(r) => <Fields rec={r} title="ردیف خام سهم سبد" />}
        />
      </Section>

      <Section title="سیگنال بازار" count={t.signals}>
        <DrillTable
          cols={[
            { key: "week", label: "Week_ID", cell: (r: Rec) => <span className="mono">{val(r["Week_ID"])}</span> },
            { key: "date", label: "گزارش", cell: (r) => <span className="mono">{val(r["Report_Date"])}</span> },
            { key: "comp", label: "رقیب", cell: (r) => val(r["Competitor"]) },
            { key: "signal", label: "سیگنال مشتری", cell: (r) => val(r["Customer_Signal"]) },
            { key: "price", label: "شاخص قیمت", cell: (r) => val(r["Price_Index"]), num: true },
            { key: "demand", label: "تغییر تقاضا", cell: (r) => val(r["Demand_Change"]) },
            { key: "trend", label: "روند بازار", cell: (r) => val(r["Market_Trend"]) },
          ]}
          rows={data.market_signals}
          id={(r) => String(r["Week_ID"])}
          detail={(r) => (
            <>
              <p className="xp-text">{val(r["Analysis"])}</p>
              <Fields rec={r} title="ردیف خام سیگنال" />
            </>
          )}
        />
      </Section>

      {data.hembaft_lot.length > 0 && (
        <Section title="همبافت ← لات" sub="Hembaft_ID و Lot_ID یکی نیستند" count={data.hembaft_lot.length}>
          <DrillTable
            cols={[
              { key: "key", label: "Hembaft_Lot_Key", cell: (r: Rec) => <span className="mono">{val(r["Hembaft_Lot_Key"])}</span> },
              { key: "hid", label: "Hembaft_ID", cell: (r) => <span className="mono">{val(r["Hembaft_ID"])}</span> },
              { key: "lot", label: "Lot_ID", cell: (r) => <span className="mono">{val(r["Lot_ID"])}</span> },
              { key: "product", label: "Product_ID", cell: (r) => <span className="mono">{val(r["Product_ID"])}</span> },
              { key: "first", label: "اولین مشاهده", cell: (r) => <span className="mono">{val(r["First_Observed_Date"])}</span> },
            ]}
            rows={data.hembaft_lot}
            id={(r) => String(r["Hembaft_Lot_Key"])}
            detail={(r) => <Fields rec={r} title="ردیف خام همبافت_لات" />}
          />
        </Section>
      )}

      <Section title="محصولات لمس‌شده" sub="از فروش، شکایت، آفر و درخواست توسعه" count={Object.keys(data.products).length}>
        <DrillTable
          cols={[
            { key: "id", label: "Product_ID", cell: (p: Rec) => <span className="mono">{val(p["Product_ID"])}</span> },
            { key: "name", label: "شرح کالا", cell: (p) => val(p["Product_Name"]), wide: true },
            { key: "family", label: "گروه کالا", cell: (p) => val(p["Product_Family"]) },
            { key: "quality", label: "کلاس کیفیت", cell: (p) => val(p["Quality_Class_ID"]) },
            { key: "denier", label: "زیرگروه", cell: (p) => val(p["Denier_Subgroup"]) },
            { key: "color", label: "گروه رنگ", cell: (p) => val(p["Color_Class"]) },
          ]}
          rows={Object.values(data.products)}
          id={(p) => String(p["Product_ID"])}
          detail={(p) => <Fields rec={p} title="ردیف خام محصول" />}
        />
      </Section>

      <Section title="رکورد خام مشتری" count={Object.keys(c).length}>
        <Fields rec={c} />
      </Section>
    </div>
  );
}
