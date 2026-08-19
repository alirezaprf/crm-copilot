import type { ChainRow } from "./api";
import { Chip } from "./Chip";
import { L } from "./labels";
import "./QualityChain.css";

function qcLabel(row: ChainRow): string {
  if (row.qc_fail === true) return L.qcFail;
  if (row.qc_fail === false) return L.qcPass;
  return L.qcMissing;
}

export function QualityChain({
  rows,
  onCite,
}: {
  rows: ChainRow[];
  onCite?: (kind: string, id: string) => void;
}) {
  if (rows.length === 0) {
    return <p className="empty">{L.emptyComplaints}</p>;
  }
  const first = rows[0];
  return (
    <div className="chain">
      <div className="stepper" aria-hidden="true">
        <div className="step">
          <span className="k">شکایت</span>
          <span className="v">{first.complaint_id ?? "—"}</span>
        </div>
        <div className="connector" />
        <div className="step">
          <span className="k">ردیف فروش</span>
          <span className="v">{first.sales_line_id ?? "—"}</span>
        </div>
        <div className="connector" />
        <div className="step">
          <span className="k">لات</span>
          <span className="v">{first.lot_id ?? "—"}</span>
        </div>
        <div className="connector" />
        <div className={`step ${first.qc_fail === true ? "warn" : ""}`}>
          <span className="k">کنترل کیفی</span>
          <span className="v">{qcLabel(first)}</span>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data chain-table">
          <thead>
            <tr>
              <th>Complaint_ID</th>
              <th>Sales_Line_ID</th>
              <th>Lot_ID</th>
              <th>شدت</th>
              <th>وضعیت</th>
              <th>QC</th>
            </tr>
          </thead>
          <tbody>
              {rows.map((r, i) => (
                <tr
                  key={`${r.complaint_id}-${r.sales_line_id}-${i}`}
                  data-cite={`complaint_id:${r.complaint_id ?? ""}`}
                >
                  <td>
                    {r.complaint_id ? (
                      <Chip kind="complaint_id" id={r.complaint_id} onCite={onCite} />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="mono">{r.sales_line_id ?? "—"}</td>
                  <td data-cite={r.lot_id ? `lot_id:${r.lot_id}` : undefined}>
                    {r.lot_id ? <Chip kind="lot_id" id={r.lot_id} onCite={onCite} /> : "—"}
                  </td>
                  <td>{r.severity ?? "—"}</td>
                  <td>{r.complaint_status ?? "—"}</td>
                  <td className={r.qc_fail === true ? "fail" : r.qc_fail === false ? "pass" : ""}>{qcLabel(r)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function flashCite(kind: string, id: string) {
  const el = (
    document.querySelector(`[data-cite="${kind}:${id}"]`) ??
    document.getElementById(`row-${kind}-${id}`) ??
    (kind === "month" ? document.getElementById("trend-panel") : null)
  ) as HTMLElement | null;
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}
