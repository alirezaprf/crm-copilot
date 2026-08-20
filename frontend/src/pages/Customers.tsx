import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchCustomers, type Scorecard } from "../api";
import { L } from "../labels";
import { dateShort, num, pctFrac, pctPts } from "../format";
import { useAsOf } from "../AsOfContext";

export function CustomersPage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Scorecard[] | null>(null);
  const [err, setErr] = useState(false);
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [st, setSt] = useState("");
  const { asOf } = useAsOf();

  useEffect(() => {
    let on = true;
    setRows(null);
    setErr(false);
    fetchCustomers(asOf)
      .then((d) => {
        if (on) setRows(d.customers);
      })
      .catch(() => {
        if (on) setErr(true);
      });
    return () => {
      on = false;
    };
  }, [asOf]);

  if (err) return <p className="err">{L.loadError}</p>;
  if (!rows) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  const filtered = rows.filter((r) => {
    if (q && !r.customer_id.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (seg && r.segment !== seg) return false;
    if (st && r.status !== st) return false;
    return true;
  });

  return (
    <>
      <div className="page-header">
        <h1>{L.customers}</h1>
        <span className="count-badge">{filtered.length}</span>
      </div>
      <div className="filters">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={L.search}
          aria-label={L.search}
        />
        <select value={seg} onChange={(e) => setSeg(e.target.value)} aria-label={L.segment}>
          <option value="">{L.segment}: {L.all}</option>
          <option value="A">A</option>
          <option value="B">B</option>
          <option value="C">C</option>
        </select>
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label={L.status}>
          <option value="">{L.status}: {L.all}</option>
          <option value="فعال">فعال</option>
          <option value="غیرفعال">غیرفعال</option>
        </select>
      </div>
      <section className="panel">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{L.customerId}</th>
                <th data-hide="mobile">{L.segment}</th>
                <th>{L.status}</th>
                <th data-hide="mobile">{L.kg}</th>
                <th>{L.kgDrop}</th>
                <th data-hide="mobile">{L.margin}</th>
                <th data-hide="mobile">{L.sow}</th>
                <th data-hide="mobile">{L.lastInvoice}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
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
                  <td className="mono">{r.customer_id}</td>
                  <td data-hide="mobile">{r.segment}</td>
                  <td>{r.status}</td>
                  <td className="num" data-hide="mobile">{num(r.kg_trail12)}</td>
                  <td className="num">{pctFrac(r.kg_drop_pct)}</td>
                  <td className="num" data-hide="mobile">{pctFrac(r.margin_pct_trail12)}</td>
                  <td className="num" data-hide="mobile">{pctPts(r.sow_pct)}</td>
                  <td className="mono" data-hide="mobile">{dateShort(r.last_invoice_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
