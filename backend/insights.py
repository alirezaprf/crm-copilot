"""Demo insight features for the explorer: backtest, offer recommender,
voice-of-customer themes, rep briefing.

All whole-history, evidence-cited, and honest about being empirical lookups —
no predictions, no models. Built to show what CAN be built.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pandas as pd

from metrics import SEG_AT_RISK

CHURN_HORIZON = 6  # months without any new invoice = churned
VOC_STEPS = 10  # timeline stops across the complaint history


def _inv_months(raw: dict) -> pd.DataFrame:
    inv = raw["invoices"]
    return pd.DataFrame({
        "cid": inv["Customer_ID"].astype(str),
        "m": pd.to_datetime(inv["Available_At"], errors="coerce").dt.to_period("M"),
    }).dropna()


STUB_MONTH_FRAC = 0.25  # a month under this share of the median is a stub, not a month


def _last_full_month(inv: pd.DataFrame) -> pd.Period:
    """Last month that is a real month rather than a stub.

    The workbook stops mid-month, so its final period holds a handful of
    invoices. Measuring a 6-month outcome that lands there marks every customer
    churned, even when the outcome data is missing.
    """
    counts = inv.groupby("m").size().sort_index()
    full = counts[counts >= counts.median() * STUB_MONTH_FRAC]
    return full.index.max() if len(full) else counts.index.max()


def backtest_overview(raw: dict, seg_history: dict) -> dict:
    """Months eligible for a backtest run: have at-risk flags AND a full
    outcome horizon inside the data."""
    inv = _inv_months(raw)
    last_m = _last_full_month(inv)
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
    return {"horizon_months": CHURN_HORIZON, "months": months,
            "last_full_month": str(last_m)}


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

    # HONEST BASELINE. The naive one above compares already-silent flagged
    # customers against peers who are active by construction, so it mostly
    # measures "silence predicts silence". The matched baseline holds the
    # silence gap constant, isolating whether the RFM flag adds anything.
    last_by_cid = inv[inv["m"] <= per].groupby("cid")["m"].max()
    gaps = {c: (per - m).n for c, m in last_by_cid.items()}
    flagged_gaps = [gaps[c] for c in flagged if c in gaps]
    matched_churn = matched_n = None
    gap_lo = gap_hi = None
    if flagged_gaps:
        gap_lo, gap_hi = min(flagged_gaps), max(flagged_gaps)
        matched = [
            c for c, g in gaps.items()
            if gap_lo <= g <= gap_hi and c not in set(flagged)
        ]
        matched_n = len(matched)
        if matched:
            matched_churn = sum(1 for c in matched if c not in returned) / matched_n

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
        "flagged_gap_min": gap_lo,
        "flagged_gap_max": gap_hi,
        "matched_n": matched_n,
        "matched_churn": None if matched_churn is None else round(matched_churn, 3),
        "matched_lift": (
            None if not precision or not matched_churn else round(precision / matched_churn, 2)
        ),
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

    # Compare offer outcomes with the baseline.
    overall = len(decided[decided["Result"].astype(str) == ACCEPTED]) / max(len(decided), 1)
    best = recos[0] if recos else None
    signal = None
    if best:
        se = (overall * (1 - overall) / best["n"]) ** 0.5
        z = (best["win_rate"] - overall) / se if se > 0 else 0.0
        signal = {
            "overall_accept_rate": round(overall, 3),
            "best_z": round(z, 2),
            # multiple cells are scanned, so 2 SD is the informal floor here
            "is_significant": bool(abs(z) >= 2),
        }

    return {
        "customer_id": cid,
        "segment": segment,
        "revenue_quartile": my_q,
        "peer_count": len(peers),
        "pool_offers": int(len(pool)),
        "margin_pct": margin_pct,
        "signal": signal,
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


# --- voice of customer --------------------------------------------------------

VOC_CACHE = Path(__file__).parent / ".cache" / "voc_themes.json"


def _voc_cache_key(titles: list[tuple[str, int]], model: str) -> str:
    """Cache is invalid if the complaint titles or the model changed."""
    payload = json.dumps([sorted(t for t, _ in titles), model], ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _llm_theme_map(titles: list[tuple[str, int]], dev_types: list[str]) -> tuple[dict, dict, str | None]:
    """Merge raw complaint titles into canonical themes and link each theme to
    an R&D request type.

    Result is persisted to backend/.cache/voc_themes.json and reused on every
    later start — the LLM is called only when that file is missing or its key
    (titles + model) no longer matches. Returns ({}, {}, None) when there is no
    key or the call fails, and the caller falls back to raw titles.
    """
    import json as _json
    import os

    import llm

    api_key = os.environ.get("OPENAI_API_KEY", "") if os.getenv("CRM_ENABLE_LLM") == "1" else ""
    model = llm.model()
    key = _voc_cache_key(titles, model)

    if VOC_CACHE.exists():
        try:
            cached = _json.loads(VOC_CACHE.read_text(encoding="utf-8"))
            if cached.get("key") == key:
                return cached["themes"], cached["dev_map"], cached.get("model")
        except Exception:
            pass  # unreadable/stale cache — fall through and regenerate

    if not api_key:
        return {}, {}, None
    try:
        client = llm.client(timeout=45)
        listing = "\n".join(f"- {t} ({n})" for t, n in titles)
        prompt = (
            "این عنوان‌های شکایت مشتریان یک کارخانه نخ POY/DTY است (با تعداد تکرار). "
            "آن‌ها را در ۶ تا ۱۰ تم استاندارد فارسی ادغام کن — عنوان‌های هم‌معنی یک تم بگیرند. "
            "برای هر تم اگر مرتبط است یکی از این نوع درخواست‌های توسعه را انتخاب کن: "
            + "، ".join(dev_types)
            + "؛ وگرنه null.\n"
            'فقط JSON بده: {"themes": {"<عنوان>": "<تم>"}, "dev_map": {"<تم>": "<نوع توسعه یا null>"}}\n\n'
            + listing
        )
        resp = client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": prompt}],
            response_format={"type": "json_object"},
            temperature=0,
            extra_body=llm.extra_body(),
        )
        data = _json.loads(resp.choices[0].message.content)
        themes = {str(k): str(v) for k, v in (data.get("themes") or {}).items()}
        dev_map = {
            str(k): (None if v in (None, "null") else str(v))
            for k, v in (data.get("dev_map") or {}).items()
        }
        try:
            VOC_CACHE.parent.mkdir(parents=True, exist_ok=True)
            VOC_CACHE.write_text(
                _json.dumps(
                    {"key": key, "model": model, "themes": themes, "dev_map": dev_map},
                    ensure_ascii=False,
                    indent=1,
                ),
                encoding="utf-8",
            )
        except OSError:
            pass  # cache is an optimization, never fatal
        return themes, dev_map, model
    except Exception:
        return {}, {}, None


def voc_themes(raw: dict) -> dict:
    """Cluster complaint free-text into themes, trend them, and attach the
    revenue, lots, QC fails, and R&D pipeline behind each theme."""
    cmp_ = raw["complaints"].copy()
    cmp_["title"] = cmp_["Complaint_Title"].astype(str).str.strip()
    counts = cmp_["title"].value_counts()
    dev_types = sorted(raw["dev_requests"]["Request_Type"].astype(str).unique())

    mapping, dev_map, model = _llm_theme_map(list(counts.items()), dev_types)
    cmp_["theme"] = cmp_["title"].map(lambda t: mapping.get(t, t))

    bridge = raw["complaint_bridge"].copy()
    sales = raw["sales"]
    amount = dict(zip(sales["Sales_Line_ID"].astype(str), pd.to_numeric(sales["Total_Amount"], errors="coerce")))
    lab = raw["lab_quality"]
    fail_lines = set(lab.loc[lab["Lab_Result"].astype(str) == "رد", "Sales_Line_ID"].astype(str))
    bridge["cmp"] = bridge["Complaint_ID"].astype(str)
    link_by_cmp = {k: g for k, g in bridge.groupby("cmp")}

    dev = raw["dev_requests"]
    dev_counts = dev["Request_Type"].astype(str).value_counts().to_dict()

    month = pd.to_datetime(cmp_["Created_At"], errors="coerce").dt.strftime("%Y-%m")
    all_months = sorted(m for m in month.dropna().unique())

    # title -> theme map has no time dimension, so no extra LLM calls here.
    steps = (
        all_months
        if len(all_months) <= VOC_STEPS
        else [
            all_months[round(i / (VOC_STEPS - 1) * (len(all_months) - 1))]
            for i in range(VOC_STEPS)
        ]
    )
    steps = sorted(dict.fromkeys(steps))

    themes = []
    for theme, grp in cmp_.groupby("theme"):
        ids = grp["Complaint_ID"].astype(str)
        revenue = 0.0
        lots: set[str] = set()
        qc_fails = 0
        for cid_ in ids:
            g = link_by_cmp.get(cid_)
            if g is None:
                continue
            for _, r in g.iterrows():
                sid = str(r["Sales_Line_ID"])
                v = amount.get(sid)
                if v is not None and not pd.isna(v):
                    revenue += float(v)
                if not pd.isna(r.get("Lot_ID")):
                    lots.add(str(r["Lot_ID"]))
                if sid in fail_lines:
                    qc_fails += 1
        trend = month[grp.index].value_counts().to_dict()
        dev_type = dev_map.get(str(theme))
        recent = grp.sort_values("Created_At", ascending=False).head(5)
        themes.append({
            "theme": str(theme),
            "titles": sorted(grp["title"].unique().tolist()),
            "count": int(len(grp)),
            "open": int(grp["Resolved_At"].isna().sum()),
            "customers": int(grp["Customer_ID"].nunique()),
            "revenue_linked": round(revenue, 0),
            "lots": len(lots),
            "qc_fails": qc_fails,
            "trend": [int(trend.get(m, 0)) for m in all_months],
            # cumulative complaints known by the end of each timeline stop
            "by_step": [
                int(sum(c for mm, c in trend.items() if mm <= s)) for s in steps
            ],
            "dev_type": dev_type,
            "dev_requests": int(dev_counts.get(dev_type, 0)) if dev_type else 0,
            "recent": [
                {
                    "complaint_id": str(r["Complaint_ID"]),
                    "customer_id": str(r["Customer_ID"]),
                    "created_at": str(r["Created_At"])[:10],
                    "severity": str(r["Severity"]),
                    "title": str(r["title"]),
                }
                for _, r in recent.iterrows()
            ],
        })
    themes.sort(key=lambda t: -t["count"])

    # rank of each theme at every stop (1 = most complaints so far)
    for i in range(len(steps)):
        order = sorted(themes, key=lambda t: -t["by_step"][i])
        for rank, t in enumerate(order, 1):
            t.setdefault("rank_by_step", []).append(rank if t["by_step"][i] > 0 else None)

    return {
        "llm_model": model,
        "months": all_months,
        "steps": steps,
        "themes": themes,
    }
