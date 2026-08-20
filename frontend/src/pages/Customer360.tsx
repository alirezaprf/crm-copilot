import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAsOf } from "../AsOfContext";
import {
  fetchCollections,
  fetchCrm,
  fetchCustomer,
  fetchNba,
  fetchOffers,
  fetchRd,
  fetchWhatIf,
  type CustomerDetail,
  type NbaPayload,
  type WhatIfResult,
} from "../api";
import { Chip } from "../Chip";
import { L } from "../labels";
import { dateShort, num, pctFrac, pctPts } from "../format";
import { NbaWorkOrder } from "../NbaWorkOrder";
import { flashCite, QualityChain } from "../QualityChain";
import { TrendChart } from "../TrendChart";

function str(v: unknown): string {
  if (v == null) return "—";
  return String(v);
}

function WhatIfPanel({ customerId, asOf }: { customerId: string; asOf: string | null }) {
  const [discountPct, setDiscountPct] = useState(0);
  const [extraDays, setExtraDays] = useState(0);
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [discountErr, setDiscountErr] = useState("");
  const [daysErr, setDaysErr] = useState("");

  function validateDiscount(v: number) {
    if (v < 0 || v > 100) { setDiscountErr("بین ۰ تا ۱۰۰ باشد"); return false; }
    setDiscountErr("");
    return true;
  }
  function validateDays(v: number) {
    if (v < 0 || v > 365) { setDaysErr("بین ۰ تا ۳۶۵ باشد"); return false; }
    setDaysErr("");
    return true;
  }

  function run() {
    if (!validateDiscount(discountPct) || !validateDays(extraDays)) return;
    setLoading(true);
    fetchWhatIf(customerId, discountPct, extraDays, asOf)
      .then(setResult)
      .catch(() => setResult(null))
      .finally(() => setLoading(false));
  }

  const affordable = result?.affordable;

  return (
    <div className="panel" style={{ marginBlockStart: "1rem" }}>
      <div className="section-label">
        <h2>شبیه‌ساز آفر</h2>
      </div>
      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "flex-end", padding: "0.75rem 0" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.8rem" }}>
          تخفیف ٪
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            value={discountPct}
            onChange={(e) => { const v = Number(e.target.value); setDiscountPct(v); validateDiscount(v); }}
            onBlur={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value))); setDiscountPct(v); validateDiscount(v); }}
            aria-describedby={discountErr ? "disc-err" : undefined}
            style={{ width: "80px", padding: "0.3rem", border: `1px solid ${discountErr ? "var(--risk)" : "var(--line-hi)"}`, borderRadius: "4px", background: "var(--surface-raised)", color: "var(--ink)", fontFamily: "inherit", fontSize: "0.8rem" }}
          />
          {discountErr && <span id="disc-err" style={{ color: "var(--risk)", fontSize: "0.7rem" }}>{discountErr}</span>}
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.8rem" }}>
          روز اضافه مهلت
          <input
            type="number"
            min={0}
            max={365}
            step={10}
            value={extraDays}
            onChange={(e) => { const v = Number(e.target.value); setExtraDays(v); validateDays(v); }}
            onBlur={(e) => { const v = Math.min(365, Math.max(0, Number(e.target.value))); setExtraDays(v); validateDays(v); }}
            aria-describedby={daysErr ? "days-err" : undefined}
            style={{ width: "90px", padding: "0.3rem", border: `1px solid ${daysErr ? "var(--risk)" : "var(--line-hi)"}`, borderRadius: "4px", background: "var(--surface-raised)", color: "var(--ink)", fontFamily: "inherit", fontSize: "0.8rem" }}
          />
          {daysErr && <span id="days-err" style={{ color: "var(--risk)", fontSize: "0.7rem" }}>{daysErr}</span>}
        </label>
        <button
          onClick={run}
          disabled={loading || !!discountErr || !!daysErr}
          style={{ padding: "0.35rem 0.9rem", background: "var(--accent)", color: "#fff", border: "none", borderRadius: "4px", cursor: loading ? "wait" : "pointer", fontSize: "0.8rem", fontFamily: "inherit", opacity: (loading || !!discountErr || !!daysErr) ? 0.5 : 1 }}
        >
          {loading ? "…" : "محاسبه"}
        </button>
      </div>
      {result && (
        <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap", paddingBlockEnd: "0.5rem", fontSize: "0.82rem" }}>
          <div>
            <span style={{ color: "var(--ink-dim)" }}>حاشیه فعلی</span>
            <div style={{ fontWeight: 700, fontSize: "1rem", fontVariantNumeric: "tabular-nums" }}>
              {result.current_margin_pct != null ? `${result.current_margin_pct.toFixed(1)}٪` : "—"}
            </div>
          </div>
          <div>
            <span style={{ color: "var(--ink-dim)" }}>حاشیه جدید</span>
            <div style={{ fontWeight: 700, fontSize: "1rem", color: affordable === false ? "var(--risk, #dc2626)" : affordable ? "var(--ok, #16a34a)" : undefined, fontVariantNumeric: "tabular-nums" }}>
              {result.new_margin_pct != null ? `${result.new_margin_pct.toFixed(1)}٪` : "—"}
            </div>
          </div>
          <div>
            <span style={{ color: "var(--ink-dim)" }}>تغییر</span>
            <div style={{ fontWeight: 700, fontSize: "1rem", color: (result.margin_delta ?? 0) < 0 ? "var(--risk, #dc2626)" : "var(--ok, #16a34a)", fontVariantNumeric: "tabular-nums" }}>
              {result.margin_delta != null ? `${result.margin_delta > 0 ? "+" : ""}${result.margin_delta.toFixed(1)} pp` : "—"}
            </div>
          </div>
          <div style={{ alignSelf: "center" }}>
            <span
              style={{
                display: "inline-block",
                padding: "0.2rem 0.65rem",
                borderRadius: "100px",
                fontWeight: 700,
                fontSize: "0.75rem",
                background: affordable === false ? "var(--risk-bg, #fef2f2)" : affordable ? "var(--ok-bg, #f0fdf4)" : "var(--surface-raised)",
                color: affordable === false ? "var(--risk, #dc2626)" : affordable ? "var(--ok, #16a34a)" : "var(--ink-dim)",
                border: `1px solid ${affordable === false ? "var(--risk-border, #fca5a5)" : affordable ? "var(--ok-border, #86efac)" : "var(--line-hi)"}`,
              }}
            >
              {affordable === false ? "غیرمجاز" : affordable ? "مجاز" : "—"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function Customer360Page() {
  const { id } = useParams();
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [nba, setNba] = useState<NbaPayload | null>(null);
  const [crm, setCrm] = useState<Record<string, unknown>[]>([]);
  const [offers, setOffers] = useState<Record<string, unknown>[]>([]);
  const [rd, setRd] = useState<Record<string, unknown>[]>([]);
  const [col, setCol] = useState<Record<string, unknown>[]>([]);
  const [tab, setTab] = useState<"crm" | "offers" | "rd">("crm");
  const [err, setErr] = useState<"load" | "missing" | null>(null);
  const { asOf } = useAsOf();

  useEffect(() => {
    if (!id) return;
    let on = true;
    setDetail(null);
    setNba(null);
    setCrm([]);
    setOffers([]);
    setRd([]);
    setCol([]);
    setErr(null);
    Promise.all([fetchCustomer(id, asOf), fetchNba(id, asOf)])
      .then(([d, n]) => {
        if (!on) return;
        setDetail(d);
        setNba(n);
      })
      .catch((e: Error) => {
        if (on) setErr(e.message === "404" ? "missing" : "load");
      });
    Promise.all([fetchCrm(id, asOf), fetchOffers(id, asOf), fetchRd(id, asOf), fetchCollections(id, asOf)])
      .then(([c, o, r, k]) => {
        if (!on) return;
        setCrm(c.crm);
        setOffers(o.offers);
        setRd(r.rd);
        setCol(k.collections);
      })
      .catch(() => {
        /* hero still renders; panels stay empty */
      });
    return () => {
      on = false;
    };
  }, [id, asOf]);

  if (err === "missing") return <p className="err">{L.notFound}</p>;
  if (err) return <p className="err">{L.loadError}</p>;
  if (!detail || !nba || !id)
    return (
      <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>
        در حال بارگذاری…
      </p>
    );

  const s = detail.scorecard;
  const dropTone =
    s.kg_drop_pct != null && s.kg_drop_pct >= 0.2
      ? "risk"
      : s.kg_drop_pct != null && s.kg_drop_pct > 0
      ? "warn"
      : "";
  const marginTone =
    s.margin_pct_trail12 != null && s.margin_pct_trail12 < 0
      ? "risk"
      : s.margin_pct_trail12 != null && s.margin_pct_trail12 < 0.05
      ? "warn"
      : "";
  const bounced = col.filter((r) => str(r.bounced_check) === "بله");
  const rel = tab === "crm" ? crm : tab === "offers" ? offers : rd;
  const emptyRel =
    tab === "crm" ? L.emptyCrm : tab === "offers" ? L.emptyOffers : L.emptyRd;

  return (
    <>
      <Link to="/customers" className="back-link">
        {L.backCustomers}
      </Link>

      <div className="page-header">
        <h1>
          <Chip kind="customer_id" id={s.customer_id} onCite={flashCite} />
        </h1>
        {s.segment && (
          <span
            style={{
              background: "var(--surface-raised)",
              border: "1px solid var(--line-hi)",
              borderRadius: "100px",
              fontSize: "0.75rem",
              fontWeight: 700,
              padding: "0.2rem 0.6rem",
              color: "var(--ink-dim)",
              letterSpacing: "0.05em",
            }}
          >
            سگمنت {s.segment}
          </span>
        )}
        {s.status && (
          <span
            style={{
              background: s.status === "فعال" ? "var(--success-dim)" : "var(--risk-dim)",
              border: `1px solid ${s.status === "فعال" ? "var(--success)" : "var(--risk)"}`,
              borderRadius: "100px",
              fontSize: "0.75rem",
              fontWeight: 700,
              padding: "0.2rem 0.6rem",
              color: s.status === "فعال" ? "var(--success)" : "var(--risk)",
            }}
          >
            {s.status}
          </span>
        )}
      </div>

      <div
        className="kpi-row"
        id={`row-customer_id-${s.customer_id}`}
        data-cite={`customer_id:${s.customer_id}`}
      >
        <div className="kpi">
          <span className="lbl">{L.lastInvoice}</span>
          <span className="val num" style={{ fontSize: "1.2rem" }}>
            {dateShort(s.last_invoice_date)}
          </span>
        </div>
        <div className="kpi">
          <span className="lbl">{L.sow}</span>
          <span className="val num">{pctPts(s.sow_pct)}</span>
        </div>
        <div className={`kpi ${dropTone}`}>
          <span className="lbl">{L.kgDrop}</span>
          <span className="val num">{pctFrac(s.kg_drop_pct)}</span>
        </div>
        <div className={`kpi ${marginTone}`}>
          <span className="lbl">{L.margin}</span>
          <span className="val num">{pctFrac(s.margin_pct_trail12)}</span>
        </div>
        <div className={`kpi ${s.open_critical_or_high ? "risk" : "ok"}`}>
          <span className="lbl">{L.openQuality}</span>
          <span className="val" style={{ fontSize: "1rem", letterSpacing: 0 }}>
            {s.open_critical_or_high ? L.yesOpen : L.noOpen}
          </span>
        </div>
        <div className="kpi">
          <span className="lbl">{L.credit}</span>
          <span className="val num" style={{ fontSize: "1rem", letterSpacing: 0 }}>
            {num(s.credit_limit)}
          </span>
        </div>
        <div className={`kpi ${s.bounced_count_trail12 > 0 ? "risk" : ""}`}>
          <span className="lbl">{L.bounced}</span>
          <span className="val num">{num(s.bounced_count_trail12)}</span>
        </div>
        <div className="kpi">
          <span className="lbl">{L.revenue}</span>
          <span className="val num" style={{ fontSize: "1rem" }}>
            {num(s.revenue_trail12)}
          </span>
        </div>
      </div>

      <NbaWorkOrder nba={nba} onCite={flashCite} />

      <section className="panel" id="trend-panel">
        <div className="section-label">
          <h2>{L.trendTitle}</h2>
        </div>
        <TrendChart rows={detail.monthly_trend} />
      </section>

      <section className="panel">
        <div className="section-label">
          <h2>{L.chainTitle}</h2>
        </div>
        <QualityChain rows={detail.quality_chain} onCite={flashCite} />
      </section>

      <div className="split">
        <section className="panel">
          <div className="section-label">
            <h2>{L.money}</h2>
          </div>
          <table className="data">
            <tbody>
              <tr>
                <td className="muted">{L.revenue}</td>
                <td className="num">{num(s.revenue_trail12)}</td>
              </tr>
              <tr>
                <td className="muted">{L.margin}</td>
                <td
                  className={`num ${
                    s.margin_pct_trail12 != null && s.margin_pct_trail12 < 0
                      ? "risk"
                      : s.margin_pct_trail12 != null && s.margin_pct_trail12 < 0.05
                      ? "warn"
                      : ""
                  }`}
                >
                  {pctFrac(s.margin_pct_trail12)}
                </td>
              </tr>
              <tr>
                <td className="muted">{L.delay}</td>
                <td className="num">{num(s.delay_days_mean_trail12, 1)}</td>
              </tr>
              <tr>
                <td className="muted">{L.returns}</td>
                <td className="num">{num(s.return_amount_trail12)}</td>
              </tr>
              {s.cost_missing ? (
                <tr>
                  <td colSpan={2} className="muted" style={{ fontSize: "0.8rem" }}>
                    {L.costMissing}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>

        <section className="panel">
          <div className="section-label">
            <h2>{L.relation}</h2>
          </div>
          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "crm"}
              onClick={() => setTab("crm")}
            >
              {L.crm}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "offers"}
              onClick={() => setTab("offers")}
            >
              {L.offers}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rd"}
              onClick={() => setTab("rd")}
            >
              {L.rd}
            </button>
          </div>
          {rel.length === 0 ? (
            <p className="empty">{emptyRel}</p>
          ) : (
            <ul
              style={{
                margin: 0,
                paddingInlineStart: "1.1rem",
                fontSize: 13,
                display: "flex",
                flexDirection: "column",
                gap: "0.35rem",
              }}
            >
              {rel.slice(0, 8).map((row, i) => (
                <li key={i} style={{ lineHeight: 1.5, color: "var(--ink)" }}>
                  {tab === "crm" && (
                    <>
                      <span style={{ color: "var(--accent)", fontWeight: 600 }}>
                        {str(row.interaction_type)}
                      </span>{" "}
                      — {str(row.summary_text)}
                      {row.next_action ? (
                        <span style={{ color: "var(--ink-dim)" }}> · {str(row.next_action)}</span>
                      ) : null}
                    </>
                  )}
                  {tab === "offers" && (
                    <>
                      <span className="mono">{str(row.offer_id)}</span>{" "}
                      <span style={{ color: "var(--ink-dim)" }}>{str(row.result)}</span> ·{" "}
                      {str(row.offer_discount_pct ?? row.discount_pct)}
                    </>
                  )}
                  {tab === "rd" && (
                    <>
                      <span style={{ color: "var(--accent)", fontWeight: 600 }}>
                        {str(row.request_type)}
                      </span>{" "}
                      —{" "}
                      <span style={{ color: "var(--ink-dim)" }}>{str(row.status)}</span> ·{" "}
                      {str(row.requirement_text)}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div style={{ marginBlockStart: "1rem" }}>
            <div className="section-label">
              <h2>{L.bounced}</h2>
            </div>
            {s.bounced_count_trail12 > 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--risk)" }}>
                {num(s.bounced_count_trail12)} چک —{" "}
                {bounced.slice(0, 5).map((b) => (
                  <span key={str(b.collection_id ?? b.invoice_no)} className="mono">
                    {str(b.invoice_no)}{" "}
                  </span>
                ))}
              </p>
            ) : (
              <p className="empty" style={{ padding: "0.5rem 0" }}>
                چک برگشتی ثبت نشده
              </p>
            )}
          </div>
        </section>
      </div>

      <WhatIfPanel customerId={id} asOf={asOf} />
    </>
  );
}
