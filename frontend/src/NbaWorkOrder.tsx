import type { NbaPayload } from "./api";
import { Chip } from "./Chip";
import { L } from "./labels";
import { pctFrac } from "./format";
import "./NbaWorkOrder.css";

export function NbaWorkOrder({
  nba,
  onCite,
}: {
  nba: NbaPayload;
  onCite?: (kind: string, id: string) => void;
}) {
  return (
    <section className={`wo ${nba.urgency === "risk" ? "risk-urgency" : ""}`} aria-label={L.summaryNba}>
      <span className={`stamp ${nba.urgency === "risk" ? "risk" : ""}`}>{L.stamp}</span>
      <h2>{L.summaryNba}</h2>
      <p className="sum">{nba.summary}</p>
      <dl>
        <div className="field">
          <dt>{L.why}</dt>
          <dd>
            {nba.why.length === 0 ? (
              <p className="muted">{nba.action}</p>
            ) : (
              <ul>
                {nba.why.map((b) => (
                  <li key={b.text}>
                    {b.text}{" "}
                    {b.citations.map((c) => (
                      <Chip key={`${c.kind}-${c.id}`} kind={c.kind} id={c.id} onCite={onCite} />
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div className="field">
          <dt>{L.doThis}</dt>
          <dd className="action">{nba.action}</dd>
        </div>
        <div className="field">
          <dt>{L.moneyGate}</dt>
          <dd>
            <div className="money-row">
              <span>
                {L.discountOk}{" "}
                <strong className={`yn ${nba.money.discount_ok ? "yes" : "no"}`}>
                  {nba.money.discount_ok ? L.yes : L.no}
                </strong>
              </span>
              <span>
                {L.extendOk}{" "}
                <strong className={`yn ${nba.money.extend_terms_ok ? "yes" : "no"}`}>
                  {nba.money.extend_terms_ok ? L.yes : L.no}
                </strong>
              </span>
              <span>
                {L.margin}{" "}
                <span className="num">{pctFrac(nba.money.margin_pct_trail12)}</span>
              </span>
            </div>
            <p className="muted">{nba.money.note}</p>
          </dd>
        </div>
      </dl>
    </section>
  );
}
