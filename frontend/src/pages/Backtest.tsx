/**
 * Backtest — flag at-risk customers with only that month's knowledge, then
 * fast-forward and show which of them actually went silent. Proves the risk
 * flag empirically; Available_At gating guarantees no hindsight.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  fetchBacktest,
  fetchBacktestOverview,
  type BacktestOverview,
  type BacktestResult,
} from "../api";
import { num } from "../format";
import "./Explore.css";

function pct(v: number | null): string {
  if (v == null) return "—";
  return `${(v * 100).toFixed(1)}%`;
}

export function BacktestPage() {
  const [overview, setOverview] = useState<BacktestOverview | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetchBacktestOverview()
      .then((o) => {
        setOverview(o);
        // default to the strongest month for the demo
        const best = [...o.months].sort((a, b) => b.flagged - a.flagged)[0];
        if (best) setMonth(best.month);
      })
      .catch((e) => setErr(String(e)));
  }, []);

  useEffect(() => {
    if (!month) return;
    setLoading(true);
    fetchBacktest(month)
      .then((r) => {
        setResult(r);
        setLoading(false);
      })
      .catch((e) => {
        setErr(String(e));
        setLoading(false);
      });
  }, [month]);

  const topMonths = useMemo(
    () => (overview ? [...overview.months].sort((a, b) => b.flagged - a.flagged).slice(0, 6) : []),
    [overview],
  );

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!overview) return <div className="xp-page"><p className="xp-empty">در حال بارگذاری…</p></div>;

  return (
    <div className="xp-page">
      <header className="xp-head">
        <Link className="xp-back" to="/explore">← کاوش داده</Link>
        <h1>بک‌تست هشدار ریزش</h1>
        <p>
          در پایان هر ماه، مشتریان «در خطر ریزش (باارزش)» فقط با دانسته‌های همان روز پرچم می‌خورند
          (Available_At — بدون آینده‌بینی). سپس {overview.horizon_months} ماه جلو می‌رویم و می‌بینیم چه کسانی واقعاً ساکت شدند.
        </p>
      </header>

      <div className="xp-toolbar">
        <select
          className="xp-filter"
          value={month ?? ""}
          onChange={(e) => setMonth(e.target.value)}
          aria-label="ماه پرچم‌گذاری"
        >
          {overview.months.map((m) => (
            <option key={m.month} value={m.month}>
              {m.month} — {m.flagged} پرچم
            </option>
          ))}
        </select>
        <span className="xp-toolbar-count">ماه‌های پرتراکم:</span>
        {topMonths.map((m) => (
          <button
            key={m.month}
            type="button"
            className={`xp-tm-event${m.month === month ? " atrisk" : ""}`}
            onClick={() => setMonth(m.month)}
          >
            <span className="mono">{m.month}</span> {num(m.flagged)}
          </button>
        ))}
      </div>

      {result && (
        <div style={{ opacity: loading ? 0.6 : 1 }}>
          <div className="xp-tiles">
            <div className="xp-tile">
              <span className="xp-tile-label">پرچم‌خورده در {result.month}</span>
              <span className="xp-tile-value">{num(result.flagged)}</span>
              <span className="xp-tile-sub">مشتری در خطر ریزش (باارزش)</span>
            </div>
            <div className="xp-tile risk">
              <span className="xp-tile-label">واقعاً ساکت شدند</span>
              <span className="xp-tile-value">{num(result.churned)}</span>
              <span className="xp-tile-sub">بدون فاکتور تا {result.horizon_months} ماه بعد</span>
            </div>
            <div className="xp-tile ok">
              <span className="xp-tile-label">دقت هشدار</span>
              <span className="xp-tile-value">{pct(result.precision)}</span>
              <span className="xp-tile-sub">از پرچم‌خورده‌ها</span>
            </div>
            <div className="xp-tile">
              <span className="xp-tile-label">پایه ساده (گمراه‌کننده)</span>
              <span className="xp-tile-value">{pct(result.baseline_churn)}</span>
              <span className="xp-tile-sub">
                {num(result.peers_active)} مشتری فعال — این‌ها طبق تعریف تازه خرید کرده‌اند
              </span>
            </div>
            <div className="xp-tile warn">
              <span className="xp-tile-label">پایه هم‌شرایط (منصفانه)</span>
              <span className="xp-tile-value">{pct(result.matched_churn)}</span>
              <span className="xp-tile-sub">
                {num(result.matched_n)} مشتری بدون پرچم با همان فاصله سکوت
                ({result.flagged_gap_min}–{result.flagged_gap_max} ماه)
              </span>
            </div>
            <div className={`xp-tile ${(result.matched_lift ?? 0) >= 1.2 ? "ok" : "risk"}`}>
              <span className="xp-tile-label">برتری واقعی پرچم</span>
              <span className="xp-tile-value">
                {result.matched_lift == null ? "—" : `${result.matched_lift}×`}
              </span>
              <span className="xp-tile-sub">دقت ÷ پایه هم‌شرایط</span>
            </div>
          </div>

          {result.truncated && (
            <p className="xp-note">⚠ افق نتیجه از انتهای داده بیرون می‌زند؛ نتیجه ناقص است.</p>
          )}

          <div className="xp-finding">
            <b>یافته صادقانه:</b> مقایسه با «پایه ساده» ({pct(result.baseline_churn)}) عدد چشمگیر{" "}
            {result.lift}× می‌دهد، اما گمراه‌کننده است: مشتریان پرچم‌خورده در زمان پرچم{" "}
            {result.flagged_gap_min} تا {result.flagged_gap_max} ماه ساکت بوده‌اند، در حالی که گروه پایه
            طبق تعریف تازه خرید کرده‌اند. وقتی فاصله سکوت را ثابت نگه داریم، برتری پرچم به{" "}
            <b>{result.matched_lift}×</b> می‌رسد — یعنی در این داده، سیگنالِ واقعی «تازگی خرید» است و
            برچسب RFM چیزی به آن اضافه نمی‌کند. همین که این هارنس می‌تواند چنین چیزی را نشان دهد، ارزش
            اصلی آن است.
          </div>

          <div className="xp-table-wrap">
            <table className="xp-table">
              <thead>
                <tr>
                  <th>Customer_ID</th>
                  <th>نتیجه</th>
                  <th className="num">درآمد کل</th>
                  <th>آخرین فاکتور پیش از پرچم</th>
                  <th>بازگشت</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {result.customers.map((r) => (
                  <tr key={r.customer_id}>
                    <td className="mono">
                      <Link to={`/explore/${encodeURIComponent(r.customer_id)}`}>{r.customer_id}</Link>
                    </td>
                    <td>
                      <span className={`xp-badge ${r.churned ? "risk" : "ok"}`}>
                        {r.churned ? "ریزش کرد" : "برگشت"}
                      </span>
                    </td>
                    <td className="num">{num(r.revenue)}</td>
                    <td className="mono">{r.last_invoice_month ?? "—"}</td>
                    <td className="mono">{r.returned_month ?? "—"}</td>
                    <td>
                      <Link className="xp-note" to={`/explore/${encodeURIComponent(r.customer_id)}`}>
                        مشاهده در ماشین زمان ←
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
