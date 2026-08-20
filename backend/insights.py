"""Demo insight features for the explorer: backtest, offer recommender,
voice-of-customer themes, rep briefing.

All whole-history, evidence-cited, and honest about being empirical lookups —
no predictions, no models. Built to show what CAN be built.
"""

from __future__ import annotations

import pandas as pd

from metrics import SEG_AT_RISK

CHURN_HORIZON = 6  # months without any new invoice = churned


def _inv_months(raw: dict) -> pd.DataFrame:
    inv = raw["invoices"]
    return pd.DataFrame({
        "cid": inv["Customer_ID"].astype(str),
        "m": pd.to_datetime(inv["Available_At"], errors="coerce").dt.to_period("M"),
    }).dropna()


def backtest_overview(raw: dict, seg_history: dict) -> dict:
    """Months eligible for a backtest run: have at-risk flags AND a full
    outcome horizon inside the data."""
    inv = _inv_months(raw)
    last_m = inv["m"].max()
    flagged_per_month: dict[str, int] = {}
    for hist in seg_history.values():
        for e in hist:
            if e["segment"] == SEG_AT_RISK:
                flagged_per_month[e["month"]] = flagged_per_month.get(e["month"], 0) + 1
    months = []
    for m, n in sorted(flagged_per_month.items()):
        horizon_end = pd.Period(m, freq="M") + CHURN_HORIZON
        if horizon_end <= last_m:
            months.append({"month": m, "flagged": n})
    return {"horizon_months": CHURN_HORIZON, "months": months}


def backtest(raw: dict, seg_history: dict, month: str) -> dict:
    """Flag at-risk customers with only month-end knowledge, then check who
    actually went silent in the following CHURN_HORIZON months."""
    per = pd.Period(month, freq="M")
    horizon_end = per + CHURN_HORIZON
    inv = _inv_months(raw)
    last_m = inv["m"].max()
    truncated = horizon_end > last_m

    flagged = [
        cid for cid, hist in seg_history.items()
        if any(e["month"] == month and e["segment"] == SEG_AT_RISK for e in hist)
    ]
    # peers: active in the 6 months up to the flag date, not flagged
    recent = inv[(inv["m"] > per - 6) & (inv["m"] <= per)]
    active = set(recent["cid"])
    peers = sorted(active - set(flagged))

    future = inv[(inv["m"] > per) & (inv["m"] <= horizon_end)]
    returned = set(future["cid"])

    sales = raw["sales"]
    rev = pd.to_numeric(sales["Total_Amount"], errors="coerce").groupby(
        sales["Customer_ID"].astype(str)
    ).sum()
    last_inv_before = (
        inv[inv["m"] <= per].groupby("cid")["m"].max().astype(str).to_dict()
    )
    first_after = future.groupby("cid")["m"].min().astype(str).to_dict()

    rows = []
    for cid in flagged:
        churned = cid not in returned
        rows.append({
            "customer_id": cid,
            "churned": churned,
            "revenue": round(float(rev.get(cid, 0.0)), 0),
            "last_invoice_month": last_inv_before.get(cid),
            "returned_month": first_after.get(cid),
        })
    rows.sort(key=lambda r: (not r["churned"], -r["revenue"]))

    churned_n = sum(1 for r in rows if r["churned"])
    peer_churned = sum(1 for c in peers if c not in returned)
    precision = churned_n / len(flagged) if flagged else None
    baseline = peer_churned / len(peers) if peers else None
    return {
        "month": month,
        "horizon_months": CHURN_HORIZON,
        "truncated": bool(truncated),
        "flagged": len(flagged),
        "churned": churned_n,
        "precision": None if precision is None else round(precision, 3),
        "peers_active": len(peers),
        "peers_churned": peer_churned,
        "baseline_churn": None if baseline is None else round(baseline, 3),
        "lift": None if not precision or not baseline else round(precision / baseline, 1),
        "customers": rows,
    }
