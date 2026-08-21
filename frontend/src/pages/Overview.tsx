import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fetchActions, type ActionsPayload, type ActionRow } from "../api";
import { num, pctFrac, jalali } from "../format";
import { useAsOf } from "../AsOfContext";
import { useGlobalProgress } from "../GlobalProgress";
import "./Overview.css";

const ICON: Record<ActionRow["action_kind"], string> = {
  complaint: "🔧",
  call: "📞",
  winback: "↩️",
};

/** One card. `size` drives the visual weight — first thing you do is biggest. */
function Card({ r, size }: { r: ActionRow; size: "lg" | "md" | "sm" }) {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  return (
    <article className={`act ${size} ${open ? "open" : ""}`}>
      <button type="button" className="act-main" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="act-icon" aria-hidden="true">{ICON[r.action_kind]}</span>
        <span className="act-body">
          <span className="act-do">{r.action}</span>
          <span className="act-who">
            <span className="mono">{r.customer_id}</span>
            <span className="dot">·</span>
            {r.days_silent} روز سکوت
            <span className="dot">·</span>
            حاشیه {pctFrac(r.margin_pct)}
          </span>
        </span>
        <span className="act-money">
          <strong>{num(r.ev_at_risk)}</strong>
          <span>سود در خطر</span>
        </span>
        <span className="act-chev" aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="act-detail">
          <section className="ex">
            <h4><span className="ex-n">۱</span> چرا این مشتری؟</h4>
            <p className="ex-lead">{r.explain.rank.headline}</p>
            <ul className="ex-calc">
              {r.explain.rank.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
            {r.explain.rank.versus && <p className="ex-note">{r.explain.rank.versus}</p>}
          </section>

          <section className="ex">
            <h4><span className="ex-n">۲</span> این {pctFrac(r.p_churn)} از کجا آمد؟</h4>
            <p className="ex-lead">{r.explain.probability.headline}</p>
            <ul className="ex-calc">
              {r.explain.probability.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
            <p className="ex-note">{r.explain.probability.caveat}</p>
          </section>

          <section className="ex">
            <h4><span className="ex-n">۳</span> چرا این کار؟</h4>
            <p className="ex-lead">{r.explain.action_rule.rule}</p>
            <p className="ex-note">{r.explain.action_rule.because}</p>
          </section>

          <section className="ex">
            <h4><span className="ex-n">۴</span> مدرک — هر عدد از یک ردیف واقعی</h4>
            <ul className="ev">
              {r.worst_complaint && (
                <li><span className="mono">{r.worst_complaint.complaint_id}</span> — شکایت باز، شدت {r.worst_complaint.severity}</li>
              )}
              {r.unreconciled_invoices > 0 && <li>{r.unreconciled_invoices} فاکتور بدون رکورد وصول</li>}
              <li>{r.orders_12m} فاکتور · {num(r.revenue_12m)} فروش · {num(r.profit_12m)} سود · حاشیه {pctFrac(r.margin_pct)}</li>
            </ul>
          </section>

          <p className={`act-guard ${r.discount_ok ? "" : "warn"}`}>💰 {r.money_note}</p>

          <div className="act-links">
            <button type="button" onClick={() => nav(`/explore/${encodeURIComponent(r.customer_id)}`)}>
              دیدن خط زمانی این مشتری
            </button>
            <button type="button" className="ghost" onClick={() => nav(`/customers/${encodeURIComponent(r.customer_id)}`)}>
              پرونده کامل
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

export function OverviewPage() {
  const [data, setData] = useState<ActionsPayload | null>(null);
  const [err, setErr] = useState(false);
  const [more, setMore] = useState(false);
  const { asOf } = useAsOf();
  const startProgress = useGlobalProgress();

  useEffect(() => {
    let on = true;
    const finishProgress = startProgress("actions");
    setData(null); setErr(false); setMore(false);
    fetchActions(asOf)
      .then((d) => { if (on) setData(d); })
      .catch(() => { if (on) setErr(true); })
      .finally(finishProgress);
    return () => { on = false; finishProgress(); };
  }, [asOf, startProgress]);

  if (err) return <p className="err">خطا در بارگذاری</p>;
  if (!data) return <p className="muted loading-c">در حال بارگذاری…</p>;

  const [a, b, c, ...rest] = data.actions;
  const s = data.summary;

  return (
    <div className="ov">
      <header className="ov-head">
        <h1>سه کار امروز</h1>
        <span>{jalali(data.as_of)} · از {s.pool} حساب فعال</span>
      </header>

      {a && <Card r={a} size="lg" />}
      {b && <Card r={b} size="md" />}
      {c && <Card r={c} size="sm" />}

      {rest.length > 0 && (
        <>
          <button type="button" className="ov-more" onClick={() => setMore(!more)} aria-expanded={more}>
            {more ? "بستن" : `${rest.length} مورد بعدی`}
          </button>
          {more && <div className="ov-rest">{rest.map((r) => <Card key={r.customer_id} r={r} size="sm" />)}</div>}
        </>
      )}

      {data.let_go.length > 0 && (
        <section className="ov-letgo">
          <h3>🚫 رها کنید — زیان‌ده هستند</h3>
          <p>این حساب‌ها در حال ریزش‌اند و در دوازده ماه گذشته زیان داده‌اند. رتبه‌بندی نمی‌شوند.</p>
          <ul>
            {data.let_go.map((r) => (
              <li key={r.customer_id}>
                <Link to={`/explore/${encodeURIComponent(r.customer_id)}`} className="mono">{r.customer_id}</Link>
                <span>{num(r.profit_12m)} سود · حاشیه {pctFrac(r.margin_pct)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="ov-foot">
        <Link to="/explore/backtest">
          رتبه‌بندی: سود ناخالص ۱۲ماه × احتمال ریزش، حذف زیر {pctFrac(s.risk_floor)} —
          وزن‌های این نمونه فرضی‌اند.
          (سود، نه فروش: حجم بالا لزوماً ارزش نیست)
        </Link>
        <span>
          {s.recon_accounts} حساب برای مغایرت‌گیری مالی · {s.complaints_high} شکایت شدید باز
          {s.cost_unknown_count > 0 && ` · ${s.cost_unknown_count} حساب بدون هزینه محاسبه‌شده (رتبه‌بندی نشد)`}
        </span>
      </footer>
    </div>
  );
}
