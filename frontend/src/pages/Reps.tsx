/**
 * کیف فروشنده — a rep's morning briefing: recent segment changes across their
 * book, open CRM commitments, and today's top three visits with talking
 * points and the offer to bring. Everything cites real rows.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  fetchRepBriefing,
  fetchReps,
  type RepBriefing,
  type RepSummary,
} from "../api";
import { num } from "../format";
import "./Explore.css";

const SEG_TONE: Record<string, string> = {
  "طلایی": "info",
  "وفادار": "ok",
  "امیدبخش": "ok",
  "نیازمند توجه": "warn",
  "در خطر ریزش (باارزش)": "risk",
  "راکد": "neutral",
};

function pct(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(1)}%`;
}

export function RepsPage() {
  const [reps, setReps] = useState<RepSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetchReps().then((d) => setReps(d.reps)).catch((e) => setErr(String(e)));
  }, []);

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!reps) return <div className="xp-page"><p className="xp-empty">در حال بارگذاری…</p></div>;

  return (
    <div className="xp-page">
      <header className="xp-head">
        <Link className="xp-back" to="/explore">← کاوش داده</Link>
        <h1>کیف فروشنده</h1>
        <p>هر فروشنده صبح چه ببیند؟ یک فروشنده را انتخاب کنید.</p>
      </header>
      <div className="xp-table-wrap">
        <table className="xp-table">
          <thead>
            <tr>
              <th>Sales_Rep_ID</th>
              <th className="num">مشتری</th>
              <th className="num">در خطر ریزش</th>
              <th className="num">سیگنال ریزش</th>
            </tr>
          </thead>
          <tbody>
            {reps.map((r) => (
              <tr key={r.rep_id}>
                <td className="mono">
                  <Link to={`/explore/reps/${encodeURIComponent(r.rep_id)}`}>{r.rep_id}</Link>
                </td>
                <td className="num">{num(r.customers)}</td>
                <td className="num">{r.at_risk > 0 ? <span className="xp-badge risk">{num(r.at_risk)}</span> : "—"}</td>
                <td className="num">{num(r.churn_flags)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RepBriefingPage() {
  const { id = "" } = useParams();
  const [b, setB] = useState<RepBriefing | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setB(null);
    fetchRepBriefing(id).then(setB).catch((e) => setErr(String(e)));
  }, [id]);

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!b) return <div className="xp-page"><p className="xp-empty">در حال بارگذاری…</p></div>;

  return (
    <div className="xp-page">
      <header className="xp-head">
        <Link className="xp-back" to="/explore/reps">← همه فروشنده‌ها</Link>
        <h1>☀️ بریفینگ صبح — <span className="mono">{b.rep_id}</span></h1>
        <p>{num(b.customer_count)} مشتری در سبد این فروشنده.</p>
      </header>

      <section className="xp-metrics">
        <div className="xp-metrics-head"><h2>🚗 سه بازدید امروز</h2></div>
        <div className="xp-reco-grid">
          {b.visits.map((v, i) => (
            <div key={v.customer_id} className={`xp-reco${i === 0 ? " best" : ""}`}>
              <div className="xp-reco-head">
                <Link className="mono" to={`/explore/${encodeURIComponent(v.customer_id)}`}>{v.customer_id}</Link>
                {v.segment && <span className={`xp-badge ${SEG_TONE[v.segment] ?? "warn"}`}>{v.segment}</span>}
                {v.churn_flag && (
                  <span className="xp-badge risk">
                    سکوت {v.churn_ratio != null && v.churn_ratio > 99 ? "+۹۹" : num(v.churn_ratio, 1)}×
                  </span>
                )}
              </div>
              <div className="xp-reco-meta">
                <span>درآمد <b>{num(v.revenue)}</b></span>
                <span>حاشیه <b>{pct(v.margin_pct)}</b></span>
                <span>شکایت باز <b>{num(v.open_complaints)}</b></span>
              </div>
              {v.complaints.length > 0 && (
                <ul className="xp-visit-list">
                  {v.complaints.map((c) => (
                    <li key={c.complaint_id}>
                      <span className="mono">{c.complaint_id}</span> {c.title}{" "}
                      <span className="xp-note">({c.severity})</span>
                    </li>
                  ))}
                </ul>
              )}
              {v.last_touch && (
                <p className="xp-visit-touch">
                  آخرین تماس <span className="mono">{v.last_touch.event_time ?? "—"}</span>: {v.last_touch.summary}
                </p>
              )}
              {v.offer && (
                <p className="xp-visit-offer">
                  🎁 آفر پیشنهادی: <b>{v.offer.offer_type}</b> ({v.offer.band}) — نرخ قبول مشابه‌ها{" "}
                  {pct(v.offer.win_rate)}
                  {v.offer.over_margin && <span className="xp-badge risk">بیش از حاشیه!</span>}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="xp-metrics">
        <div className="xp-metrics-head">
          <h2>📋 اقدامات باز CRM</h2>
          <span className="xp-metrics-ref">آخرین نسخه هر تعامل با اقدام تعیین‌شده — عمر نسبت به آخرین رویداد CRM</span>
        </div>
        <div className="xp-table-wrap">
          <table className="xp-table">
            <thead>
              <tr>
                <th>مشتری</th>
                <th>تاریخ</th>
                <th className="num">عمر (روز)</th>
                <th>نوع</th>
                <th>اقدام بعدی</th>
                <th>خلاصه</th>
              </tr>
            </thead>
            <tbody>
              {b.open_actions.map((a) => (
                <tr key={a.interaction_id}>
                  <td className="mono">
                    <Link to={`/explore/${encodeURIComponent(a.customer_id)}`}>{a.customer_id}</Link>
                  </td>
                  <td className="mono">{a.event_time ?? "—"}</td>
                  <td className="num">{a.age_days ?? "—"}</td>
                  <td>{a.interaction_type}</td>
                  <td><span className="xp-badge warn">{a.next_action}</span></td>
                  <td className="wide">{a.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="xp-metrics">
        <div className="xp-metrics-head">
          <h2>🔀 آخرین تغییر سگمنت مشتریان</h2>
        </div>
        <div className="xp-tm-events" style={{ borderBlockStart: "none", paddingBlockStart: 0 }}>
          {b.segment_changes.map((c) => (
            <Link
              key={c.customer_id}
              className="xp-tm-event"
              to={`/explore/${encodeURIComponent(c.customer_id)}`}
            >
              <span className="mono">{c.customer_id}</span>
              <span className="mono">{c.month}</span>
              <span className={`xp-badge ${SEG_TONE[c.segment] ?? "warn"}`}>{c.segment}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
