import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getLotRadar, getLotDetail, type LotRadarRow, type LotCustomerRow } from "../api";
import { L } from "../labels";
import { num } from "../format";
import { useAsOf } from "../AsOfContext";
import "./Lots.css";

function QcBadge({ result }: { result: string | null }) {
  if (!result) return <span className="badge badge-dim">{L.qcMissing}</span>;
  const fail = result === "رد" || result.toLowerCase() === "fail";
  return <span className={`badge ${fail ? "badge-risk" : "badge-ok"}`}>{result}</span>;
}

function LotDetailPanel({ lotId, onClose, asOf }: { lotId: string; onClose: () => void; asOf: string | null }) {
  const [rows, setRows] = useState<LotCustomerRow[] | null>(null);
  const nav = useNavigate();

  useEffect(() => {
    let on = true;
    getLotDetail(lotId, asOf).then((d) => { if (on) setRows(d.rows); }).catch(() => { if (on) setRows([]); });
    return () => { on = false; };
  }, [lotId, asOf]);

  return (
    <div className="lot-detail-overlay" role="dialog" aria-modal="true" aria-label={`جزئیات ${lotId}`}>
      <div className="lot-detail-panel">
        <div className="lot-detail-header">
          <span className="mono">{lotId}</span>
          <button className="close-btn" onClick={onClose} aria-label="بستن">✕</button>
        </div>
        {rows == null ? (
          <p className="muted">در حال بارگذاری…</p>
        ) : rows.length === 0 ? (
          <p className="empty">{L.emptyLotRadar}</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>{L.customerId}</th>
                  <th>فاکتور</th>
                  <th>{L.kg}</th>
                  <th>شکایت</th>
                  <th>{L.lotQcStatus}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="mono">{r.customer_id ?? "—"}</td>
                    <td className="mono">{r.invoice_no ?? "—"}</td>
                    <td>{num(r.return_qty)}</td>
                    <td className="mono">{r.complaint_id ?? "—"}</td>
                    <td><QcBadge result={r.lab_result} /></td>
                    <td>
                      {r.customer_id && (
                        <button
                          className="link-btn"
                          onClick={() => nav(`/customers/${encodeURIComponent(r.customer_id!)}`)}
                        >
                          ۳۶۰ →
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function LotsPage() {
  const [data, setData] = useState<{ lots: LotRadarRow[] } | null>(null);
  const [err, setErr] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const nav = useNavigate();
  const { asOf } = useAsOf();

  useEffect(() => {
    let on = true;
    setData(null);
    setErr(false);
    getLotRadar(asOf)
      .then((d) => { if (on) setData(d); })
      .catch(() => { if (on) setErr(true); });
    return () => { on = false; };
  }, [asOf]);

  if (err) return <p className="err">{L.loadError}</p>;
  if (!data) return <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>در حال بارگذاری…</p>;

  const lots = data.lots ?? [];

  return (
    <>
      {selected && (
        <LotDetailPanel lotId={selected} onClose={() => setSelected(null)} asOf={asOf} />
      )}

      <div className="page-header">
        <h1>{L.lotRadar}</h1>
        {lots.length > 0 && (
          <span className="alarm-chip">{lots.length} لات خطرناک</span>
        )}
      </div>

      {lots.length === 0 ? (
        <div className="panel">
          <p className="empty">{L.emptyLotRadar}</p>
        </div>
      ) : (
        <section className="panel">
          <div className="section-label risk">
            <h2>لات‌های QC رد — بدون شکایت</h2>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>{L.lotId}</th>
                  <th>{L.lotProduct}</th>
                  <th>{L.lotAffected}</th>
                  <th>{L.lotKg}</th>
                  <th>{L.lotQcStatus}</th>
                  <th>{L.lotAction}</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((lot) => (
                  <tr key={lot.lot_id} className="clickable" onClick={() => setSelected(lot.lot_id)}>
                    <td className="mono">{lot.lot_id}</td>
                    <td className="mono">{lot.product_id ?? "—"}</td>
                    <td className={lot.affected_customers > 1 ? "risk" : ""}>{lot.affected_customers}</td>
                    <td>{num(lot.total_kg)}</td>
                    <td><QcBadge result={lot.lab_result} /></td>
                    <td>
                      <button
                        className="link-btn"
                        onClick={(e) => { e.stopPropagation(); setSelected(lot.lot_id); }}
                      >
                        جزئیات
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
