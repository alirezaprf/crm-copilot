import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { fetchProduct } from "../api";
import { L } from "../labels";
import { dateShort, num, pctFrac } from "../format";

export function ProductDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchProduct>> | null>(null);
  const [err, setErr] = useState<"load" | "missing" | null>(null);

  useEffect(() => {
    if (!id) return;
    let on = true;
    setData(null);
    setErr(null);
    fetchProduct(id)
      .then((d) => {
        if (on) setData(d);
      })
      .catch((e: Error) => {
        if (on) setErr(e.message === "404" ? "missing" : "load");
      });
    return () => {
      on = false;
    };
  }, [id]);

  if (err === "missing") return <p className="err">{L.notFound}</p>;
  if (err) return <p className="err">{L.loadError}</p>;
  if (!data) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  const p = data.product;
  return (
    <>
      <Link to="/products" className="back-link">
        {L.backProducts}
      </Link>
      <div className="page-header">
        <h1 className="mono">{p.product_id}</h1>
      </div>
      {(p.product_name || p.product_family || p.denier_subgroup) && (
        <p className="muted" style={{ marginBlockEnd: "1.25rem", fontSize: "0.875rem" }}>
          {[p.product_name, p.product_family, p.denier_subgroup].filter(Boolean).join(" · ")}
        </p>
      )}
      <div className="kpi-row">
        <div className="kpi">
          <span className="lbl">{L.kg}</span>
          <span className="val num">{num(p.kg)}</span>
        </div>
        <div className={`kpi ${p.margin_pct != null && p.margin_pct < 0.05 ? "warn" : ""}`}>
          <span className="lbl">{L.margin}</span>
          <span className="val num">{pctFrac(p.margin_pct)}</span>
        </div>
        <div className="kpi">
          <span className="lbl">{L.complaintRate}</span>
          <span className="val num">{pctFrac(p.complaint_rate)}</span>
        </div>
        <div className="kpi">
          <span className="lbl">{L.buyers}</span>
          <span className="val num">{num(p.buyer_count)}</span>
        </div>
      </div>

      <section className="panel">
        <div className="section-label"><h2>{L.buyers}</h2></div>
        {data.buyers.length === 0 ? (
          <p className="empty">{L.emptyBuyers}</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>{L.customerId}</th>
                <th>{L.kg}</th>
                <th>{L.revenue}</th>
              </tr>
            </thead>
            <tbody>
              {data.buyers.map((b) => (
                <tr
                  key={b.customer_id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => nav(`/customers/${encodeURIComponent(b.customer_id)}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      nav(`/customers/${encodeURIComponent(b.customer_id)}`);
                    }
                  }}
                >
                  <td className="mono">{b.customer_id}</td>
                  <td className="num">{num(b.kg)}</td>
                  <td className="num">{num(b.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <div className="section-label"><h2>{L.complaints}</h2></div>
        {data.complaints.length === 0 ? (
          <p className="empty">{L.emptyComplaints}</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Complaint_ID</th>
                <th>{L.customerId}</th>
                <th>شدت</th>
                <th>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {data.complaints.map((c) => (
                <tr key={c.complaint_id}>
                  <td className="mono">{c.complaint_id}</td>
                  <td className="mono">{c.customer_id}</td>
                  <td>{c.severity}</td>
                  <td>{c.complaint_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <div className="section-label"><h2>{L.lots}</h2></div>
        {data.lots.length === 0 ? (
          <p className="empty">{L.emptyLots}</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Lot_ID</th>
                <th>{L.kg}</th>
                <th>{L.lastInvoice}</th>
              </tr>
            </thead>
            <tbody>
              {data.lots.map((l) => (
                <tr key={l.lot_id}>
                  <td className="mono">{l.lot_id}</td>
                  <td className="num">{num(l.kg)}</td>
                  <td className="mono">{dateShort(l.last_sale_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
