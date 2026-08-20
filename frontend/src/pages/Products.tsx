import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchProducts, type ProductCard } from "../api";
import { L } from "../labels";
import { num, pctFrac } from "../format";
import { useAsOf } from "../AsOfContext";

export function ProductsPage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<ProductCard[] | null>(null);
  const [err, setErr] = useState(false);
  const [q, setQ] = useState("");
  const { asOf } = useAsOf();

  useEffect(() => {
    let on = true;
    setRows(null);
    setErr(false);
    fetchProducts(asOf)
      .then((d) => {
        if (on) setRows(d.products);
      })
      .catch(() => {
        if (on) setErr(true);
      });
    return () => {
      on = false;
    };
  }, [asOf]);

  if (err) return <p className="err">⚠ {L.loadError}</p>;
  if (!rows) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  const filtered = rows.filter((r) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return (
      r.product_id.toLowerCase().includes(needle) ||
      (r.product_name ?? "").toLowerCase().includes(needle)
    );
  });

  return (
    <>
      <div className="page-header">
        <h1>{L.products}</h1>
        <span className="count-badge">{filtered.length}</span>
      </div>
      <div className="filters">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L.search} aria-label={L.search} />
      </div>
      <section className="panel">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Product_ID</th>
                <th>نام</th>
                <th data-hide="mobile">{L.kg}</th>
                <th>{L.margin}</th>
                <th data-hide="mobile">{L.complaintRate}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr
                  key={r.product_id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => nav(`/products/${encodeURIComponent(r.product_id)}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      nav(`/products/${encodeURIComponent(r.product_id)}`);
                    }
                  }}
                >
                  <td className="mono">{r.product_id}</td>
                  <td>{r.product_name ?? "—"}</td>
                  <td className="num" data-hide="mobile">{num(r.kg)}</td>
                  <td className="num">{pctFrac(r.margin_pct)}</td>
                  <td className="num" data-hide="mobile">{pctFrac(r.complaint_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
