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


# --- rep briefing -------------------------------------------------------------

NO_ACTION = "بدون اقدام"


def _latest_crm_rows(raw: dict) -> pd.DataFrame:
    crm = raw["crm"].copy()
    crm["cid"] = crm["Customer_ID"].astype(str)
    crm = crm.sort_values("Record_Version").drop_duplicates("Interaction_ID", keep="last")
    return crm


def rep_list(raw: dict, metrics_map: dict) -> list[dict]:
    cust = raw["customers"]
    out = []
    for rep, grp in cust.groupby(cust["Sales_Rep_ID"].astype(str)):
        cids = grp["Customer_ID"].astype(str)
        at_risk = churn = 0
        for c in cids:
            m = metrics_map.get(c)
            if not m:
                continue
            if m["rfm"]["segment"] == SEG_AT_RISK:
                at_risk += 1
            if m["rfm"]["churn_flag"]:
                churn += 1
        out.append({
            "rep_id": rep,
            "customers": int(len(cids)),
            "at_risk": at_risk,
            "churn_flags": churn,
        })
    out.sort(key=lambda r: -r["at_risk"])
    return out


def rep_briefing(raw: dict, metrics_map: dict, seg_history: dict, rep_id: str) -> dict:
    cust = raw["customers"]
    mine = cust[cust["Sales_Rep_ID"].astype(str) == str(rep_id)]
    if mine.empty:
        return {}
    cids = [str(c) for c in mine["Customer_ID"]]

    # latest segment transition per customer, newest first
    changes = []
    for c in cids:
        hist = seg_history.get(c, [])
        prev = None
        last_change = None
        for e in hist:
            if e["segment"] != prev:
                last_change = e
                prev = e["segment"]
        if last_change:
            changes.append({"customer_id": c, **{k: str(v) for k, v in last_change.items()}})
    changes.sort(key=lambda x: x["month"], reverse=True)

    # open CRM commitments: latest version per interaction with a real next action
    crm = _latest_crm_rows(raw)
    mine_crm = crm[crm["cid"].isin(cids)]
    todo = mine_crm[mine_crm["Next_Action"].astype(str) != NO_ACTION].copy()
    todo["t"] = pd.to_datetime(todo["Event_Time"], errors="coerce")
    ref = pd.to_datetime(raw["crm"]["Event_Time"], errors="coerce").max()
    todo = todo.sort_values("t", ascending=False).head(10)
    actions = [
        {
            "customer_id": str(r["cid"]),
            "interaction_id": str(r["Interaction_ID"]),
            "event_time": None if pd.isna(r["t"]) else r["t"].strftime("%Y-%m-%d"),
            "age_days": None if pd.isna(r["t"]) else int((ref - r["t"]).days),
            "interaction_type": str(r["Interaction_Type"]),
            "next_action": str(r["Next_Action"]),
            "summary": str(r["Summary_Text"])[:160],
        }
        for _, r in todo.iterrows()
    ]

    # visit priority: at-risk segment, churn signal, open complaints, value
    cmp_ = raw["complaints"]
    open_cmp = cmp_[cmp_["Resolved_At"].isna()]
    open_by_cid = open_cmp.groupby(open_cmp["Customer_ID"].astype(str))
    scored = []
    for c in cids:
        m = metrics_map.get(c)
        if not m:
            continue
        seg = m["rfm"]["segment"]
        open_n = int(open_by_cid.size().get(c, 0)) if len(open_cmp) else 0
        score = (
            3 * (seg == SEG_AT_RISK)
            + 2 * bool(m["rfm"]["churn_flag"])
            + 2 * (open_n > 0)
            + (m["value"]["revenue_rank_pct"] or 0)
        )
        scored.append((score, c, m, seg, open_n))
    scored.sort(key=lambda x: -x[0])

    visits = []
    for score, c, m, seg, open_n in scored[:3]:
        rows = open_cmp[open_cmp["Customer_ID"].astype(str) == c]
        complaints = [
            {"complaint_id": str(r["Complaint_ID"]), "title": str(r["Complaint_Title"]), "severity": str(r["Severity"])}
            for _, r in rows.head(3).iterrows()
        ]
        last_touch = mine_crm[mine_crm["cid"] == c].sort_values("Event_Time").tail(1)
        touch = None
        if not last_touch.empty:
            r = last_touch.iloc[0]
            t = pd.to_datetime(r["Event_Time"], errors="coerce")
            touch = {
                "event_time": None if pd.isna(t) else t.strftime("%Y-%m-%d"),
                "summary": str(r["Summary_Text"])[:160],
                "next_action": str(r["Next_Action"]),
            }
        reco = offer_reco(raw, c, m["value"]["margin_pct"])
        visits.append({
            "customer_id": c,
            "segment": seg,
            "churn_flag": bool(m["rfm"]["churn_flag"]),
            "churn_ratio": m["rfm"]["churn_ratio"],
            "revenue": m["value"]["revenue"],
            "margin_pct": m["value"]["margin_pct"],
            "open_complaints": open_n,
            "complaints": complaints,
            "last_touch": touch,
            "offer": reco["recommendations"][0] if reco["recommendations"] else None,
        })

    return {
        "rep_id": str(rep_id),
        "customer_count": len(cids),
        "segment_changes": changes[:8],
        "open_actions": actions,
        "visits": visits,
    }
