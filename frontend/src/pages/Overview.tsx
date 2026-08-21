import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fetchActions, type ActionsPayload, type ActionRow } from "../api";
import { num, pctFrac, jalali } from "../format";
import { useAsOf } from "../AsOfContext";
import "./Overview.css";

/** Silence band -> tone. Past 90 days the collection record stops appearing. */
function bandTone(days: number): "risk" | "warn" | "ok" {
  if (days > 90) return "risk";
  if (days > 30) return "warn";
  return "ok";
}

function Row({ r, open, onToggle }: { r: ActionRow; open: boolean; onToggle: () => void }) {
  const nav = useNavigate();
  const tone = bandTone(r.days_silent);
  return (
    <>
      <tr className="clickable" onClick={onToggle} tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
        aria-expanded={open} aria-label={`اقدام ${r.rank} برای ${r.customer_id}`}>
        <td className="num rank">{r.rank}</td>
        <td className="mono">{r.customer_id}</td>
        <td className="num strong">{num(r.ev_at_risk)}</td>
        <td className="num" data-hide="mobile">{num(r.revenue_12m)}</td>
        <td className="num"><span className={`chip ${tone}`}>{pctFrac(r.p_churn)}</span></td>
        <td className="num" data-hide="mobile">{r.days_silent}</td>
        <td className="num" data-hide="mobile">{r.orders_12m}</td>
        <td className="flags">
          {r.unreconciled_invoices > 0 && <span className="flag" title="فاکتور بدون رکورد وصول">🧾 {r.unreconciled_invoices}</span>}
          {r.open_complaints > 0 && <span className="flag" title="شکایت باز">🔧 {r.open_complaints}</span>}
        </td>
        <td className="chev">{open ? "▲" : "▼"}</td>
      </tr>
      {open && (
        <tr className="why-row">
          <td colSpan={9}>
            <ul className="why">{r.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
            <div className="why-actions">
              <button type="button" onClick={(e) => { e.stopPropagation(); nav(`/explore/${encodeURIComponent(r.customer_id)}`); }}>
                خط زمانی و مدارک
              </button>
              <button type="button" className="ghost" onClick={(e) => { e.stopPropagation(); nav(`/customers/${encodeURIComponent(r.customer_id)}`); }}>
                پرونده مشتری
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function OverviewPage() {
  const [data, setData] = useState<ActionsPayload | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { asOf } = useAsOf();

  useEffect(() => {
    let on = true;
    setData(null); setErr(false);
    fetchActions(asOf).then((d) => { if (on) setData(d); }).catch(() => { if (on) setErr(true); });
    return () => { on = false; };
  }, [asOf]);

  if (err) return <p className="err">خطا در بارگذاری</p>;
  if (!data) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  const s = data.summary;

  return (
    <>
      <div className="page-header">
        <h1>اقدام‌های امروز</h1>
        <span className="as-of">{jalali(data.as_of)}</span>
      </div>

      <div className="kpi-row">
        <div className="kpi">
          <span className="kpi-label">ارزش در معرض خطر</span>
          <strong className="kpi-value">{num(s.ev_at_risk_total)}</strong>
          <span className="kpi-note">در {s.shown} حساب</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">حساب‌های بررسی‌شده</span>
          <strong className="kpi-value">{s.pool}</strong>
          <span className="kpi-note">{s.eligible} بالای آستانه {pctFrac(s.risk_floor)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">نیازمند مغایرت‌گیری</span>
          <strong className="kpi-value">{s.recon_accounts}</strong>
          <span className="kpi-note">{s.recon_invoices} فاکتور — واحد مالی</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">شکایت باز</span>
          <strong className="kpi-value">{s.complaints_open}</strong>
          <span className="kpi-note">{s.complaints_high} با شدت زیاد</span>
        </div>
      </div>

      <div className="section-label risk"><h2>ده حساب اول — به ترتیب ارزش در معرض خطر</h2></div>
      <div className="table-wrap">
        <table className="data actions">
          <thead>
            <tr>
              <th className="rank">#</th>
              <th>Customer_ID</th>
              <th className="num">ارزش در خطر</th>
              <th className="num" data-hide="mobile">درآمد ۱۲ماه</th>
              <th className="num">احتمال ریزش</th>
              <th className="num" data-hide="mobile">روز سکوت</th>
              <th className="num" data-hide="mobile">فاکتور</th>
              <th>نشانه</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.actions.map((r) => (
              <Row key={r.customer_id} r={r} open={open === r.customer_id}
                onToggle={() => setOpen(open === r.customer_id ? null : r.customer_id)} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="method">
        رتبه‌بندی بر اساس <strong>درآمد ۱۲ماه × احتمال ریزش</strong>، با حذف حساب‌های زیر {pctFrac(s.risk_floor)}.
        احتمال ریزش از جدول کالیبراسیون (روز سکوت × تعداد فاکتور) می‌آید با وزن‌های نمونه.
        وزن‌های این نمونه فرضی‌اند.
        <Link to="/explore/backtest">نتایج آزمون</Link>
      </p>

      <div className="split-lists">
        <section className="panel">
          <div className="panel-header">
            <h2>🧾 مغایرت‌گیری — واحد مالی</h2>
            <span className="count">{data.reconciliation.length}</span>
          </div>
          <p className="panel-note">
            بیش از ۹۰ روز بدون سفارش و دارای فاکتور بدون رکورد وصول. <strong>تعداد فاکتور، نه مبلغ</strong> —
            رقم مانده باز یک خطای اتصال رکورد است، نه مطالبات.
          </p>
          <ul className="mini">
            {data.reconciliation.slice(0, 6).map((r) => (
              <li key={r.customer_id}>
                <Link to={`/explore/${encodeURIComponent(r.customer_id)}`} className="mono">{r.customer_id}</Link>
                <span>{r.unreconciled_invoices} فاکتور · {r.days_silent} روز</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>🔧 شکایت‌های باز</h2>
            <span className="count">{data.complaints.length}</span>
          </div>
          <p className="panel-note">
            باز مانده بیش از ۲۱ روز. <strong>پیش‌بینی‌کننده ریزش نیست</strong> و درصدی به آن نسبت نمی‌دهیم —
            یک هشدار عملیاتی است.
          </p>
          <ul className="mini">
            {data.complaints.slice(0, 6).map((c) => (
              <li key={c.complaint_id}>
                <Link to={`/explore/${encodeURIComponent(c.customer_id)}`} className="mono">{c.complaint_id}</Link>
                <span className={c.high ? "risk" : undefined}>{c.severity} · {c.days_open} روز</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>🟢 پیگیری نکنید</h2>
            <span className="count">{data.suppressed.length}</span>
          </div>
          <p className="panel-note">
            بزرگ‌ترین حساب‌هایی که آستانه ریسک آن‌ها را حذف کرد. فعال هستند و اقدامی لازم ندارند.
          </p>
          <ul className="mini">
            {data.suppressed.map((r) => (
              <li key={r.customer_id}>
                <Link to={`/explore/${encodeURIComponent(r.customer_id)}`} className="mono">{r.customer_id}</Link>
                <span>{num(r.revenue_12m)} · {pctFrac(r.p_churn)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
