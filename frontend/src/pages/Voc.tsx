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

export function VocPage() {
  const [data, setData] = useState<VocResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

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

      <div className="xp-table-wrap">
        <table className="xp-table">
          <thead>
            <tr>
              <th>تم</th>
              <th className="num">شکایت</th>
              <th className="num">باز</th>
              <th className="num">مشتری</th>
              <th className="num">درآمد خطوط متصل</th>
              <th className="num">لات</th>
              <th className="num">QC مردود</th>
              <th>روند</th>
              <th>پیوند R&D</th>
            </tr>
          </thead>
          <tbody>
            {data.themes.map((t: VocTheme) => (
              <Fragment key={t.theme}>
                <tr className="clickable" onClick={() => setOpen(open === t.theme ? null : t.theme)}>
                  <td className="wide"><b>{t.theme}</b></td>
                  <td className="num">{num(t.count)}</td>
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
                    <td className="xp-detail-cell" colSpan={9}>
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
        درآمد = مجموع مبلغ خطوط فروش متصل به شکایت‌های تم از طریق اتصال_شکایت. پیوند R&D توسط LLM بین تم و
        نوع درخواست توسعه برقرار شده است.
      </p>
    </div>
  );
}
