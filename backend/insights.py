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


# --- offer recommender --------------------------------------------------------

DISCOUNT_BANDS = [(0.0, 0.03, "کمتر از ۳٪"), (0.03, 0.06, "۳ تا ۶٪"), (0.06, 1.0, "بیش از ۶٪")]
MIN_SAMPLE = 8
ACCEPTED = "قبول"
DECIDED = {"قبول", "رد", "منقضی‌شده"}


def _band(x: float) -> str | None:
    for lo, hi, label in DISCOUNT_BANDS:
        if lo <= x < hi:
            return label
    return None


def offer_reco(raw: dict, customer_id: str, margin_pct: float | None) -> dict:
    """Empirical offer recommendation: what did customers LIKE this one accept?

    Peers = same Customer_Segment + same revenue quartile. Win rate per
    offer type x discount band over peers' decided offers. No model — a
    lookup with receipts.
    """
    cid = str(customer_id)
    cust = raw["customers"]
    seg_map = dict(zip(cust["Customer_ID"].astype(str), cust["Customer_Segment"].astype(str)))
    segment = seg_map.get(cid)

    sales = raw["sales"]
    rev = pd.to_numeric(sales["Total_Amount"], errors="coerce").groupby(
        sales["Customer_ID"].astype(str)
    ).sum()
    quartile = pd.qcut(rev.rank(method="first"), 4, labels=[1, 2, 3, 4])
    my_q = int(quartile.get(cid)) if cid in quartile.index else None

    peers = {
        c for c in rev.index
        if seg_map.get(c) == segment and (my_q is None or int(quartile[c]) == my_q)
    }
    peers.discard(cid)

    off = raw["offers"].copy()
    off["cid"] = off["Customer_ID"].astype(str)
    off["disc"] = pd.to_numeric(off["Offer_Discount_Pct"], errors="coerce")
    off["band"] = off["disc"].map(lambda x: None if pd.isna(x) else _band(float(x)))
    decided = off[off["Result"].astype(str).isin(DECIDED)]
    pool = decided[decided["cid"].isin(peers)]

    recos = []
    for (otype, band), grp in pool.groupby(["Offer_Type", "band"]):
        n = len(grp)
        if n < MIN_SAMPLE:
            continue
        wins = grp[grp["Result"].astype(str) == ACCEPTED]
        win_rate = len(wins) / n
        avg_disc = wins["disc"].mean() if not wins.empty else grp["disc"].mean()
        evidence = wins.sort_values("Offer_Date", ascending=False)["Offer_ID"].astype(str).head(3).tolist()
        recos.append({
            "offer_type": str(otype),
            "band": str(band),
            "win_rate": round(win_rate, 3),
            "n": int(n),
            "accepted": int(len(wins)),
            "avg_discount": None if pd.isna(avg_disc) else round(float(avg_disc), 4),
            "evidence_offers": evidence,
            "over_margin": bool(
                margin_pct is not None and avg_disc is not None
                and not pd.isna(avg_disc) and float(avg_disc) > margin_pct
            ),
        })
    recos.sort(key=lambda r: -r["win_rate"])

    own = off[off["cid"] == cid]
    own_decided = own[own["Result"].astype(str).isin(DECIDED)]
    own_accepted = own_decided[own_decided["Result"].astype(str) == ACCEPTED]

    return {
        "customer_id": cid,
        "segment": segment,
        "revenue_quartile": my_q,
        "peer_count": len(peers),
        "pool_offers": int(len(pool)),
        "margin_pct": margin_pct,
        "own_offers": int(len(own)),
        "own_decided": int(len(own_decided)),
        "own_accepted": int(len(own_accepted)),
        "own_accept_rate": (
            round(len(own_accepted) / len(own_decided), 3) if len(own_decided) else None
        ),
        "recommendations": recos[:3],
    }
