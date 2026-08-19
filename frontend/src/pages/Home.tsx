import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchHome, type HomeRow } from "../api";
import { L } from "../labels";
import { num, pctFrac, pctPts } from "../format";

function Table({
  rows,
  cols,
}: {
  rows: HomeRow[];
  cols: { key: keyof HomeRow; label: string; render: (r: HomeRow) => string }[];
}) {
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
              <th key={c.label}>{c.label}</th>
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
            >
              {cols.map((c) => (
                <td key={c.label} className={c.key === "customer_id" ? "mono" : undefined}>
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

export function HomePage() {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchHome>> | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let on = true;
    fetchHome()
      .then((d) => {
        if (on) setData(d);
      })
      .catch(() => {
        if (on) setErr(true);
      });
    return () => {
      on = false;
    };
  }, []);

  if (err) return <p className="err">{L.loadError}</p>;
  if (!data) return <p className="muted">…</p>;

  return (
    <>
      <h1>{L.home}</h1>
      <section className="panel">
        <h2>{L.atRisk}</h2>
        <Table
          rows={data.at_risk ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—" },
            { key: "kg_drop_pct", label: L.kgDrop, render: (r) => pctFrac(r.kg_drop_pct) },
            {
              key: "complaint_count_last3",
              label: L.complaints,
              render: (r) => num(r.complaint_count_last3),
            },
            {
              key: "at_risk_score",
              label: L.risk,
              render: (r) => (r.at_risk_score == null ? "—" : r.at_risk_score.toFixed(2)),
            },
          ]}
        />
      </section>
      <section className="panel">
        <h2>{L.whales}</h2>
        <Table
          rows={data.unprofitable_whales ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—" },
            { key: "revenue_trail12", label: L.revenue, render: (r) => num(r.revenue_trail12) },
            { key: "margin_pct_trail12", label: L.margin, render: (r) => pctFrac(r.margin_pct_trail12) },
            { key: "kg_drop_pct", label: L.trend, render: (r) => pctFrac(r.kg_drop_pct) },
          ]}
        />
      </section>
      <section className="panel">
        <h2>{L.lowSow}</h2>
        <Table
          rows={data.low_sow ?? []}
          cols={[
            { key: "customer_id", label: L.customerId, render: (r) => r.customer_id },
            { key: "segment", label: L.segment, render: (r) => r.segment ?? "—" },
            { key: "sow_pct", label: L.sow, render: (r) => pctPts(r.sow_pct) },
            { key: "main_competitor", label: L.competitor, render: (r) => r.main_competitor ?? "—" },
            {
              key: "estimated_total_purchase",
              label: L.wallet,
              render: (r) => num(r.estimated_total_purchase),
            },
          ]}
        />
      </section>
    </>
  );
}
