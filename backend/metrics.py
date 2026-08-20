"""Marketing metrics per customer, for the data explorer.

Whole-history metrics vectorized over all customers at once so they can be
precomputed at startup. Reference date for recency = the latest sale date
anywhere in the workbook. Historic value only — predicted CLV is out of
scope for this project by design.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from engine import BOUNCED_YES, LAB_FAIL, line_profit

OFFER_ACCEPTED = "قبول"
OFFER_DECIDED = {"قبول", "رد", "منقضی‌شده"}
DEV_APPROVED = "نمونه تأیید"

SEG_CHAMPION = "طلایی"
SEG_LOYAL = "وفادار"
SEG_PROMISING = "امیدبخش"
SEG_AT_RISK = "در خطر ریزش (باارزش)"
SEG_HIBERNATING = "راکد"
SEG_ATTENTION = "نیازمند توجه"


def _score(series: pd.Series, higher_is_better: bool) -> pd.Series:
    """1-5 quintile score by rank; NaN stays NaN."""
    pct = series.rank(pct=True)
    if not higher_is_better:
        pct = 1 - pct + 1 / max(len(series), 1)
    return np.ceil(pct * 5).clip(1, 5)


def _segment(r, f, m) -> str | None:
    if pd.isna(r) or pd.isna(f) or pd.isna(m):
        return None
    fm = (f + m) / 2
    if r >= 4 and fm >= 4:
        return SEG_CHAMPION
    if r >= 3 and fm >= 3:
        return SEG_LOYAL
    if r >= 4:
        return SEG_PROMISING
    if r <= 2 and fm >= 4:
        return SEG_AT_RISK
    if r <= 2 and fm <= 2:
        return SEG_HIBERNATING
    return SEG_ATTENTION


def _r(v, digits=1):
    """Round to a JSON-friendly float, None-safe."""
    try:
        if v is None or pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    x = float(v)
    if np.isinf(x):
        return None
    return round(x, digits)


def _d(v) -> str | None:
    return None if pd.isna(v) else v.strftime("%Y-%m-%d")


def customer_metrics(raw: dict, ref_date=None) -> dict:
    """Metrics dict per Customer_ID. Vectorized, about 1s for the workbook.

    ref_date anchors recency ("today"); defaults to the latest sale date in
    the frames given — pass the as_of date when frames are as-of filtered.
    """
    lines = line_profit(raw["sales"], raw["actual_costs"], raw["monthly_cost"])
    lines["cid"] = lines["Customer_ID"].astype(str)
    sale_date = pd.to_datetime(lines["Sales_Date"], errors="coerce")
    ref_date = pd.Timestamp(ref_date) if ref_date is not None else sale_date.max()

    g = lines.groupby("cid")
    base = pd.DataFrame({
        "revenue": g["Total_Amount"].sum(),
        "kg": g["Quantity"].sum(),
        "gross_profit": g["gross_profit"].sum(min_count=1),
        "returned_amount": g["Returned_Amount"].sum(),
        "line_count": g.size(),
        "active_months": g["Month_Key"].nunique(),
        "product_count": g["Product_ID"].nunique(),
        "family_count": g["Product_Family"].nunique(),
        "first_sale": sale_date.groupby(lines["cid"]).min(),
        "last_sale": sale_date.groupby(lines["cid"]).max(),
    })
    base["revenue_with_cost"] = (
        lines.loc[~lines["cost_missing"]].groupby("cid")["Total_Amount"].sum()
    )
    base["margin_pct"] = (base["gross_profit"] / base["revenue_with_cost"]).where(
        base["revenue_with_cost"] > 0
    )

    inv = raw["invoices"].copy()
    inv["cid"] = inv["Customer_ID"].astype(str)
    inv["d"] = pd.to_datetime(inv["Invoice_Date"], errors="coerce")
    base["frequency"] = inv.groupby("cid").size()
    # mean days between consecutive invoices
    base["avg_interval_days"] = (
        inv.sort_values("d").groupby("cid")["d"].agg(lambda s: s.diff().dt.days.mean())
    )

    base["recency_days"] = (ref_date - base["last_sale"]).dt.days
    base["tenure_days"] = (base["last_sale"] - base["first_sale"]).dt.days
    base["aov"] = base["revenue"] / base["frequency"]
    base["lines_per_invoice"] = base["line_count"] / base["frequency"]
    base["monthly_revenue"] = base["revenue"] / base["active_months"]

    col = raw["collections"].copy()
    col["cid"] = col["Customer_ID"].astype(str)
    col["delay"] = pd.to_numeric(col["Delay_Days"], errors="coerce")
    cg = col.groupby("cid")
    base["avg_delay_days"] = cg["delay"].mean()
    base["on_time_pct"] = cg["delay"].agg(lambda s: (s <= 0).mean())
    base["bounced_count"] = (
        col[col["Bounced_Check"].astype(str) == BOUNCED_YES].groupby("cid").size()
    )
    base["collected"] = cg["Collected_Amount"].sum()

    cmp_ = raw["complaints"].copy()
    cmp_["cid"] = cmp_["Customer_ID"].astype(str)
    base["complaint_count"] = cmp_.groupby("cid").size()
    base["open_complaints"] = cmp_[cmp_["Resolved_At"].isna()].groupby("cid").size()

    q = raw["lab_quality"].merge(
        raw["sales"][["Sales_Line_ID", "Customer_ID"]], on="Sales_Line_ID", how="inner"
    )
    q["cid"] = q["Customer_ID"].astype(str)
    base["qc_records"] = q.groupby("cid").size()
    base["qc_fails"] = q[q["Lab_Result"].astype(str) == LAB_FAIL].groupby("cid").size()

    off = raw["offers"].copy()
    off["cid"] = off["Customer_ID"].astype(str)
    base["offer_count"] = off.groupby("cid").size()
    decided = off[off["Result"].astype(str).isin(OFFER_DECIDED)]
    base["offers_decided"] = decided.groupby("cid").size()
    base["offers_accepted"] = (
        decided[decided["Result"].astype(str) == OFFER_ACCEPTED].groupby("cid").size()
    )

    crm = raw["crm"].copy()
    crm["cid"] = crm["Customer_ID"].astype(str)
    base["crm_count"] = crm.groupby("cid")["Interaction_ID"].nunique()
    base["last_crm"] = (
        pd.to_datetime(crm["Event_Time"], errors="coerce").groupby(crm["cid"]).max()
    )

    dev = raw["dev_requests"].copy()
    dev["cid"] = dev["Customer_ID"].astype(str)
    base["dev_count"] = dev.groupby("cid").size()
    base["dev_approved"] = (
        dev[dev["Status"].astype(str) == DEV_APPROVED].groupby("cid").size()
    )

    sow = raw["share_of_wallet"].copy()
    sow["cid"] = sow["Customer_ID"].astype(str)
    est = pd.to_numeric(sow["Estimated_Total_Purchase"], errors="coerce")
    naf = pd.to_numeric(sow["Company_Purchase"], errors="coerce")
    sow["share"] = (naf / est).where(est > 0)
    base["sow_avg_pct"] = sow.groupby("cid")["share"].mean()
    last_sow = sow.sort_values("Month_Key").drop_duplicates("cid", keep="last").set_index("cid")
    base["sow_last_pct"] = last_sow["share"]
    base["main_competitor"] = last_sow["Main_Competitor"]

    count_cols = (
        "bounced_count", "complaint_count", "open_complaints", "qc_records",
        "qc_fails", "offer_count", "offers_decided", "offers_accepted",
        "crm_count", "dev_count", "dev_approved", "frequency",
    )
    for c in count_cols:
        base[c] = base[c].fillna(0)

    base["complaints_per_100_inv"] = (
        base["complaint_count"] / base["frequency"] * 100
    ).where(base["frequency"] > 0)
    base["qc_fail_rate"] = (base["qc_fails"] / base["qc_records"]).where(base["qc_records"] > 0)
    base["return_rate"] = (base["returned_amount"] / base["revenue"]).where(base["revenue"] > 0)
    base["offer_accept_rate"] = (
        base["offers_accepted"] / base["offers_decided"]
    ).where(base["offers_decided"] > 0)
    base["collected_pct"] = (base["collected"].fillna(0) / base["revenue"]).where(base["revenue"] > 0)
    base["outstanding"] = base["revenue"] - base["collected"].fillna(0)

    base["r_score"] = _score(base["recency_days"], higher_is_better=False)
    base["f_score"] = _score(base["frequency"], higher_is_better=True)
    base["m_score"] = _score(base["revenue"], higher_is_better=True)
    base["revenue_rank_pct"] = base["revenue"].rank(pct=True)
    base["profit_rank_pct"] = base["gross_profit"].rank(pct=True)

    # churn signal, no prediction: silent for over 2x their own usual gap
    base["churn_ratio"] = (base["recency_days"] / base["avg_interval_days"]).where(
        base["avg_interval_days"] > 0
    )

    # peer benchmark: segment medians for the metrics a rep compares
    seg_map = (
        raw["customers"].assign(cid=raw["customers"]["Customer_ID"].astype(str))
        .set_index("cid")["Customer_Segment"]
    )
    base["segment"] = seg_map
    seg_median = base.groupby("segment")[
        ["margin_pct", "avg_delay_days", "complaints_per_100_inv", "aov", "sow_avg_pct"]
    ].median()

    ref = ref_date.strftime("%Y-%m-%d")
    out: dict[str, dict] = {}
    for cid, r in base.iterrows():
        rs, fs, ms = r["r_score"], r["f_score"], r["m_score"]
        seg = r.get("segment")
        med = seg_median.loc[seg] if seg in seg_median.index else None
        churn = r["churn_ratio"]
        out[str(cid)] = {
            "reference_date": ref,
            "rfm": {
                "recency_days": _r(r["recency_days"], 0),
                "frequency": _r(r["frequency"], 0),
                "monetary": _r(r["revenue"], 0),
                "r_score": _r(rs, 0),
                "f_score": _r(fs, 0),
                "m_score": _r(ms, 0),
                "segment": _segment(rs, fs, ms),
                "churn_ratio": _r(churn, 1),
                "churn_flag": bool(not pd.isna(churn) and churn > 2),
            },
            "benchmark": None if med is None else {
                "segment": str(seg),
                "margin_pct_median": _r(med["margin_pct"], 4),
                "avg_delay_median": _r(med["avg_delay_days"], 1),
                "complaints_per_100_median": _r(med["complaints_per_100_inv"], 1),
                "aov_median": _r(med["aov"], 0),
                "sow_avg_median": _r(med["sow_avg_pct"], 3),
            },
            "value": {
                "revenue": _r(r["revenue"], 0),
                "kg": _r(r["kg"], 0),
                "clv_historic": _r(r["gross_profit"], 0),
                "margin_pct": _r(r["margin_pct"], 4),
                "aov": _r(r["aov"], 0),
                "monthly_revenue": _r(r["monthly_revenue"], 0),
                "revenue_rank_pct": _r(r["revenue_rank_pct"], 3),
                "profit_rank_pct": _r(r["profit_rank_pct"], 3),
            },
            "behavior": {
                "first_sale": _d(r["first_sale"]),
                "last_sale": _d(r["last_sale"]),
                "tenure_days": _r(r["tenure_days"], 0),
                "active_months": _r(r["active_months"], 0),
                "avg_interval_days": _r(r["avg_interval_days"], 1),
                "lines_per_invoice": _r(r["lines_per_invoice"], 1),
                "product_count": _r(r["product_count"], 0),
                "family_count": _r(r["family_count"], 0),
            },
            "payment": {
                "avg_delay_days": _r(r["avg_delay_days"], 1),
                "on_time_pct": _r(r["on_time_pct"], 3),
                "bounced_count": _r(r["bounced_count"], 0),
                "collected_pct": _r(r["collected_pct"], 3),
                "outstanding": _r(r["outstanding"], 0),
            },
            "quality": {
                "complaint_count": _r(r["complaint_count"], 0),
                "open_complaints": _r(r["open_complaints"], 0),
                "complaints_per_100_inv": _r(r["complaints_per_100_inv"], 1),
                "qc_fail_rate": _r(r["qc_fail_rate"], 3),
                "return_rate": _r(r["return_rate"], 4),
                "returned_amount": _r(r["returned_amount"], 0),
            },
            "engagement": {
                "crm_count": _r(r["crm_count"], 0),
                "last_crm": _d(r["last_crm"]),
                "offer_count": _r(r["offer_count"], 0),
                "offer_accept_rate": _r(r["offer_accept_rate"], 3),
                "dev_count": _r(r["dev_count"], 0),
                "dev_approved": _r(r["dev_approved"], 0),
            },
            "market": {
                "sow_avg_pct": _r(r["sow_avg_pct"], 3),
                "sow_last_pct": _r(r["sow_last_pct"], 3),
                "main_competitor": None if pd.isna(r["main_competitor"]) else str(r["main_competitor"]),
            },
        }
    return out


def segment_history(raw: dict) -> dict:
    """RFM segment per customer per month-end, across the whole population.

    Cumulative frequency / revenue / last-sale up to each month (by
    Available_At month, matching the scrubber's knowledge-date semantics),
    scored cross-sectionally among customers active by that month. Vectorized:
    one crosstab per measure plus one small rank pass per month.
    """
    inv = raw["invoices"]
    sales = raw["sales"]
    icid = inv["Customer_ID"].astype(str)
    inv_m = pd.to_datetime(inv["Available_At"], errors="coerce").dt.to_period("M")
    scid = sales["Customer_ID"].astype(str)
    s_m = pd.to_datetime(sales["Available_At"], errors="coerce").dt.to_period("M")
    rev = pd.to_numeric(sales["Total_Amount"], errors="coerce").fillna(0)
    sd = pd.to_datetime(sales["Sales_Date"], errors="coerce")

    months = pd.period_range(min(inv_m.min(), s_m.min()), max(inv_m.max(), s_m.max()), freq="M")
    cids = sorted(set(icid))

    freq = (
        pd.crosstab(icid, inv_m)
        .reindex(index=cids, columns=months, fill_value=0)
        .cumsum(axis=1)
    )
    revm = (
        rev.groupby([scid, s_m]).sum().unstack(fill_value=0)
        .reindex(index=cids, columns=months, fill_value=0)
        .cumsum(axis=1)
    )
    # last sale date known by each month: per-month max, forward-filled
    lastm = (
        sd.groupby([scid, s_m]).max().unstack()
        .reindex(index=cids, columns=months)
        .ffill(axis=1)
    )

    out: dict[str, list] = {c: [] for c in cids}
    for m in months:
        active = freq[m] > 0
        if not active.any():
            continue
        mend = m.to_timestamp(how="end")
        rec = (mend - pd.to_datetime(lastm.loc[active, m])).dt.days
        rs = _score(rec, higher_is_better=False)
        fs = _score(freq.loc[active, m], higher_is_better=True)
        ms = _score(revm.loc[active, m], higher_is_better=True)
        fm = (fs + ms) / 2
        seg = np.select(
            [
                (rs >= 4) & (fm >= 4),
                (rs >= 3) & (fm >= 3),
                rs >= 4,
                (rs <= 2) & (fm >= 4),
                (rs <= 2) & (fm <= 2),
            ],
            [SEG_CHAMPION, SEG_LOYAL, SEG_PROMISING, SEG_AT_RISK, SEG_HIBERNATING],
            default=SEG_ATTENTION,
        )
        mk = str(m)
        for cid, sg in zip(rs.index, seg):
            out[cid].append({"month": mk, "segment": sg})
    return out
