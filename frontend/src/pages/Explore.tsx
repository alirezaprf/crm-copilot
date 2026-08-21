/**
 * Data explorer — raw per-customer view of every ERD entity.
 *
 * Deliberately independent of the Customers/360 pages and the metrics engine:
 * it reads /explore/* and shows the workbook rows as they are, nested the way
 * METADATA.xlsx says they join, with everything drillable.
 */
import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  fetchExploreCustomer,
  fetchExploreIndex,
  fetchOfferReco,
  type ContextEvent,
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
import { jalali, jalaliMonth, jalaliMonthName, num } from "../format";
import { CustomerAgent } from "./CustomerAgent";
import "./Explore.css";

/* ── primitives ───────────────────────────────────────────────────── */

type ProgressTask = "recommender" | "customerAgent";
type ProgressJobs = Partial<Record<ProgressTask, { startedAt: number; count: number }>>;

/** Edit these estimates to tune how quickly each request's bar advances. */
export const PROGRESS_TIMES_MS: Record<ProgressTask, number> = {
  recommender: 3_000,
  customerAgent: 45_000,
};

const PROGRESS_LABELS: Record<ProgressTask, string> = {
  recommender: "در حال ساخت پیشنهاد",
  customerAgent: "در حال بررسی پروندهٔ مشتری",
};

function AgentProgress({ jobs }: { jobs: ProgressJobs }) {
  const tasks = (Object.keys(jobs) as ProgressTask[]).filter((task) => jobs[task] != null);
  const [now, setNow] = useState(Date.now());
  const [visible, setVisible] = useState(false);
  const wasActive = useRef(false);

  useEffect(() => {
    if (tasks.length > 0) {
      wasActive.current = true;
      setVisible(true);
      setNow(Date.now());
      const timer = window.setInterval(() => setNow(Date.now()), 100);
      return () => window.clearInterval(timer);
    }
    if (wasActive.current) {
      wasActive.current = false;
      const timer = window.setTimeout(() => setVisible(false), 300);
      return () => window.clearTimeout(timer);
    }
    setVisible(false);
  }, [tasks.length]);

  const progress = tasks.length === 0
    ? 100
    : Math.min(...tasks.map((task) => {
        const duration = Math.max(1, PROGRESS_TIMES_MS[task]);
        return Math.min(95, ((now - jobs[task]!.startedAt) / duration) * 95);
      }));
  const label = tasks.length > 0
    ? tasks.map((task) => PROGRESS_LABELS[task]).join(" و ")
    : "انجام شد";

  return (
    <div className={`xp-agent-progress${visible ? " visible" : ""}`} aria-hidden={!visible}>
      <div
        className="xp-agent-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
      >
        <i style={{ inlineSize: `${progress}%` }} />
      </div>
      <span>{label}</span>
    </div>
  );
}

function val(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "بله" : "خیر";
  if (typeof v === "number") {
    if (Number.isInteger(v)) return num(v);
    return num(v, 1);
  }
  const s = String(v);
  // every date the explorer prints is Jalali; ISO stays the storage format
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return jalali(s);
  if (/^\d{4}-\d{2}$/.test(s)) return jalaliMonth(s); // Month_Key columns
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
    <section className={`xp-section${isOpen ? " open" : ""}${empty ? " is-empty" : ""}`}>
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
  "customer_id" | "sales_lines" | "invoices" | "revenue" | "kg" | "complaints" | "crm" | "offers" | "sow_months" | "last_sale" | "last_event"
>;

/** how the customer last touched us — matches explore.INTERACTIONS on the API */
const LAST_KIND: Record<string, { icon: string; label: string }> = {
  invoice: { icon: "🧾", label: "فاکتور" },
  collection: { icon: "💰", label: "وصول" },
  complaint: { icon: "⚠️", label: "شکایت" },
  crm: { icon: "💬", label: "تماس CRM" },
  offer: { icon: "🏷️", label: "آفر" },
  dev_request: { icon: "🔬", label: "درخواست توسعه" },
};

/**
 * Customer-list time machine: the data history cut into 10 equal-volume slices.
 * Drag (or click a slice) to re-render the list as it was known on that date;
 * the last slice is the live view.
 */
function IndexScrubber({
  stops,
  asOf,
  onChange,
  loading,
}: {
  stops: string[];
  asOf: string | null;
  onChange: (v: string | null) => void;
  loading: boolean;
}) {
  if (stops.length === 0) return null;
  const max = stops.length - 1; // last slice = whole history
  const found = asOf ? stops.indexOf(asOf) : -1;
  const value = found >= 0 ? found : max;
  const pick = (v: number) => onChange(v >= max ? null : stops[v]);

  return (
    <div className={`xp-scrub${loading ? " loading" : ""}`}>
      <div className="xp-tm-head">
        <span className="xp-tm-title">⏱️ ماشین زمان</span>
        <span className="xp-tm-label mono">{asOf ? `تا ${jalali(asOf)}` : "کل تاریخچه"}</span>
        <span className="xp-scrub-step">
          گام {num(value + 1)} از {num(stops.length)}
        </span>
        {asOf && (
          <button type="button" className="xp-tm-reset" onClick={() => onChange(null)}>
            نمایش همه
          </button>
        )}
      </div>
      {/* time flows left→right; dates are numeric/LTR content */}
      <div className="xp-scrub-strip" dir="ltr">
        <div className="xp-scrub-slices">
          {stops.map((d, i) => (
            <button
              key={d}
              type="button"
              className={`xp-scrub-slice${i <= value ? " on" : ""}${i === value ? " now" : ""}`}
              title={i === max ? "کل تاریخچه" : `تا ${jalali(d)}`}
              onClick={() => pick(i)}
            >
              <span className="mono">{i === max ? "الان" : jalaliMonth(d)}</span>
            </button>
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={max}
          value={value}
          aria-label="ماشین زمان"
          aria-valuetext={asOf ? jalali(asOf) : "کل تاریخچه"}
          onChange={(e) => pick(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

export function ExplorePage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<ExploreIndexRow[] | null>(null);
  const [stops, setStops] = useState<string[]>([]);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState<SortKey>("revenue");
  const [asc, setAsc] = useState(false);

  useEffect(() => {
    setScrubbing(true);
    // debounce: the range input fires on every step while dragging
    const t = window.setTimeout(() => {
      fetchExploreIndex(asOf)
        .then((d) => {
          setRows(d.customers);
          setStops(d.stops);
          setScrubbing(false);
        })
        .catch((e) => {
          setErr(String(e));
          setScrubbing(false);
        });
    }, 250);
    return () => window.clearTimeout(t);
  }, [asOf]);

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
        // scrubbed back in time: a customer with no sales line yet is not a
        // customer yet, so the list itself shrinks as you rewind
        (!asOf || r.sales_lines > 0) &&
        (!seg || r.segment === seg) &&
        (!status || r.status === status) &&
        (!kind || r.last_event_kind === kind) &&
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
  }, [rows, asOf, q, seg, status, kind, sort, asc]);

  // scale the revenue bars to the filtered view, not the whole book: after a
  // segment filter the remaining rows should still spread across the track
  const maxRevenue = useMemo(
    () => Math.max(0, ...view.map((r) => r.revenue ?? 0)),
    [view],
  );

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
    { key: "last_event", label: "آخرین تماس", num: true },
  ];

  return (
    <div className="xp-page">
      <header className="xp-head">
        <h1>مشتریان</h1>
        <p>هر مشتری با کل تاریخچه‌اش. یک مشتری را انتخاب کنید تا تایم‌لاین کاملش باز شود.</p>
        <nav className="xp-tools">
          <Link to="/explore/backtest">🔮 بک‌تست هشدار ریزش</Link>
          <Link to="/explore/reps">🌅 کیف فروشنده</Link>
          <Link to="/explore/voc">🗣️ صدای مشتری</Link>
        </nav>
      </header>

      <IndexScrubber stops={stops} asOf={asOf} onChange={setAsOf} loading={scrubbing} />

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
        <select
          className="xp-filter"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          aria-label="نوع آخرین تماس"
        >
          <option value="">آخرین تماس: همه</option>
          {Object.entries(LAST_KIND).map(([k, m]) => (
            <option key={k} value={k}>{m.icon} {m.label}</option>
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
                <td
                  className="num xp-bar-cell"
                  style={
                    maxRevenue > 0
                      ? ({ "--bar": `${((r.revenue ?? 0) / maxRevenue) * 100}%` } as CSSProperties)
                      : undefined
                  }
                >
                  {num(r.revenue)}
                </td>
                <td className="num">{num(r.kg)}</td>
                <td className="num">{num(r.complaints)}</td>
                <td className="num">{num(r.crm)}</td>
                <td className="num">{num(r.offers)}</td>
                <td className="num">{num(r.sow_months)}</td>
                <td className="num mono">{val(r.last_sale)}</td>
                <td className="num mono">
                  {r.last_event ? (
                    <span
                      className="xp-last"
                      title={LAST_KIND[r.last_event_kind ?? ""]?.label ?? val(r.last_event_kind)}
                    >
                      <i>{LAST_KIND[r.last_event_kind ?? ""]?.icon ?? "•"}</i>
                      {jalali(r.last_event)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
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
  const currentLabel = atEnd ? current : jalali(current);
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
        <span className="xp-tm-label mono">{asOf ? `تا ${jalali(asOf)}` : "کل تاریخچه"}</span>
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
                <div key={m} className={`xp-tm-bar${isDim(m) ? " dim" : ""}`} title={`${jalaliMonth(m)} — ${total} رویداد`}>
                  <i
                    style={{ height: total > 0 ? `${Math.max(8, (total / peak) * 100)}%` : "2px" }}
                    className={t?.complaints ? "cmp" : total === 0 ? "is-empty" : undefined}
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
            <span className="xp-tm-bubble">{currentLabel}</span>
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
                  title={sg ? `${jalaliMonth(m)} — ${sg}` : jalaliMonth(m)}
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
          aria-valuetext={currentLabel}
          onChange={(e) => {
            const v = Number(e.target.value);
            onChange(v >= max ? null : stops[v]);
          }}
        />
        <div className="xp-tm-axis mono">
          {ticks.map((t, i) => (
            <span key={`${t}-${i}`}>{jalaliMonth(t)}</span>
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
              title={`پرش به ${jalaliMonth(c.month)}`}
              onClick={() => onChange(monthEnd(c.month))}
            >
              <span className="mono">{jalaliMonth(c.month)}</span> {c.segment}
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

/* ── full history timeline ────────────────────────────────────────── */

type EvKind =
  | "sale" | "pay" | "bounce" | "return" | "complaint" | "resolved" | "offer" | "offer_result"
  | "crm" | "dev" | "dev_result" | "signal" | "sow"
  | "qc_fail" | "peer_complaint" | "complaint_spike" | "market" | "cost_jump";

type Lane = "plant" | "main" | "market";

const EV_META: Record<EvKind, { icon: string; label: string; lane: Lane }> = {
  // main lane — this customer
  sale: { icon: "🧾", label: "فاکتور", lane: "main" },
  pay: { icon: "💰", label: "وصول", lane: "main" },
  bounce: { icon: "⛔", label: "چک برگشتی", lane: "main" },
  return: { icon: "↩️", label: "برگشت کالا", lane: "main" },
  complaint: { icon: "⚠️", label: "شکایت", lane: "main" },
  resolved: { icon: "✅", label: "رفع شکایت", lane: "main" },
  offer: { icon: "🏷️", label: "آفر", lane: "main" },
  offer_result: { icon: "🤝", label: "نتیجه آفر", lane: "main" },
  crm: { icon: "💬", label: "تماس CRM", lane: "main" },
  dev: { icon: "🔬", label: "درخواست توسعه", lane: "main" },
  dev_result: { icon: "📋", label: "تصمیم توسعه", lane: "main" },
  // same sheet as the market lane's row, but these carry this Customer_ID
  signal: { icon: "📡", label: "گزارش بازار (این مشتری)", lane: "main" },
  sow: { icon: "📊", label: "تغییر سهم سبد", lane: "main" },
  // plant lane — what happened in the factory
  qc_fail: { icon: "🧪", label: "QC مردود", lane: "plant" },
  peer_complaint: { icon: "👥", label: "شکایت مشتری دیگر", lane: "plant" },
  complaint_spike: { icon: "📈", label: "موج شکایت کارخانه", lane: "plant" },
  // market lane — what happened outside
  market: { icon: "🌍", label: "گزارش بازار (عمومی)", lane: "market" },
  cost_jump: { icon: "💵", label: "جهش هزینه", lane: "market" },
};

const EV_ORDER = Object.keys(EV_META) as EvKind[];

const LANE_LABEL: Record<Lane, string> = {
  plant: "🏭 کارخانه",
  main: "👤 این مشتری",
  market: "🌍 بازار",
};

type Tone = "ok" | "warn" | "risk";
/** a headline fact, coloured so it reads without being read */
type Chip = { text: string; tone?: Tone; /** for "X → Y" runs the RTL page would reorder */ ltr?: boolean };
/** a jump to another row of the graph — the edges between events */
type EvLink = { to: string; label: string };
type Ev = {
  /** stable anchor so other rows can point at this one */
  id: string;
  date: string;
  kind: EvKind;
  head: string;
  body?: string;
  chips?: Chip[];
  /** colours the whole row's dot and tag — for rows whose meaning is directional */
  rowTone?: Tone;
  /** 0–1 fill for the inline bar; barLabel says what it measures */
  bar?: number;
  barLabel?: string;
  tag?: string;
  links?: EvLink[];
  /** label/value rows revealed when the row is clicked */
  more?: [string, string][];
  /** long free text at the bottom of the popover */
  note?: string;
  /** set on invoice rows — lets the popover open the full line-item sheet */
  invoice?: ExploreInvoice;
  /** superseded CRM versions, newest first — the panel shows what was changed */
  versions?: Rec[];
};

const money = (v: unknown) => num(Number(v) || 0);
/** 37 not 37.0, 37.5 stays 37.5 */
const trim = (v: number) => String(Number(v.toFixed(1)));

/** "۲ سال و ۷ ماه" between two ISO dates — same span in either calendar. */
function spanText(a: string, b: string): string | null {
  const x = new Date(a);
  const y = new Date(b);
  if (Number.isNaN(x.valueOf()) || Number.isNaN(y.valueOf()) || y < x) return null;
  // UTC getters: "YYYY-MM-DD" parses as UTC midnight, and reading it back in a
  // timezone behind UTC would slide the span by a day — jalali() does the same
  let months =
    (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) months -= 1;
  if (months < 1) return "کمتر از یک ماه";
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${num(rest)} ماه`;
  if (rest === 0) return `${num(years)} سال`;
  return `${num(years)} سال و ${num(rest)} ماه`;
}

function daysBetween(a: string, b: string): number | null {
  const x = Date.parse(a);
  const y = Date.parse(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return Math.round((y - x) / 86400000);
}

/** Every dated row in the bundle, flattened into one chronological stream. */
function buildHistory(d: ExploreBundle): Ev[] {
  const out: Ev[] = [];
  const push = (date: unknown, e: Omit<Ev, "date">) => {
    const iso = date == null ? "" : String(date).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) out.push({ date: iso, ...e });
  };

  // which invoice carried a given sales line / lot — lets the plant lane point
  // back at the paperwork this customer actually holds
  const invoiceOfLine = new Map<string, string>();
  const invoicesOfLot = new Map<string, string[]>();
  for (const i of d.invoices) {
    for (const l of i.lines) {
      invoiceOfLine.set(l.sales_line_id, i.invoice_no);
      if (l.lot_id == null) continue;
      const k = String(l.lot_id);
      const seen = invoicesOfLot.get(k) ?? invoicesOfLot.set(k, []).get(k)!;
      // one lot is routinely split across several invoices — keep them all
      if (!seen.includes(i.invoice_no)) seen.push(i.invoice_no);
    }
  }
  const invoiceOfComplaint = new Map<string, string>();
  for (const c of d.complaints) {
    const no = c.links.find((l) => l.invoice_no != null)?.invoice_no;
    if (no != null) invoiceOfComplaint.set(c.complaint_id, String(no));
  }

  // month/product indexes, so a plant- or market-side month can name the exact
  // rows of this customer's own history that sit inside it
  const complaintsByMonth = new Map<string, ExploreComplaint[]>();
  for (const c of d.complaints) {
    const m = (c.created_at ?? "").slice(0, 7);
    if (m) (complaintsByMonth.get(m) ?? complaintsByMonth.set(m, []).get(m)!).push(c);
  }
  const invoicesByMonth = new Map<string, ExploreInvoice[]>();
  const productsOfInvoice = new Map<string, Set<string>>();
  for (const i of d.invoices) {
    const m = (i.invoice_date ?? "").slice(0, 7);
    if (m) (invoicesByMonth.get(m) ?? invoicesByMonth.set(m, []).get(m)!).push(i);
    productsOfInvoice.set(
      i.invoice_no,
      new Set(i.lines.map((l) => String(l.product_id)).filter((x) => x !== "null")),
    );
  }
  // same-family complaints in order, so each one knows it is the Nth failure
  const byFamily = new Map<string, ExploreComplaint[]>();
  for (const c of d.complaints) {
    const f = String(c.product_family ?? "");
    if (!f) continue;
    (byFamily.get(f) ?? byFamily.set(f, []).get(f)!).push(c);
  }
  for (const list of byFamily.values()) {
    list.sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  }

  const byDate = [...d.invoices]
    .filter((i) => i.invoice_date)
    .sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)));

  for (const i of d.invoices) {
    // Profit is only computable over lines that carry some cost, and only
    // *measured* over the ones with a real actual_costs row. The rest fall back
    // to monthly_cost, which is a COSTING_PLAN figure set before the month ran —
    // and that is the majority of revenue here, so the two must not look alike.
    const priced = i.lines.filter((l) => l.gross_profit != null);
    const profit = priced.reduce((a, l) => a + (l.gross_profit ?? 0), 0);
    const pricedRevenue = priced.reduce((a, l) => a + (l.total_amount ?? 0), 0);
    const revBy = (src: ExploreLine["cost_source"]) =>
      i.lines.filter((l) => l.cost_source === src).reduce((a, l) => a + (l.total_amount ?? 0), 0);
    const actualRev = revBy("actual");
    const share = (v: number) => (i.total_amount > 0 ? (v / i.total_amount) * 100 : 0);
    const measured = share(actualRev);
    const margin = pricedRevenue > 0 ? (profit / pricedRevenue) * 100 : null;

    const chips: Chip[] = [];
    if (pricedRevenue > 0) {
      chips.push({
        // "~" unless every rial of it rests on a measured cost
        text: `${measured < 99.9 ? "~" : ""}سود ${money(profit)}${margin != null ? ` · ${margin.toFixed(1)}%` : ""}`,
        tone: profit >= 0 ? "ok" : "risk",
      });
    }
    if (i.outstanding > 0.5) chips.push({ text: `مانده ${money(i.outstanding)}`, tone: "risk" });

    push(i.invoice_date, {
      id: `inv:${i.invoice_no}`,
      kind: "sale",
      invoice: i,
      head: `فاکتور ${i.invoice_no} — ${money(i.total_amount)}`,
      body: `${num(i.line_count)} خط · ${num(i.quantity, 1)} kg`,
      chips,
      bar: i.total_amount > 0 ? Math.min(1, i.collected_amount / i.total_amount) : 0,
      barLabel: "وصول شده",
      tag: PAY_LABEL[i.payment_status],
      links: [
        // two payments on one invoice are often the same amount — date them
        ...i.collections.map((c) => ({
          to: `col:${val(c["Collection_ID"])}`,
          label: `وصول ${money(c["Collected_Amount"])} · ${val(c["Event_Date"])}`,
        })),
        ...i.complaint_ids.map((cid) => ({ to: `cmp:${cid}`, label: `شکایت ${cid}` })),
      ],
      more: [
        ["مبلغ فاکتور", money(i.total_amount)],
        ["وصول‌شده", money(i.collected_amount)],
        ["مانده", money(i.outstanding)],
        ["سود ناخالص", pricedRevenue > 0 ? money(profit) : "هزینه‌ای ثبت نشده"],
        ["هزینه واقعی", `${measured.toFixed(0)}% از مبلغ فاکتور`],
        ["هزینه برآوردی (پلن)", `${share(revBy("estimate")).toFixed(0)}%`],
        ["بدون هزینه", `${share(revBy("none")).toFixed(0)}%`],
        ["مقدار", `${num(i.quantity, 1)} kg`],
        ["سررسید", val(i.due_date)],
        ["تعداد وصول", num(i.collection_count)],
        ["بیشترین تأخیر", i.max_delay_days == null ? "—" : `${num(i.max_delay_days)} روز`],
        ["چک برگشتی", i.bounced ? "بله" : "خیر"],
        ["شکایت متصل", i.complaint_ids.length ? i.complaint_ids.join("، ") : "ندارد"],
      ],
    });

    // A return is a real customer event. It only exists inside the actual-cost
    // record (Returned_Amount / Returned_Qty), so until now it showed up purely
    // as a silent subtraction in gross profit.
    for (const l of i.lines) {
      if (l.returned_amount <= 0 || !l.cost_record) continue;
      const qty = Number(l.cost_record["Returned_Qty"]);
      push(l.cost_record["Cost_Close_Date"], {
        id: `ret:${val(l.cost_record["Cost_Record_ID"])}`,
        kind: "return",
        head: `برگشت کالا ${money(l.returned_amount)}`,
        body: `محصول ${val(l.product_id)} · لات ${val(l.lot_id)}`,
        chips: Number.isFinite(qty) && qty > 0 ? [{ text: `${num(qty, 1)} kg برگشتی`, tone: "risk" }] : [],
        links: [{ to: `inv:${i.invoice_no}`, label: `فاکتور ${i.invoice_no}` }],
        more: [
          ["Cost_Record_ID", val(l.cost_record["Cost_Record_ID"])],
          ["Sales_Line_ID", l.sales_line_id],
          ["مبلغ برگشتی", money(l.returned_amount)],
          ["مقدار برگشتی", `${num(qty, 1)} kg`],
          ["مبلغ خط فروش", money(l.total_amount)],
          ["محصول", val(l.product_id)],
          ["لات", val(l.lot_id)],
          ["تاریخ بستن هزینه", val(l.cost_record["Cost_Close_Date"])],
        ],
      });
    }

    // running balance, so each payment says how much is still owed
    const paid = [...i.collections].sort((a, b) =>
      String(a["Event_Date"] ?? "").localeCompare(String(b["Event_Date"] ?? "")),
    );
    let sofar = 0;
    for (const c of paid) {
      const amount = Number(c["Collected_Amount"]) || 0;
      sofar += amount;
      const left = i.total_amount - sofar;
      const bounced = c["Bounced_Check"] === "بله";
      const delay = Number(c["Delay_Days"]);
      push(c["Event_Date"] ?? c["Due_Date"], {
        id: `col:${val(c["Collection_ID"])}`,
        kind: bounced ? "bounce" : "pay",
        head: `${bounced ? "چک برگشتی" : "وصول"} ${money(amount)}`,
        links: [{ to: `inv:${i.invoice_no}`, label: `فاکتور ${i.invoice_no}` }],
        chips: [
          left > 0.5
            ? { text: `مانده ${money(left)}`, tone: "risk" }
            : { text: "تسویه شد", tone: "ok" },
        ],
        bar: i.total_amount > 0 ? Math.min(1, sofar / i.total_amount) : 0,
        barLabel: "وصول شده",
        tag: Number.isFinite(delay) && delay > 0 ? `${num(delay)} روز تأخیر` : undefined,
        more: [
          ["Collection_ID", val(c["Collection_ID"])],
          ["مبلغ این وصول", money(amount)],
          ["مبلغ کل فاکتور", money(i.total_amount)],
          ["جمع وصول تا اینجا", money(sofar)],
          ["مانده پس از این وصول", money(Math.max(0, left))],
          ["سررسید", val(c["Due_Date"])],
          ["تاریخ وصول", val(c["Event_Date"])],
          ["تأخیر", Number.isFinite(delay) ? `${num(delay)} روز` : "—"],
          ["چک برگشتی", bounced ? "بله" : "خیر"],
        ],
      });
    }
  }

  for (const c of d.complaints) {
    const chips: Chip[] = [];
    if (c.qc_fail_count > 0) chips.push({ text: `${num(c.qc_fail_count)} QC مردود`, tone: "risk" });

    // the lab signed this lot off and they complained anyway — a spec problem,
    // not a lot problem, and nothing else on the page says it
    const passed = c.links.find((l) => l.quality && l.quality["Lab_Result"] !== "رد");
    if (c.qc_fail_count === 0 && passed) {
      chips.push({ text: "آزمایشگاه این لات را قبول کرده بود", tone: "warn" });
    }

    // how many times this product family has already failed for this customer
    const fam = String(c.product_family ?? "");
    const siblings = byFamily.get(fam) ?? [];
    const pos = siblings.findIndex((x) => x.complaint_id === c.complaint_id);
    const earlier = pos > 0 ? siblings.slice(0, pos).reverse() : [];
    if (earlier.length > 0) {
      chips.push({ text: `${num(pos + 1)}مین شکایت گروه ${fam}`, tone: pos >= 2 ? "risk" : "warn" });
    }

    if (!c.resolved_at) chips.push({ text: "هنوز باز است", tone: "warn" });
    push(c.created_at, {
      id: `cmp:${c.complaint_id}`,
      kind: "complaint",
      head: val(c.title),
      body: `${c.complaint_id} · ${num(c.link_count)} خط متصل`,
      chips,
      tag: val(c.severity),
      links: [
        ...(invoiceOfComplaint.has(c.complaint_id)
          ? [{ to: `inv:${invoiceOfComplaint.get(c.complaint_id)}`, label: `فاکتور ${invoiceOfComplaint.get(c.complaint_id)}` }]
          : []),
        ...(c.resolved_at ? [{ to: `res:${c.complaint_id}`, label: "رفتن به رفع شکایت" }] : []),
        ...earlier.map((x) => ({
          to: `cmp:${x.complaint_id}`,
          label: `شکایت قبلی همین گروه: ${val(x.title)}`,
        })),
      ],
      note: c.text ? val(c.text) : undefined,
      more: [
        ["Complaint_ID", c.complaint_id],
        ["شدت", val(c.severity)],
        ["وضعیت", val(c.status)],
        ["محصول", `${val(c.product_id)} ${val(c.product_family)}`],
        ["خط فروش متصل", num(c.link_count)],
        ["QC مردود", num(c.qc_fail_count)],
        ...(earlier.length > 0
          ? ([["سابقه این گروه", `${num(pos + 1)} شکایت تا اینجا`]] as [string, string][])
          : []),
        ...(passed?.quality
          ? ([
              ["نتیجه آزمایشگاه", val(passed.quality["Lab_Result"])],
              ["لات آزمایش‌شده", val(passed.lot_id)],
              ["استحکام", val(passed.quality["Tensile_Strength_cN_dtex"])],
              ["ازدیاد طول", val(passed.quality["Elongation_Pct"])],
              ["یکنواختی CV", val(passed.quality["Evenness_CV_Pct"])],
              ["تعداد نمونه", val(passed.quality["Sample_Count"])],
            ] as [string, string][])
          : []),
        ["ثبت", val(c.created_at)],
        ["رفع", val(c.resolved_at)],
      ],
    });
    if (c.resolved_at && c.created_at) {
      const days = daysBetween(c.created_at, c.resolved_at);
      push(c.resolved_at, {
        id: `res:${c.complaint_id}`,
        kind: "resolved",
        head: `رفع شد — ${val(c.title)}`,
        links: [{ to: `cmp:${c.complaint_id}`, label: `شکایت ${c.complaint_id}` }],
        chips:
          days == null ? [] : [{ text: `${num(days)} روز تا رفع`, tone: days <= 14 ? "ok" : "warn" }],
        note: c.resolution_text ? val(c.resolution_text) : undefined,
        more: [
          ["Complaint_ID", c.complaint_id],
          ["ثبت شکایت", val(c.created_at)],
          ["رفع شکایت", val(c.resolved_at)],
          ["طول رسیدگی", days == null ? "—" : `${num(days)} روز`],
          ["شدت", val(c.severity)],
        ],
      });
    }
  }

  for (const o of d.offers) {
    const disc = Number(o["Offer_Discount_Pct"]);
    const result = o["Result"] ? String(o["Result"]) : null;
    const decided = String(o["Decision_At"] ?? "").slice(0, 10);
    const offered = String(o["Offer_Date"] ?? "").slice(0, 10);
    const wait = decided && offered ? daysBetween(offered, decided) : null;
    push(o["Offer_Date"], {
      id: `off:${val(o["Offer_ID"])}`,
      kind: "offer",
      head: `آفر ${val(o["Offer_ID"])} — ${val(o["Offer_Type"])}`,
      body: val(o["Offer_Reason"]),
      chips: Number.isFinite(disc)
        ? [{ text: `تخفیف ${(disc * 100).toFixed(1)}%`, tone: disc > 0.05 ? "risk" : "warn" }]
        : [],
      // no Decision_At means no answer yet — Result still reads "درحال مذاکره",
      // and the as-of view blanks it entirely. Never state the outcome here:
      // decided offers were answered a median 17 days later, never same-day.
      tag: decided ? undefined : result ?? "بدون تصمیم",
      links: [
        ...(decided && result
          ? [{
              to: `res-off:${val(o["Offer_ID"])}`,
              label: wait == null ? "نتیجه" : `نتیجه ${num(wait)} روز بعد`,
            }]
          : []),
        ...firstBuyAfter(byDate, productsOfInvoice, o["Product_ID"], o["Offer_Date"]),
      ],
      more: [
        ["Offer_ID", val(o["Offer_ID"])],
        ["محصول", val(o["Product_ID"])],
        ["قیمت پایه", money(o["Base_Price_per_unit"])],
        ["قیمت پیشنهادی", money(o["Offered_Price_per_unit"])],
        ["تخفیف", Number.isFinite(disc) ? `${(disc * 100).toFixed(1)}%` : "—"],
        ["نوع", val(o["Offer_Type"])],
        ["دلیل", val(o["Offer_Reason"])],
        ["نتیجه", result ? val(result) : "هنوز تصمیمی ثبت نشده"],
        ["تاریخ تصمیم", val(o["Decision_At"])],
      ],
    });

    // the answer, on the day it actually came
    if (decided && result) {
      const good = result === "قبول";
      push(o["Decision_At"], {
        id: `res-off:${val(o["Offer_ID"])}`,
        kind: "offer_result",
        head: `آفر ${val(o["Offer_ID"])} — ${result}`,
        body: `${val(o["Offer_Type"])} · ${val(o["Offer_Reason"])}`,
        rowTone: good ? "ok" : result === "رد" ? "risk" : "warn",
        chips: [
          ...(wait != null ? [{ text: `${num(wait)} روز پس از آفر`, tone: "warn" as Tone }] : []),
        ],
        tag: result,
        links: [{ to: `off:${val(o["Offer_ID"])}`, label: `آفر ${val(o["Offer_ID"])}` }],
        more: [
          ["Offer_ID", val(o["Offer_ID"])],
          ["نتیجه", result],
          ["تاریخ آفر", val(o["Offer_Date"])],
          ["تاریخ تصمیم", val(o["Decision_At"])],
          ["فاصله", wait == null ? "—" : `${num(wait)} روز`],
          ["محصول", val(o["Product_ID"])],
          ["قیمت پیشنهادی", money(o["Offered_Price_per_unit"])],
        ],
      });
    }
  }

  for (const r of d.crm) {
    // versions arrive newest first, so anything past the first is superseded
    const older = r.versions.slice(1);
    push(r.event_time, {
      id: `crm:${r.interaction_id}`,
      kind: "crm",
      head: val(r.interaction_type),
      body: val(r.summary_text),
      versions: older,
      chips: [
        ...(older.length > 0
          ? [{ text: `${num(older.length)} نسخه قبلی`, tone: "warn" as Tone }]
          : []),
        ...(r.next_action ? [{ text: `اقدام بعدی: ${val(r.next_action)}`, tone: "warn" as Tone }] : []),
      ],
      note: r.summary_text ? val(r.summary_text) : undefined,
      more: [
        ["Interaction_ID", r.interaction_id],
        ["نوع", val(r.interaction_type)],
        ["فروشنده", val(r.sales_rep_id)],
        ["محصول", val(r.product_id)],
        ["اقدام بعدی", val(r.next_action)],
        ["وضعیت رکورد", val(r.record_status)],
        ["تعداد نسخه", num(r.version_count)],
      ],
    });
  }

  for (const r of d.dev_requests) {
    const decidedAt = String(r["Decision_At"] ?? "").slice(0, 10);
    const openedAt = String(r["Created_At"] ?? "").slice(0, 10);
    const took = decidedAt && openedAt ? daysBetween(openedAt, decidedAt) : null;
    push(r["Created_At"], {
      id: `dev:${val(r["Request_ID"])}`,
      kind: "dev",
      head: `${val(r["Request_Type"])} — ${val(r["Product_ID"])}`,
      body: val(r["Requirement_Text"]),
      // Status only reaches its final value at Decision_At, a median 59 days on
      tag: decidedAt ? undefined : val(r["Status"]),
      links: decidedAt
        ? [{
            to: `res-dev:${val(r["Request_ID"])}`,
            label: took == null ? "تصمیم" : `تصمیم ${num(took)} روز بعد`,
          }]
        : [],
      note: r["Requirement_Text"] ? val(r["Requirement_Text"]) : undefined,
      more: [
        ["Request_ID", val(r["Request_ID"])],
        ["نوع", val(r["Request_Type"])],
        ["محصول", val(r["Product_ID"])],
        ["وضعیت", val(r["Status"])],
        ["واحد", val(r["Owner_Unit"])],
        ["تاریخ تصمیم", val(r["Decision_At"])],
      ],
    });

    if (decidedAt) {
      const rejected = String(r["Status"]) === "فنی رد";
      push(r["Decision_At"], {
        id: `res-dev:${val(r["Request_ID"])}`,
        kind: "dev_result",
        head: `${val(r["Request_ID"])} — ${val(r["Status"])}`,
        body: `${val(r["Request_Type"])} · ${val(r["Product_ID"])}`,
        rowTone: rejected ? "risk" : "ok",
        chips: took != null ? [{ text: `${num(took)} روز بررسی`, tone: "warn" }] : [],
        tag: val(r["Status"]),
        links: [{ to: `dev:${val(r["Request_ID"])}`, label: `درخواست ${val(r["Request_ID"])}` }],
        more: [
          ["Request_ID", val(r["Request_ID"])],
          ["وضعیت نهایی", val(r["Status"])],
          ["ثبت درخواست", val(r["Created_At"])],
          ["تاریخ تصمیم", val(r["Decision_At"])],
          ["طول بررسی", took == null ? "—" : `${num(took)} روز`],
          ["واحد", val(r["Owner_Unit"])],
          ["محصول", val(r["Product_ID"])],
        ],
      });
    }
  }

  for (const r of d.market_signals) {
    push(r["Report_Date"], {
      id: `sig:${val(r["Week_ID"])}`,
      kind: "signal",
      head: `${val(r["Customer_Signal"])} · رقیب ${val(r["Competitor"])}`,
      body: val(r["Market_Trend"]),
      chips: r["Demand_Change"] ? [{ text: val(r["Demand_Change"]), tone: "warn" }] : [],
      note: r["Analysis"] ? val(r["Analysis"]) : undefined,
      more: [
        ["Week_ID", val(r["Week_ID"])],
        ["رقیب", val(r["Competitor"])],
        ["سیگنال مشتری", val(r["Customer_Signal"])],
        ["شاخص قیمت", val(r["Price_Index"])],
        ["تغییر تقاضا", val(r["Demand_Change"])],
        ["روند بازار", val(r["Market_Trend"])],
      ],
    });
  }

  // Show changes in share of wallet, including moves to and from zero.
  const wallet = d.share_of_wallet
    .map((r) => {
      const month = String(r["Month_Key"] ?? "");
      const total = Number(r["Estimated_Total_Purchase"]);
      const mine = Number(r["Company_Purchase"]);
      const share = Number.isFinite(total) && total > 0 ? (mine / total) * 100 : null;
      return { month, share, raw: r };
    })
    .filter((x) => /^\d{4}-\d{2}$/.test(x.month) && x.share != null)
    .sort((a, b) => a.month.localeCompare(b.month));

  for (let i = 1; i < wallet.length; i++) {
    const now = wallet[i];
    const was = wallet[i - 1];
    const delta = now.share! - was.share!;
    if (Math.abs(delta) < 0.05) continue; // unchanged — including 0 -> 0
    const down = delta < 0;
    // mid-month: a Gregorian month-end lands in the *next* Jalali month, which
    // would file the row under a separator that disagrees with its own label
    push(`${now.month}-15`, {
      id: `sow:${now.month}`,
      kind: "sow",
      head: "سهم سبد",
      body: `رقیب اصلی ${val(now.raw["Main_Competitor"])}`,
      rowTone: down ? "risk" : "ok",
      chips: [
        { text: `${trim(was.share!)}% → ${trim(now.share!)}%`, tone: down ? "risk" : "ok", ltr: true },
      ],
      links: (invoicesByMonth.get(now.month) ?? []).map((iv) => ({
        to: `inv:${iv.invoice_no}`,
        label: `فاکتور همان ماه: ${iv.invoice_no}`,
      })),
      more: [
        ["ماه", val(now.month)],
        ["خرید از شرکت", money(now.raw["Company_Purchase"])],
        ["برآورد کل خرید", money(now.raw["Estimated_Total_Purchase"])],
        ["سهم این ماه", `${now.share!.toFixed(1)}%`],
        ["سهم ماه قبل", `${was.share!.toFixed(1)}% (${val(was.month)})`],
        ["تغییر", `${down ? "-" : "+"}${Math.abs(delta).toFixed(1)} واحد`],
        ["رقیب اصلی", val(now.raw["Main_Competitor"])],
        ["منبع برآورد", val(now.raw["Estimate_Source"])],
      ],
    });
  }

  out.push(
    ...buildContext(d.context ?? [], {
      invoiceOfLine,
      invoicesOfLot,
      complaintsByMonth,
      invoicesByMonth,
      productsOfInvoice,
    }),
  );
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Offers only carry a product and a date, so the honest link is "the first
 *  invoice for that product afterwards" — a fact about what happened next, not
 *  a claim that the offer caused it. Capped at 90 days or it means nothing. */
const OFFER_WINDOW_DAYS = 90;

function firstBuyAfter(
  byDate: ExploreInvoice[],
  productsOfInvoice: Map<string, Set<string>>,
  productId: unknown,
  offerDate: unknown,
): EvLink[] {
  const pid = String(productId ?? "");
  const from = String(offerDate ?? "").slice(0, 10);
  if (!pid || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return [];
  for (const i of byDate) {
    const on = String(i.invoice_date).slice(0, 10);
    if (on < from) continue;
    const gap = daysBetween(from, on);
    if (gap == null || gap > OFFER_WINDOW_DAYS) break;
    if (productsOfInvoice.get(i.invoice_no)?.has(pid)) {
      const when = gap === 0 ? "همان روز" : `${num(gap)} روز بعد`;
      return [{ to: `inv:${i.invoice_no}`, label: `خرید این محصول ${when}: ${i.invoice_no}` }];
    }
  }
  return [];
}

type HistoryIndex = {
  invoiceOfLine: Map<string, string>;
  invoicesOfLot: Map<string, string[]>;
  complaintsByMonth: Map<string, ExploreComplaint[]>;
  invoicesByMonth: Map<string, ExploreInvoice[]>;
  productsOfInvoice: Map<string, Set<string>>;
};

/** The branch lanes: plant and market rows that are not this customer's doing. */
function buildContext(rows: ContextEvent[], ix: HistoryIndex): Ev[] {
  const out: Ev[] = [];
  /** Every invoice this customer holds that carried the lot in question — a lot
   *  is routinely split across several, and the extra ones are unreachable by
   *  following any other link on the page. */
  const ours = (lineId: unknown, lotId: unknown): EvLink[] => {
    const direct = ix.invoiceOfLine.get(String(lineId ?? ""));
    const all = ix.invoicesOfLot.get(String(lotId ?? "")) ?? [];
    const ordered = direct ? [direct, ...all.filter((n) => n !== direct)] : all;
    return ordered.map((no, i) => ({
      to: `inv:${no}`,
      label: i === 0 ? `فاکتور خودِ این مشتری: ${no}` : `همین لات در فاکتور ${no}`,
    }));
  };
  // every lot the factory lane talks about, so QC and peer complaints on the
  // same lot can point at each other
  const onLot = new Map<string, EvLink[]>();
  for (const r of rows) {
    const lot = String(r["lot_id"] ?? "");
    if (!lot) continue;
    const link =
      r.kind === "qc_fail"
        ? { to: `qc:${val(r["record_id"])}`, label: `QC مردود همین لات` }
        : r.kind === "peer_complaint"
          ? { to: `peer:${val(r["complaint_id"])}:${lot}`, label: `شکایت ${val(r["peer_customer_id"])} روی همین لات` }
          : null;
    if (link) (onLot.get(lot) ?? onLot.set(lot, []).get(lot)!).push(link);
  }
  /** how far the lot spread through this customer's own paperwork */
  const spread = (invoices: number, one: string): Chip[] =>
    invoices > 1
      ? [{ text: `این لات در ${num(invoices)} فاکتور این مشتری`, tone: "risk" }]
      : invoices === 1
        ? [{ text: one, tone: "risk" }]
        : [];

  /** the other factory rows about this same lot, minus the row asking */
  const sameLot = (lotId: unknown, selfId: string): EvLink[] =>
    (onLot.get(String(lotId ?? "")) ?? []).filter((l) => l.to !== selfId);

  for (const r of rows) {
    if (r.kind === "qc_fail") {
      out.push({
        id: `qc:${val(r["record_id"])}`,
        date: r.date,
        kind: "qc_fail",
        head: `لات ${val(r["lot_id"])} در آزمایشگاه رد شد`,
        body: `محصول ${val(r["product_id"])}`,
        chips: spread(ours(r["sales_line_id"], r["lot_id"]).length, "این لات به این مشتری هم رفت"),
        tag: "رد",
        links: [
          ...ours(r["sales_line_id"], r["lot_id"]),
          ...sameLot(r["lot_id"], `qc:${val(r["record_id"])}`),
        ],
        more: [
          ["Lot_ID", val(r["lot_id"])],
          ["Quality_Record_ID", val(r["record_id"])],
          ["Sales_Line_ID", val(r["sales_line_id"])],
          ["محصول", val(r["product_id"])],
          ["تاریخ تولید", val(r["production_date"])],
          ["استحکام", val(r["tensile"])],
          ["ازدیاد طول", val(r["elongation"])],
          ["یکنواختی CV", val(r["evenness"])],
          ["تعداد نمونه", val(r["sample_count"])],
        ],
      });
    } else if (r.kind === "peer_complaint") {
      out.push({
        id: `peer:${val(r["complaint_id"])}:${val(r["lot_id"])}`,
        date: r.date,
        kind: "peer_complaint",
        head: val(r["title"]),
        body: `مشتری ${val(r["peer_customer_id"])} · لات ${val(r["lot_id"])}`,
        chips: spread(ours(null, r["lot_id"]).length, "همان لاتی که این مشتری گرفت"),
        tag: val(r["severity"]),
        links: [
          ...ours(null, r["lot_id"]),
          ...sameLot(r["lot_id"], `peer:${val(r["complaint_id"])}:${val(r["lot_id"])}`),
        ],
        note: r["text"] ? val(r["text"]) : undefined,
        more: [
          ["Complaint_ID", val(r["complaint_id"])],
          ["مشتری شاکی", val(r["peer_customer_id"])],
          ["Lot_ID", val(r["lot_id"])],
          ["محصول", val(r["product_id"])],
          ["شدت", val(r["severity"])],
          ["مقدار برگشتی", val(r["return_qty"])],
          ["نتیجه", val(r["result"])],
        ],
      });
    } else if (r.kind === "complaint_spike") {
      const count = Number(r["count"]) || 0;
      const median = Number(r["median"]) || 0;
      const times = median > 0 ? (count / median).toFixed(1) : null;
      out.push({
        id: `spike:${String(r["month"])}`,
        date: r.date,
        kind: "complaint_spike",
        head: `${num(count)} شکایت در کل کارخانه`,
        body: `ماه ${val(r["month"])}`,
        chips: [
          { text: times ? `${times}× ماه معمولی` : `میانه ${num(median)}`, tone: "warn" },
        ],
        links: (ix.complaintsByMonth.get(String(r["month"])) ?? []).map((c) => ({
          to: `cmp:${c.complaint_id}`,
          label: `شکایت این مشتری: ${val(c.title)}`,
        })),
        more: [
          ["ماه", val(r["month"])],
          ["شکایت این ماه", num(count)],
          ["میانه ماهانه", num(median)],
          ["نسبت", times ? `${times}×` : "—"],
        ],
      });
    } else if (r.kind === "market") {
      out.push({
        id: `mkt:${val(r["week_id"])}`,
        date: r.date,
        kind: "market",
        head: `${val(r["customer_signal"])} · ${val(r["competitor"])}`,
        body: `${val(r["product_market"])} · ${val(r["market_trend"])}`,
        chips: r["demand_change"] ? [{ text: `تقاضا ${val(r["demand_change"])}`, tone: "warn" }] : [],
        note: r["analysis"] ? val(r["analysis"]) : undefined,
        more: [
          ["Week_ID", val(r["week_id"])],
          ["بازار محصول", val(r["product_market"])],
          ["رقیب", val(r["competitor"])],
          ["سیگنال", val(r["customer_signal"])],
          ["شاخص قیمت", val(r["price_index"])],
          ["تغییر تقاضا", val(r["demand_change"])],
          ["روند", val(r["market_trend"])],
        ],
      });
    } else if (r.kind === "cost_jump") {
      const change = Number(r["change_pct"]) || 0;
      const up = change > 0;
      out.push({
        id: `cost:${val(r["product_id"])}:${String(r["month"])}`,
        date: r.date,
        kind: "cost_jump",
        head: `هزینه ${val(r["product_id"])} ${up ? "بالا رفت" : "پایین آمد"}`,
        body: `ماه ${val(r["month"])}`,
        chips: [
          { text: `${up ? "+" : ""}${(change * 100).toFixed(1)}%`, tone: up ? "risk" : "ok" },
          { text: `${money(r["prev_cost"])} → ${money(r["cost"])}`, ltr: true },
        ],
        links: (ix.invoicesByMonth.get(String(r["month"])) ?? [])
          .filter((i) => ix.productsOfInvoice.get(i.invoice_no)?.has(String(r["product_id"])))
          .map((i) => ({ to: `inv:${i.invoice_no}`, label: `فاکتور همان ماه: ${i.invoice_no}` })),
        more: [
          ["محصول", val(r["product_id"])],
          ["ماه", val(r["month"])],
          ["هزینه قبلی", money(r["prev_cost"])],
          ["هزینه جدید", money(r["cost"])],
          ["تغییر", `${(change * 100).toFixed(1)}%`],
        ],
      });
    }
  }
  return out;
}

const HT_PAGE = 60;

/* ── silences ─────────────────────────────────────────────────────── */
/* A stretch with no contact at all. The threshold is relative, because these
   customers are dense: across the whole book the median interval between two
   touchpoints is 7 days and even the slowest customer averages 32, so an
   absolute cut-off would flag normal cadence for nobody and miss nothing. The
   guards below are the ones that mattered when the rule was tested against the
   workbook — thin histories produce a meaningless "rhythm". */
const GAP_MIN_DAYS = 90;      // never call anything shorter a silence
const GAP_MULTIPLE = 3;       // and it must be this many times their own rhythm
const GAP_MIN_EVENTS = 12;    // fewer touchpoints than this and a median is noise
const GAP_MIN_SPAN = 365;     // and their history has to be long enough to have one

/** kinds that count as the customer touching us — the same set the rule was
 *  measured on. Our own follow-ups (resolutions, decisions) are not contact. */
const TOUCH: EvKind[] = ["sale", "pay", "bounce", "complaint", "crm", "offer", "dev"];

type Gap = { start: string; end: string; days: number; rhythm: number };

function findGaps(events: Ev[]): Gap[] {
  const days = [...new Set(events.filter((e) => TOUCH.includes(e.kind)).map((e) => e.date))].sort();
  if (days.length < GAP_MIN_EVENTS) return [];
  const span = daysBetween(days[0], days[days.length - 1]);
  if (span == null || span < GAP_MIN_SPAN) return [];

  const diffs: number[] = [];
  for (let i = 1; i < days.length; i++) diffs.push(daysBetween(days[i - 1], days[i]) ?? 0);
  const sorted = [...diffs].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const rhythm = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (rhythm <= 0) return []; // no rhythm to be unusual against

  const out: Gap[] = [];
  for (let i = 1; i < days.length; i++) {
    const d = diffs[i - 1];
    if (d > GAP_MIN_DAYS && d > rhythm * GAP_MULTIPLE) {
      out.push({ start: days[i - 1], end: days[i], days: d, rhythm });
    }
  }
  // newest first, to walk alongside the rendered stream
  return out.sort((a, b) => b.start.localeCompare(a.start));
}

// the two markers are jump targets too, so they need anchors like any row
const MARK_START = "mark:start";
const MARK_END = "mark:end";

/** One row of the graph. Lane decides which rail its dot sits on. */
function EvRow({
  ev,
  id,
  open,
  flash,
  onOpen,
  onJump,
  onInvoice,
}: {
  ev: Ev;
  id: string;
  open: boolean;
  flash: boolean;
  onOpen: (id: string | null) => void;
  onJump: (to: string) => void;
  onInvoice: (inv: ExploreInvoice) => void;
}) {
  const lane = EV_META[ev.kind].lane;
  return (
    <li
      data-ev={ev.id}
      className={`xp-ht-item ${ev.kind} lane-${lane}${ev.rowTone ? ` tone-${ev.rowTone}` : ""}${open ? " open" : ""}${flash ? " flash" : ""}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => onOpen(open ? null : id)}
    >
      {lane !== "main" && <i className={`xp-ht-link is-${lane}`} aria-hidden="true" />}
      <span className="xp-ht-dot" aria-hidden="true">{EV_META[ev.kind].icon}</span>
      <span className="xp-ht-date mono">{jalali(ev.date)}</span>
      <span className="xp-ht-text">
        <b>{ev.head}</b>
        {(ev.body || ev.chips?.length || ev.links?.length) && (
          <span className="xp-ht-sub">
            {ev.body}
            {ev.chips?.map((c, ci) => (
              <b
                key={ci}
                dir={c.ltr ? "ltr" : undefined}
                className={`xp-ht-chip${c.tone ? ` ${c.tone}` : ""}`}
              >
                {c.text}
              </b>
            ))}
            {ev.links?.slice(0, 2).map((l) => (
              <button
                key={l.to}
                type="button"
                className="xp-ht-jump"
                title="پرش به این رویداد"
                onClick={(e) => {
                  e.stopPropagation();
                  onJump(l.to);
                }}
              >
                ↪ {l.label}
              </button>
            ))}
            {/* a plain span, so the click falls through and opens the panel */}
            {ev.links && ev.links.length > 2 && (
              <span className="xp-ht-jump is-more">+{num(ev.links.length - 2)} مورد دیگر</span>
            )}
          </span>
        )}
        {ev.bar != null && (
          <span
            className="xp-ht-bar"
            title={`${(ev.bar * 100).toFixed(0)}% ${ev.barLabel ?? ""}`}
            aria-hidden="true"
          >
            <i style={{ inlineSize: `${ev.bar * 100}%` }} />
          </span>
        )}
      </span>
      {ev.tag && <span className="xp-ht-tag">{ev.tag}</span>}
      {ev.more && <span className="xp-ht-info" aria-hidden="true" title="جزئیات بیشتر" />}
      {open && ev.more && (
        <div className="xp-ht-pop" onClick={(e) => e.stopPropagation()}>
          <div className="xp-ht-pop-head">
            <span>{EV_META[ev.kind].icon} {EV_META[ev.kind].label}</span>
            <span className="mono">{jalali(ev.date)}</span>
          </div>
          <dl className="xp-ht-pop-rows">
            {ev.more.map(([k, v]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </Fragment>
            ))}
          </dl>
          {ev.invoice && (
            <button
              type="button"
              className="xp-ht-pop-open"
              onClick={() => onInvoice(ev.invoice!)}
            >
              🧾 اقلام فاکتور — {num(ev.invoice.lines.length)} خط فروش
            </button>
          )}
          {ev.versions && ev.versions.length > 0 && (
            <div className="xp-ht-pop-vers">
              <b>نسخه‌های قبلی ({num(ev.versions.length)})</b>
              {ev.versions.map((v, vi) => (
                <div key={vi} className="xp-ht-ver">
                  <span className="xp-ht-ver-head">
                    <span className="mono">نسخه {val(v["Record_Version"])}</span>
                    <span>{val(v["Record_Status"])}</span>
                    <span className="mono">{val(v["Updated_At"] ?? v["Event_Time"])}</span>
                  </span>
                  <p>{val(v["Summary_Text"])}</p>
                  {v["Next_Action"] ? <p className="xp-note">اقدام بعدی: {val(v["Next_Action"])}</p> : null}
                </div>
              ))}
            </div>
          )}
          {ev.links && ev.links.length > 0 && (
            <div className="xp-ht-pop-links">
              <b>رویدادهای مرتبط</b>
              {ev.links.map((l) => (
                <button key={l.to} type="button" className="xp-ht-jump" onClick={() => onJump(l.to)}>
                  ↪ {l.label}
                </button>
              ))}
            </div>
          )}
          {ev.note && <p className="xp-ht-pop-note">{ev.note}</p>}
        </div>
      )}
    </li>
  );
}

/** The graph itself: three rails, months as separators, newest first. */
const EvStream = forwardRef<HTMLOListElement, {
  events: Ev[];
  /** Relationship_Start_Date — drawn as the green marker the history grows from */
  start?: string | null;
  /** newest event across the *unfiltered* history — where the record stops */
  end?: string | null;
  /** Customer_Status: an explicitly inactive customer gets the red marker */
  idle?: boolean;
  /** stretches with no contact, newest first */
  gaps?: Gap[];
  /** whether `events` is the whole filtered set, or a paged slice of it */
  complete: boolean;
  open: string | null;
  flash: string | null;
  onOpen: (id: string | null) => void;
  onJump: (to: string) => void;
  onInvoice: (inv: ExploreInvoice) => void;
}>(function EvStream(
  { events, start, end, idle, gaps, complete, open, flash, onOpen, onJump, onInvoice },
  ref,
) {
  // group consecutive events by Jalali month, since that is what the row shows
  const groups: { month: string; label: string; items: [Ev, string][] }[] = [];
  events.forEach((e, i) => {
    const m = jalaliMonth(e.date);
    if (groups.length === 0 || groups[groups.length - 1].month !== m) {
      groups.push({ month: m, label: jalaliMonthName(e.date), items: [] });
    }
    groups[groups.length - 1].items.push([e, `${e.id}#${i}`]);
  });

  // The marker goes between the last event on or after the start date and the
  // first one before it — by exact date, not by month, because a month often
  // straddles it. If nothing is older it belongs at the true end of the stream,
  // which only exists when `complete`; under a paged slice it would be a lie.
  const from = start ? start.slice(0, 10) : null;
  let atGroup = -1;
  let atItem = -1;
  let older = 0;
  if (from) {
    for (let gi = 0; gi < groups.length && atGroup < 0; gi++) {
      for (let ii = 0; ii < groups[gi].items.length; ii++) {
        if (groups[gi].items[ii][0].date < from) {
          atGroup = gi;
          atItem = ii;
          break;
        }
      }
    }
    if (atGroup >= 0) {
      older = groups.slice(atGroup).reduce((n, g) => n + g.items.length, 0) - atItem;
    }
  }
  const span = from && end ? spanText(from, end) : null;
  const endMarker = end && (
    <li
      data-ev={MARK_END}
      className={`xp-ht-month is-mark is-end${idle ? " is-idle" : ""}${flash === MARK_END ? " flash" : ""}`}
    >
      <span className="xp-ht-month-label">
        <b>{idle ? "⛔ پایان همکاری" : "⏳ آخرین فعالیت"}</b>
        <span className="mono">{jalali(end)}</span>
        {span && <span>{span} همکاری</span>}
      </span>
    </li>
  );

  const marker = from && (
    <li
      data-ev={MARK_START}
      className={`xp-ht-month is-mark is-start${flash === MARK_START ? " flash" : ""}`}
    >
      <span className="xp-ht-month-label">
        <b>🌱 آغاز همکاری</b>
        <span className="mono">{jalali(from)}</span>
        {/* the workbook's start date can post-date real activity — say so */}
        {older > 0 && <span>{num(older)} رویداد پیش از این تاریخ ثبت شده</span>}
      </span>
    </li>
  );

  // Rows run newest -> oldest and gaps are sorted to match, so one pointer walks
  // both. The marker goes at the *top* of the silence — directly under the
  // touchpoint that ended it — so it explains the jump the reader just made.
  // Plant and market rows still appear below it: those lanes kept producing
  // while the customer said nothing, which is the whole point of the label.
  const pending = [...(gaps ?? [])];
  const gapBefore = (date: string) => {
    const out: Gap[] = [];
    while (pending.length && date < pending[0].end) out.push(pending.shift()!);
    return out;
  };
  const gapMark = (g: Gap) => (
    <li key={`gap-${g.start}`} className="xp-ht-month is-mark is-gap">
      <span className="xp-ht-month-label">
        <b>🔇 {num(g.days)} روز سکوت مشتری</b>
        <span>معمولاً هر {num(g.rhythm, 1)} روز تماس داشت</span>
      </span>
    </li>
  );

  return (
    <ol className="xp-ht" ref={ref}>
      <i className="xp-ht-rail is-plant" aria-hidden="true" />
      <i className="xp-ht-rail is-main" aria-hidden="true" />
      <i className="xp-ht-rail is-market" aria-hidden="true" />
      {endMarker}
      {groups.map((g, gi) => (
        <Fragment key={g.month}>
          <li className="xp-ht-month">
            <span className="xp-ht-month-label">
              <b>{g.label}</b>
              <span>{num(g.items.length)} رویداد</span>
            </span>
          </li>
          {g.items.map(([e, key], ii) => (
            <Fragment key={key}>
              {gapBefore(e.date).map(gapMark)}
              {gi === atGroup && ii === atItem && marker}
              <EvRow
                ev={e}
                id={key}
                open={open === key}
                flash={flash === e.id}
                onOpen={onOpen}
                onJump={onJump}
                onInvoice={onInvoice}
              />
            </Fragment>
          ))}
        </Fragment>
      ))}
      {atGroup < 0 && complete && marker}
    </ol>
  );
});

/** Scroll a row into view inside `root`. False when it is not rendered yet. */
function scrollToRow(root: HTMLElement | null, to: string): boolean {
  const el = root?.querySelector<HTMLElement>(`[data-ev="${CSS.escape(to)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}

/** Shared jump behaviour: scroll there, then highlight it for a moment.
 *  The highlight is state, not a class — React owns these rows and would wipe
 *  an imperatively added one on the next render. Set synchronously, so it also
 *  works where requestAnimationFrame is throttled (a hidden or background tab). */
function useFlash() {
  const [flash, setFlash] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // stable, so callers can list it as an effect dependency without re-running
  const fire = useCallback((to: string) => {
    window.clearTimeout(timer.current);
    setFlash(to);
    timer.current = window.setTimeout(() => setFlash(null), 1600);
  }, []);
  return { flash, fire };
}

/** Vertical, colour-coded, three-lane stream of everything that ever happened. */
function HistoryTimeline({
  events,
  start,
  status,
  complaintById,
}: {
  events: Ev[];
  start?: string | null;
  status?: string | null;
  complaintById: Map<string, ExploreComplaint>;
}) {
  const [shown, setShown] = useState(HT_PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [off, setOff] = useState<Set<EvKind>>(new Set());
  const [full, setFull] = useState(false);
  const closeFull = useCallback(() => setFull(false), []);
  const [invoice, setInvoice] = useState<ExploreInvoice | null>(null);
  const closeInvoice = useCallback(() => setInvoice(null), []);
  const stream = useRef<HTMLOListElement>(null);
  const pending = useRef<string | null>(null);
  const { flash, fire } = useFlash();

  // any click that isn't on an open row closes the popover; Esc does too
  useEffect(() => {
    if (open == null) return;
    const away = () => setOpen(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const counts = useMemo(() => {
    const c = new Map<EvKind, number>();
    for (const e of events) c.set(e.kind, (c.get(e.kind) ?? 0) + 1);
    return c;
  }, [events]);
  const kept = useMemo(() => events.filter((e) => !off.has(e.kind)), [events, off]);
  // from the whole history, not the filtered view — hiding a kind must not
  // move where this customer's record actually stops
  const end = events[0]?.date ?? null;
  const idle = status === "غیرفعال";
  // from the whole history: hiding a kind must not invent or erase a silence
  const gaps = useMemo(() => findGaps(events), [events]);

  // a link can point past the paging cut-off — render that far, then scroll
  function jump(to: string) {
    setOpen(null);
    if (scrollToRow(stream.current, to)) {
      fire(to);
      return;
    }
    if (to === MARK_START) {
      // it only draws once the whole stream is on screen, so get there first
      pending.current = to;
      setShown(kept.length);
      return;
    }
    const idx = kept.findIndex((e) => e.id === to);
    if (idx < 0) return;
    pending.current = to;
    setShown((n) => Math.max(n, idx + 20));
  }

  useEffect(() => {
    if (!pending.current) return;
    const to = pending.current;
    pending.current = null;
    if (scrollToRow(stream.current, to)) fire(to);
  }, [shown, fire]);

  function toggle(k: EvKind) {
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
    setOpen(null);
  }

  // a function, not a node: the modal renders the same legend but must scroll
  // its own stream, not the one behind it
  const legend = (onJump: (to: string) => void) => (
    <div className="xp-ht-legend">
      {(["main", "plant", "market"] as Lane[]).map((lane) => {
        const kinds = EV_ORDER.filter((k) => EV_META[k].lane === lane && counts.has(k));
        if (kinds.length === 0) return null;
        return (
          <span key={lane} className={`xp-ht-lane-group is-${lane}`}>
            <b className="xp-ht-lane-name">{LANE_LABEL[lane]}</b>
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                className={`xp-ht-key ${k}${off.has(k) ? " off" : ""}`}
                onClick={() => toggle(k)}
                aria-pressed={!off.has(k)}
                title="نمایش / پنهان کردن"
              >
                <i />
                {EV_META[k].icon} {EV_META[k].label}
                <b>{num(counts.get(k) ?? 0)}</b>
              </button>
            ))}
          </span>
        );
      })}
      {(start || end) && (
        <span className="xp-ht-lane-group is-marks">
          <b className="xp-ht-lane-name">🔖 پرش</b>
          {end && (
            <button
              type="button"
              className={`xp-ht-key is-mark is-end${idle ? " is-idle" : ""}`}
              onClick={() => onJump(MARK_END)}
              title={`پرش به ${jalali(end)}`}
            >
              {idle ? "⛔ پایان همکاری" : "⏳ آخرین فعالیت"}
            </button>
          )}
          {start && (
            <button
              type="button"
              className="xp-ht-key is-mark is-start"
              onClick={() => onJump(MARK_START)}
              title={`پرش به ${jalali(start)}`}
            >
              🌱 آغاز همکاری
            </button>
          )}
        </span>
      )}
    </div>
  );

  return (
    <>
      {legend(jump)}
      <div className="xp-ht-bar-row">
        <span className="xp-ht-hint">
          خط وسط این مشتری است · شاخه‌ها اتفاق‌های کارخانه و بازار · روی هر ردیف بزنید
        </span>
        <button
          type="button"
          className="xp-ht-full"
          onClick={() => {
            // requestFullscreen needs the click itself, so ask before mounting
            document.documentElement.requestFullscreen?.().catch(() => {});
            setFull(true);
          }}
        >
          ⛶ تمام‌صفحه
        </button>
      </div>
      <EvStream
        ref={stream}
        events={kept.slice(0, shown)}
        start={start}
        end={end}
        idle={idle}
        gaps={gaps}
        complete={kept.length <= shown}
        open={open}
        flash={flash}
        onOpen={setOpen}
        onJump={jump}
        onInvoice={setInvoice}
      />
      {kept.length > shown && (
        <button type="button" className="xp-more" onClick={() => setShown((n) => n + HT_PAGE * 4)}>
          نمایش بیشتر — {num(kept.length - shown)} رویداد باقی‌مانده
        </button>
      )}
      {full && (
        <TimelineModal
          events={kept}
          start={start}
          end={end}
          idle={idle}
          gaps={gaps}
          legend={legend}
          onInvoice={setInvoice}
          paused={invoice != null}
          onClose={closeFull}
        />
      )}
      {invoice && (
        <InvoiceModal inv={invoice} complaintById={complaintById} onClose={closeInvoice} />
      )}
    </>
  );
}

/** Full line-item view of one invoice, stacked over whatever opened it. */
function InvoiceModal({
  inv,
  complaintById,
  onClose,
}: {
  inv: ExploreInvoice;
  complaintById: Map<string, ExploreComplaint>;
  onClose: () => void;
}) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && latest.current();
    document.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div className="xp-inv-modal" onPointerDown={onClose}>
      <div className="xp-inv-sheet" onPointerDown={(e) => e.stopPropagation()}>
        <header className="xp-ht-sheet-head">
          <h3>🧾 فاکتور <span className="mono">{inv.invoice_no}</span></h3>
          <span className="xp-ht-sheet-count mono">{jalali(inv.invoice_date)}</span>
          <Badge tone={PAY_TONE[inv.payment_status]}>{PAY_LABEL[inv.payment_status]}</Badge>
          <button type="button" className="xp-ht-close" onClick={onClose} aria-label="بستن">
            ✕
          </button>
        </header>
        <div className="xp-inv-body">
          <InvoiceDetail inv={inv} complaintById={complaintById} />
        </div>
      </div>
    </div>
  );
}

const ZOOM_MIN = 0.6;
const ZOOM_MAX = 2.4;

/** Full-screen graph: every event, ctrl+wheel to zoom, plain wheel to scroll. */
function TimelineModal({
  events,
  start,
  end,
  idle,
  gaps,
  legend,
  onInvoice,
  paused,
  onClose,
}: {
  events: Ev[];
  start?: string | null;
  end?: string | null;
  idle?: boolean;
  gaps?: Gap[];
  legend: (onJump: (to: string) => void) => ReactNode;
  onInvoice: (inv: ExploreInvoice) => void;
  /** an invoice sheet is stacked on top — let it own Esc and the backdrop */
  paused?: boolean;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const stream = useRef<HTMLOListElement>(null);
  const { flash, fire } = useFlash();

  // These run once, for the sheet's whole life. They must NOT depend on props
  // or state: the cleanup exits the browser's fullscreen, so re-running it on
  // every render would drop out of fullscreen the moment you touch a filter.
  // The listeners read the current values through refs instead.
  const latest = useRef({ open, onClose, paused });
  latest.current = { open, onClose, paused };

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const { open: isOpen, onClose: close, paused: stacked } = latest.current;
      if (stacked) return;
      if (isOpen) setOpen(null);
      else close();
    };
    document.addEventListener("keydown", esc);
    // React attaches wheel passively, so preventDefault needs a native listener
    const el = scroll.current;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z - e.deltaY * 0.0015)));
    };
    el?.addEventListener("wheel", wheel, { passive: false });
    // the page behind must not scroll while the modal owns the screen
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Esc in native fullscreen is swallowed by the browser, so close on exit too
    const leave = () => {
      if (!document.fullscreenElement) latest.current.onClose();
    };
    document.addEventListener("fullscreenchange", leave);
    return () => {
      document.removeEventListener("keydown", esc);
      document.removeEventListener("fullscreenchange", leave);
      el?.removeEventListener("wheel", wheel);
      document.body.style.overflow = prev;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  function jump(to: string) {
    setOpen(null);
    if (scrollToRow(stream.current, to)) fire(to);
  }

  return (
    <div className="xp-ht-modal" onPointerDown={() => !paused && onClose()}>
      {/* rows stop their own pointerdown, so anything else in here is "outside" */}
      <div
        className="xp-ht-sheet"
        onPointerDown={(e) => {
          e.stopPropagation();
          setOpen(null);
        }}
      >
        <header className="xp-ht-sheet-head">
          <h3>🕘 تایم‌لاین کامل</h3>
          <span className="xp-ht-sheet-count">{num(events.length)} رویداد</span>
          <div className="xp-ht-zoom">
            <button type="button" onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - 0.2))} aria-label="کوچک‌نمایی">−</button>
            <span className="mono">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + 0.2))} aria-label="بزرگ‌نمایی">+</button>
            <button type="button" onClick={() => setZoom(1)} className="xp-ht-zoom-reset">۱۰۰٪</button>
          </div>
          <button type="button" className="xp-ht-close" onClick={onClose} aria-label="بستن">✕</button>
        </header>
        <div className="xp-ht-sheet-legend">{legend(jump)}</div>
        <div className="xp-ht-sheet-body" ref={scroll}>
          <div style={{ zoom }}>
            <EvStream
              ref={stream}
              events={events}
              start={start}
              end={end}
              idle={idle}
              gaps={gaps}
              complete
              open={open}
              flash={flash}
              onOpen={setOpen}
              onJump={jump}
              onInvoice={onInvoice}
            />
          </div>
        </div>
        <footer className="xp-ht-sheet-foot">
          Ctrl + چرخ ماوس برای زوم · ↪ روی هر ردیف برای پرش به رویداد مرتبط · Esc برای بستن
        </footer>
      </div>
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
        <span>{jalaliMonth(monthly[0]?.month)}</span>
        <span>{jalaliMonth(monthly[monthly.length - 1]?.month)}</span>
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

function OfferRecoPanel({ id, onProgress }: { id: string; onProgress: (active: boolean) => void }) {
  const [reco, setReco] = useState<OfferReco | null>(null);
  useEffect(() => {
    let live = true;
    setReco(null);
    onProgress(true);
    fetchOfferReco(id)
      .then((value) => live && setReco(value))
      .catch(() => live && setReco(null))
      .finally(() => live && onProgress(false));
    return () => {
      live = false;
      onProgress(false);
    };
  }, [id, onProgress]);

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

/**
 * The R / FM cut each segment stands on, mirroring `_segment` in
 * backend/metrics.py. The server owns the label; this only spells out the
 * threshold that label implies, so the badge stops being a black box.
 */
const SEG_RULE: Record<string, string> = {
  "طلایی": "تازگی 4+ و میانگین بسامد/ارزش 4+",
  "وفادار": "تازگی 3+ و میانگین بسامد/ارزش 3+",
  "امیدبخش": "تازگی 4+ ولی بسامد/ارزش هنوز پایین‌تر",
  "در خطر ریزش (باارزش)": "تازگی 2 یا کمتر، ولی بسامد/ارزش 4+",
  "راکد": "تازگی 2 یا کمتر و بسامد/ارزش 2 یا کمتر",
  "نیازمند توجه": "در هیچ‌کدام از بازه‌های بالا نمی‌افتد",
};

/**
 * One customer value against its segment median, as a bullet bar. The median
 * sits at the midpoint of the track, so the fill reads directly as a multiple
 * of it. `up` says which way is good — delay and complaints have to read red
 * when they run high, not green.
 */
function Compare({
  label,
  value,
  median,
  fmt,
  up,
}: {
  label: string;
  value: number | null | undefined;
  median: number | null | undefined;
  fmt: (v: number | null | undefined) => string;
  up: boolean;
}) {
  // A zero median is not "unknown". A customer with complaints where the median
  // customer has none is the sharpest signal on the page — it must not render as
  // a blank neutral track, which is what dividing by zero used to give.
  const ratio =
    value == null || median == null
      ? null
      : median === 0
        ? value === 0
          ? 1
          : Infinity
        : value / median;
  const better = ratio == null ? null : up ? ratio >= 1 : ratio <= 1;
  const fill = ratio == null ? 0 : Math.min(1, Math.max(0, ratio / 2)) * 100;
  const tone = better == null ? "" : better ? " is-good" : " is-bad";
  const rel =
    ratio == null
      ? null
      : !Number.isFinite(ratio)
        ? "میانه صفر است"
        : ratio >= 1
          ? `${trim(ratio)}× میانه`
          : `${pct(ratio, 0)} میانه`;
  return (
    <div className="xp-cmp">
      <div className="xp-cmp-head">
        <span className="xp-cmp-label">{label}</span>
        <span className={`xp-cmp-val${tone}`}>{fmt(value)}</span>
      </div>
      <div
        className="xp-cmp-track"
        role="img"
        aria-label={`${fmt(value)} در برابر میانه ${fmt(median)}`}
      >
        <i className={`xp-cmp-fill${tone}`} style={{ width: `${fill}%` }} />
        <span className="xp-cmp-tick" />
      </div>
      <span className="xp-cmp-foot">
        <span>میانه سگمنت {fmt(median)}</span>
        {rel && <b className={tone.trim()}>{rel}</b>}
      </span>
    </div>
  );
}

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

      {seg && (
        <p className="xp-seg-why">
          <b>چرا {seg}؟</b> تازگی <b>{num(m.rfm.r_score)}</b> و میانگین بسامد/ارزش{" "}
          <b>{trim(((m.rfm.f_score ?? 0) + (m.rfm.m_score ?? 0)) / 2)}</b> از 5 —{" "}
          {SEG_RULE[seg] ?? "قاعده‌ی این سگمنت ثبت نشده"}. هر سه امتیاز پنجک نسبی بین
          همه‌ی مشتریان‌اند، نه آستانه‌ی مطلق.
        </p>
      )}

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

      </div>

      {b && (
        <div className="xp-cmps">
          <h3 className="xp-cmps-title">
            در برابر میانه سگمنت {b.segment}
            <span>سبز = بهتر از میانه · نقطه‌ی وسط خط، خودِ میانه است</span>
          </h3>
          <div className="xp-cmp-grid">
            <Compare label="حاشیه سود" value={m.value.margin_pct} median={b.margin_pct_median} fmt={(v) => pct(v)} up />
            <Compare label="میانگین فاکتور (AOV)" value={m.value.aov} median={b.aov_median} fmt={(v) => num(v)} up />
            <Compare label="سهم سبد میانگین" value={m.market.sow_avg_pct} median={b.sow_avg_median} fmt={(v) => pct(v)} up />
            <Compare
              label="تأخیر وصول"
              value={m.payment.avg_delay_days}
              median={b.avg_delay_median}
              fmt={(v) => (v == null ? "—" : `${num(v, 1)} روز`)}
              up={false}
            />
            <Compare
              label="شکایت در ۱۰۰ فاکتور"
              value={m.quality.complaints_per_100_inv}
              median={b.complaints_per_100_median}
              fmt={(v) => num(v, 1)}
              up={false}
            />
          </div>
        </div>
      )}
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
  const [progressJobs, setProgressJobs] = useState<ProgressJobs>({});

  const reportProgress = useCallback((task: ProgressTask, active: boolean) => {
    setProgressJobs((current) => {
      const job = current[task];
      if (active) {
        return {
          ...current,
          [task]: job ? { ...job, count: job.count + 1 } : { startedAt: Date.now(), count: 1 },
        };
      }
      if (job == null) return current;
      if (job.count > 1) return { ...current, [task]: { ...job, count: job.count - 1 } };
      const next = { ...current };
      delete next[task];
      return next;
    });
  }, []);
  const reportRecommenderProgress = useCallback(
    (active: boolean) => reportProgress("recommender", active),
    [reportProgress],
  );
  const reportCustomerAgentProgress = useCallback(
    (active: boolean) => reportProgress("customerAgent", active),
    [reportProgress],
  );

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

  const history = useMemo(() => (data ? buildHistory(data) : []), [data]);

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
      <AgentProgress jobs={progressJobs} />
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

      {/* sits under the scrubber because the scrubber is what "now" means to it */}
      <CustomerAgent
        customerId={id}
        asOf={asOf}
        onProgress={reportCustomerAgentProgress}
        churnFlag={Boolean(data.metrics?.rfm?.churn_flag)}
        openComplaints={t.complaints_open}
        outstanding={t.outstanding}
        qcFail={t.qc_fail}
      />

      <Section
        title="🕘 تایم‌لاین کامل"
        sub="سه خط موازی: این مشتری، کارخانه، بازار — از تازه‌ترین به قدیمی‌ترین"
        count={history.length}
        defaultOpen
      >
        <HistoryTimeline
          events={history}
          start={c["Relationship_Start_Date"] as string | null}
          status={c["Customer_Status"] as string | null}
          complaintById={complaintById}
        />
      </Section>

      {data.metrics && <MetricsPanel m={data.metrics} monthly={data.monthly ?? []} />}

      <OfferRecoPanel id={id} onProgress={reportRecommenderProgress} />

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
