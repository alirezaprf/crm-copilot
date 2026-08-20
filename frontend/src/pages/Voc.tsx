/**
 * صدای مشتری — complaint free-text clustered into themes (LLM, cached),
 * trended over time, with the revenue, lots, QC fails, and R&D pipeline
 * behind each theme. Falls back to raw titles when no LLM is configured.
 */
import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchVoc, type VocResult, type VocTheme } from "../api";
import { num } from "../format";
import "./Explore.css";

function TrendBars({ values }: { values: number[] }) {
  const peak = Math.max(1, ...values);
  return (
    <span className="xp-voc-trend" dir="ltr" aria-hidden="true">
      {values.map((v, i) => (
        <i key={i} style={{ height: `${Math.max(6, (v / peak) * 100)}%` }} className={v > 0 ? "on" : undefined} />
      ))}
    </span>
  );
}

/** Rank badge with the change since the previous stop. */
function Rank({ rank, prev }: { rank: number | null; prev: number | null }) {
  if (rank == null) return <span className="xp-note">—</span>;
  const delta = prev == null ? 0 : prev - rank;
  return (
    <span className="xp-voc-rank">
      <b>#{rank}</b>
      {delta > 0 && <i className="up">▲{delta}</i>}
      {delta < 0 && <i className="down">▼{-delta}</i>}
    </span>
  );
}

export function VocPage() {
  const [data, setData] = useState<VocResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    fetchVoc().then(setData).catch((e) => setErr(String(e)));
  }, []);

  if (err) return <div className="xp-page"><p className="xp-empty">خطا: {err}</p></div>;
  if (!data)
    return (
      <div className="xp-page">
        <p className="xp-empty">در حال تحلیل متن شکایات… (بار اول با LLM چند ثانیه طول می‌کشد)</p>
      </div>
    );

  const last = data.steps.length - 1;
  const stepIdx = step == null ? last : Math.min(step, last);
  const view = [...data.themes].sort((a, b) => b.by_step[stepIdx] - a.by_step[stepIdx]);

  return (
    <div className="xp-page">
      <header className="xp-head">
        <Link className="xp-back" to="/explore">← کاوش داده</Link>
        <h1>🗣️ صدای مشتری</h1>
        <p>
          {num(data.themes.reduce((a, t) => a + t.count, 0))} شکایت متنی در {data.themes.length} تم
          {data.llm_model ? ` — خوشه‌بندی با ${data.llm_model}` : " — بدون LLM (عنوان خام)"}
          {" · "}بازه: {data.months[0]} تا {data.months[data.months.length - 1]}
        </p>
      </header>

      <div className="xp-tm">
        <div className="xp-tm-head">
          <span className="xp-tm-title">ماشین زمان شکایات</span>
          <span className="xp-tm-label mono">
            {stepIdx === last ? `کل تاریخچه تا ${data.steps[last]}` : `تا پایان ${data.steps[stepIdx]}`}
          </span>
          {step !== null && step !== last && (
            <button type="button" className="xp-tm-reset" onClick={() => setStep(null)}>
              نمایش همه
            </button>
          )}
        </div>
        <div className="xp-tm-strip" dir="ltr">
          <input
            type="range"
            min={0}
            max={last}
            value={stepIdx}
            aria-label="ماشین زمان شکایات"
            aria-valuetext={data.steps[stepIdx]}
            onChange={(e) => setStep(Number(e.target.value))}
          />
          <div className="xp-tm-axis mono">
            {data.steps.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
        </div>
      </div>

      {stepIdx !== last && (
        <p className="xp-note">
          ستون‌های «شکایت» و «رتبه» تجمعی تا پایان {data.steps[stepIdx]} هستند؛ بقیه ستون‌ها کل تاریخچه‌اند.
        </p>
      )}

      <div className="xp-table-wrap">
        <table className="xp-table">
          <thead>
            <tr>
              <th>تم</th>
              <th className="num">رتبه</th>
              <th className="num">شکایت</th>
              <th className="num">باز</th>
              <th className="num">مشتری</th>
              <th className="num">مبلغ خطوط شکایت‌شده</th>
              <th className="num">لات</th>
              <th className="num">QC مردود</th>
              <th>روند</th>
              <th>پیوند R&D</th>
            </tr>
          </thead>
          <tbody>
            {view.map((t: VocTheme) => (
              <Fragment key={t.theme}>
                <tr className="clickable" onClick={() => setOpen(open === t.theme ? null : t.theme)}>
                  <td className="wide"><b>{t.theme}</b></td>
                  <td className="num">
                    <Rank
                      rank={t.rank_by_step[stepIdx]}
                      prev={stepIdx > 0 ? t.rank_by_step[stepIdx - 1] : null}
                    />
                  </td>
                  <td className="num">{num(t.by_step[stepIdx])}</td>
                  <td className="num">{t.open > 0 ? <span className="xp-badge warn">{num(t.open)}</span> : "—"}</td>
                  <td className="num">{num(t.customers)}</td>
                  <td className="num">{num(t.revenue_linked)}</td>
                  <td className="num">{num(t.lots)}</td>
                  <td className="num">
                    {t.qc_fails > 0 ? <span className="xp-badge risk">{num(t.qc_fails)}</span> : "—"}
                  </td>
                  <td><TrendBars values={t.trend} /></td>
                  <td>
                    {t.dev_type ? (
                      <span className="xp-badge info">
                        {t.dev_type} ({num(t.dev_requests)})
                      </span>
                    ) : (
                      <span className="xp-note">—</span>
                    )}
                  </td>
                </tr>
                {open === t.theme && (
                  <tr className="xp-detail-row">
                    <td className="xp-detail-cell" colSpan={10}>
                      <div className="xp-detail">
                        <p className="xp-note">عنوان‌های خام ادغام‌شده: {t.titles.join(" · ")}</p>
                        <div className="xp-sub">
                          <h4>نمونه‌های اخیر</h4>
                          <ul className="xp-links">
                            {t.recent.map((r) => (
                              <li key={r.complaint_id}>
                                <span className="mono">{r.complaint_id}</span>{" "}
                                <Link className="mono" to={`/explore/${encodeURIComponent(r.customer_id)}`}>
                                  {r.customer_id}
                                </Link>{" "}
                                <span className="mono">{r.created_at}</span> — {r.title}{" "}
                                <span className="xp-note">({r.severity})</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="xp-note">
        مبلغ خطوط فروش مرتبط با شکایت، برآورد زیان نیست. این داده‌ها ساختگی‌اند.</p>
    </div>
  );
}
