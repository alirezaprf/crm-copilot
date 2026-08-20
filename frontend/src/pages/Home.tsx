import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { fetchHome, getLotRadar, type HomeRow } from "../api";
import { L } from "../labels";
import { num, pctFrac, pctPts } from "../format";
import { useAsOf } from "../AsOfContext";

type Col = { key: keyof HomeRow; label: string; render: (r: HomeRow) => string; tone?: (r: HomeRow) => string; hideMobile?: true };

function Table({ rows, cols }: { rows: HomeRow[]; cols: Col[] }) {
  const nav = useNavigate();
  if (rows.length === 0) {
    return <p className="empty">ردیفی در این فهرست نیست</p>;
  }
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.label} data-hide={c.hideMobile ? "mobile" : undefined}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.customer_id}
              className="clickable"
              tabIndex={0}
              onClick={() => nav(`/customers/${encodeURIComponent(r.customer_id)}`)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  nav(`/customers/${encodeURIComponent(r.customer_id)}`);
                }
              }}
              aria-label={`مشتری ${r.customer_id}`}
            >
              {cols.map((c) => (
                <td
                  key={c.label}
                  data-hide={c.hideMobile ? "mobile" : undefined}
                  className={[
                    c.key === "customer_id" ? "mono" : undefined,
                    c.tone ? c.tone(r) : undefined,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionHeader({
  title,
  count,
  tone,
}: {
  title: string;
  count: number;
  tone?: "risk" | "warn" | "accent";
}) {
  return (
    <div className={`section-label ${tone ?? ""}`}>
      <h2>{title}</h2>
      <span
        style={{
          marginInlineStart: "auto",
          background: "var(--surface-raised)",
          border: "1px solid var(--line-hi)",
          borderRadius: "100px",
          fontSize: "0.7rem",
          fontWeight: 600,
          padding: "0.1rem 0.45rem",
          color: "var(--ink-dim)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {count}
      </span>
    </div>
  );
}

export function HomePage() {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchHome>> | null>(null);
  const [err, setErr] = useState(false);
  const [lotAlarmCount, setLotAlarmCount] = useState<number | null>(null);
  const { asOf } = useAsOf();

  useEffect(() => {
    let on = true;
    setData(null);
    setErr(false);
    fetchHome(asOf)
      .then((d) => { if (on) setData(d); })
      .catch(() => { if (on) setErr(true); });
    getLotRadar(asOf)
      .then((d) => { if (on) setLotAlarmCount(d.lots?.length ?? 0); })
      .catch(() => {});
    return () => { on = false; };
  }, [asOf]);

  if (err) return <p className="err">{L.loadError}</p>;
  if (!data) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  return (
    <>
      <div className="page-header">
        <h1>{L.home}</h1>
        {lotAlarmCount != null && lotAlarmCount > 0 && (
          <Link
            to="/lots"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              marginInlineStart: "auto",
              background: "var(--risk-bg, #fef2f2)",
              color: "var(--risk, #dc2626)",
              border: "1px solid var(--risk-border, #fca5a5)",
              borderRadius: "100px",
              fontSize: "0.75rem",
              fontWeight: 600,
              padding: "0.2rem 0.75rem",
              textDecoration: "none",
            }}
            aria-label={`${lotAlarmCount} لات خطرناک — مشاهده رادار لات`}
          >
            ⚠ {lotAlarmCount} {L.lotAlarm}
          </Link>
        )}
      </div>

      <section className="panel">
        <SectionHeader title={L.atRisk} count={data.at_risk?.length ?? 0} tone="risk" />
        <Table
          rows={data.at_risk ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—", hideMobile: true },
            {
              key: "kg_drop_pct",
              label: L.kgDrop,
              render: (r) => pctFrac(r.kg_drop_pct),
              tone: (r) =>
                r.kg_drop_pct != null && r.kg_drop_pct >= 0.2
                  ? "risk"
                  : r.kg_drop_pct != null && r.kg_drop_pct > 0
                  ? "warn"
                  : "",
            },
            {
              key: "complaint_count_last3",
              label: L.complaints,
              render: (r) => num(r.complaint_count_last3),
              tone: (r) => (r.complaint_count_last3 ?? 0) > 2 ? "warn" : "",
              hideMobile: true,
            },
            {
              key: "at_risk_score",
              label: L.risk,
              render: (r) => r.at_risk_score == null ? "—" : r.at_risk_score.toFixed(2),
              tone: (r) => r.at_risk_score != null && r.at_risk_score > 0.7 ? "risk" : "",
            },
          ]}
        />
      </section>

      <section className="panel">
        <SectionHeader title={L.whales} count={data.unprofitable_whales?.length ?? 0} tone="warn" />
        <Table
          rows={data.unprofitable_whales ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—", hideMobile: true },
            { key: "revenue_trail12", label: L.revenue, render: (r) => num(r.revenue_trail12), hideMobile: true },
            {
              key: "margin_pct_trail12",
              label: L.margin,
              render: (r) => pctFrac(r.margin_pct_trail12),
              tone: (r) =>
                r.margin_pct_trail12 != null && r.margin_pct_trail12 < 0
                  ? "risk"
                  : r.margin_pct_trail12 != null && r.margin_pct_trail12 < 0.05
                  ? "warn"
                  : "",
            },
            {
              key: "kg_drop_pct",
              label: L.trend,
              render: (r) => pctFrac(r.kg_drop_pct),
              tone: (r) => (r.kg_drop_pct != null && r.kg_drop_pct > 0 ? "warn" : ""),
              hideMobile: true,
            },
          ]}
        />
      </section>

      <section className="panel">
        <SectionHeader title={L.lowSow} count={data.low_sow?.length ?? 0} tone="accent" />
        <Table
          rows={data.low_sow ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—", hideMobile: true },
            { key: "sow_pct", label: L.sow, render: (r) => pctPts(r.sow_pct) },
            { key: "main_competitor", label: L.competitor, render: (r) => r.main_competitor ?? "—" },
            {
              key: "estimated_total_purchase",
              label: L.wallet,
              render: (r) => num(r.estimated_total_purchase),
              hideMobile: true,
            },
          ]}
        />
      </section>
    </>
  );
}
