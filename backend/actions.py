"""Account prioritization with illustrative risk weights for synthetic examples."""

from __future__ import annotations

import math

import pandas as pd

from engine import HIGH_SEVERITY, OPEN_COMPLAINT, line_profit

RISK_FLOOR = 0.15
TOP_N = 10
SILENT_DEAD = 90
COMPLAINT_SLA_DAYS = 21

SIL_EDGES = [(0, 30), (31, 60), (61, 90), (91, 10**5)]
ORD_EDGES = [(0, 1), (2, 3), (4, 8), (9, 10**5)]
P_CHURN = [
    [0.400, 0.250, 0.160, 0.050],
    [0.500, 0.360, 0.270, 0.120],
    [0.600, 0.450, 0.360, 0.280],
    [0.750, 0.650, 0.550, 0.500],
]
N_CHURN = [[100] * 4 for _ in range(4)]
LEFT_CHURN = [[round(p * 100) for p in row] for row in P_CHURN]


def _cell(silent: int, orders: int) -> tuple[int, int]:
    si = next((i for i, (lo, hi) in enumerate(SIL_EDGES) if lo <= silent <= hi), 3)
    oi = next((i for i, (lo, hi) in enumerate(ORD_EDGES) if lo <= orders <= hi), 3)
    return si, oi


def p_churn(silent: int, orders: int) -> float:
    si, oi = _cell(silent, orders)
    return P_CHURN[si][oi]


def _band(silent: int) -> str:
    lo, hi = SIL_EDGES[_cell(silent, 0)[0]]
    return f"{lo}-{hi}" if hi < 10**5 else f"{lo}+"


def build(frames: dict, as_of: pd.Timestamp, top_n: int = TOP_N) -> dict:
    """Ranked actions plus the two non-predictive side lists, as of `as_of`."""
    sales = frames["sales"]
    if sales.empty:
        return {"as_of": as_of.strftime("%Y-%m-%d"), "actions": [],
                "reconciliation": [], "complaints": [], "summary": {}}

    last = sales.groupby("Customer_ID")["Sales_Date"].max()
    s12 = sales[sales["Sales_Date"] > as_of - pd.DateOffset(months=12)]
    rev12 = s12.groupby("Customer_ID")["Total_Amount"].sum()
    kg12 = s12.groupby("Customer_ID")["Quantity"].sum()
    nord = s12.groupby("Customer_ID")["Invoice_No"].nunique()

    # margin — the guide is explicit that volume is not account value. Rests on
    lines = line_profit(frames["sales"], frames["actual_costs"], frames["monthly_cost"])
    l12 = lines[lines["Sales_Date"] > as_of - pd.DateOffset(months=12)]
    prof12 = l12.groupby("Customer_ID")["gross_profit"].sum(min_count=1)

    # unreconciled = invoice with no collection row at all (a COUNT, not money)
    inv = sales.groupby(["Invoice_No", "Customer_ID"], as_index=False)["Total_Amount"].sum()
    seen = set(frames["collections"]["Invoice_No"])
    inv["unrec"] = ~inv["Invoice_No"].isin(seen)
    unrec = inv.groupby("Customer_ID")["unrec"].sum()

    comps = frames["complaints"]
    open_c = comps[comps["Complaint_Status"].isin(OPEN_COMPLAINT)] if not comps.empty else comps
    n_open = open_c.groupby("Customer_ID").size() if not open_c.empty else pd.Series(dtype=int)
    worst = _worst_complaint(open_c)

    # active = bought at least once in the trailing 6 months
    pool = sorted(set(sales[sales["Sales_Date"] > as_of - pd.DateOffset(months=6)]["Customer_ID"]))

    rows = []
    for cid in pool:
        silent = int((as_of - last[cid]).days)
        orders = int(nord.get(cid, 0))
        rev = float(rev12.get(cid, 0.0))
        p = p_churn(silent, orders)
        prof = prof12.get(cid)
        prof = None if prof is None or pd.isna(prof) else float(prof)
        rows.append({
            "customer_id": cid,
            # profit, floored at zero — a loss-making account has nothing worth saving
            "ev_at_risk": max(prof or 0.0, 0.0) * p,
            "revenue_at_risk": rev * p,
            "revenue_12m": rev,
            "profit_12m": prof,
            "margin_pct": (prof / rev) if (prof is not None and rev > 0) else None,
            "kg_12m": float(kg12.get(cid, 0.0)),
            "p_churn": p,
            "days_silent": silent,
            "silence_band": _band(silent),
            "orders_12m": orders,
            "unreconciled_invoices": int(unrec.get(cid, 0)),
            "open_complaints": int(n_open.get(cid, 0)),
            "worst_complaint": worst.get(cid),
        })

    # loss-makers are not ranked — they are shown separately as accounts to release
    let_go = sorted(
        (r for r in rows if r["p_churn"] >= RISK_FLOOR
         and r["profit_12m"] is not None and r["profit_12m"] < 0),
        key=lambda r: r["profit_12m"],
    )[:5]

    # An account whose cost we cannot compute has no value-at-risk, so it cannot be
    # ranked — but it must never disappear silently. Zero today (estimates backfill
    # every line); counted so that stops being true loudly rather than quietly.
    cost_unknown = [r for r in rows
                    if r["p_churn"] >= RISK_FLOOR and r["profit_12m"] is None]

    eligible = [r for r in rows if r["p_churn"] >= RISK_FLOOR and r["ev_at_risk"] > 0]
    eligible.sort(key=lambda r: (-r["ev_at_risk"], r["customer_id"]))
    top = eligible[:top_n]
    for i, r in enumerate(top, 1):
        r["rank"] = i
        r.update(_action(r))
        r["why"] = _why(r)
        r["explain"] = _explain(r, top[i] if i < len(top) else None)

    recon = sorted(
        (r for r in rows if r["days_silent"] > SILENT_DEAD and r["unreconciled_invoices"] > 0),
        key=lambda r: (-r["unreconciled_invoices"], r["customer_id"]),
    )
    hygiene = _hygiene(open_c, as_of)
    suppressed = sorted((r for r in rows if r["p_churn"] < RISK_FLOOR),
                        key=lambda r: -r["revenue_12m"])[:5]

    return {
        "as_of": as_of.strftime("%Y-%m-%d"),
        "actions": top,
        "reconciliation": recon,
        "complaints": hygiene,
        "suppressed": suppressed,
        "let_go": let_go,
        "summary": {
            "pool": len(rows),
            "eligible": len(eligible),
            "shown": len(top),
            "risk_floor": RISK_FLOOR,
            "ev_at_risk_total": sum(r["ev_at_risk"] for r in top),
            "let_go_count": len(let_go),
            "cost_unknown_count": len(cost_unknown),
            "recon_accounts": len(recon),
            "recon_invoices": sum(r["unreconciled_invoices"] for r in recon),
            "complaints_open": len(hygiene),
            "complaints_high": sum(1 for c in hygiene if c["high"]),
        },
    }


THIN_MARGIN = 0.05


def _worst_complaint(open_c: pd.DataFrame) -> dict:
    """Oldest high/critical open complaint per customer, else the oldest open one."""
    if open_c is None or open_c.empty:
        return {}
    df = open_c.copy()
    df["high"] = df["Severity"].isin(HIGH_SEVERITY)
    df = df.sort_values(["high", "Created_At"], ascending=[False, True])
    out = {}
    for _, r in df.iterrows():
        out.setdefault(r["Customer_ID"], {
            "complaint_id": r["Complaint_ID"],
            "severity": r["Severity"],
            "high": bool(r["high"]),
        })
    return out


def _action(r: dict) -> dict:
    """Which action, for this account, now. Deterministic — the data cannot say
    whether an action worked (no outcomes were ever recorded), so this is an
    authored rule set, not a learned policy. See docs/hypotheses-tested.md."""
    wc = r.get("worst_complaint")
    margin = r.get("margin_pct")
    thin = margin is not None and margin < THIN_MARGIN

    if wc and wc["high"]:
        kind, verb = "complaint", f"اول شکایت {wc['complaint_id']} را ببندید، بعد سراغ قیمت بروید"
    elif r["days_silent"] > SILENT_DEAD:
        kind, verb = "winback", "بروید سراغش؛ تلفن دیگر جواب نمی‌دهد"
    elif r["days_silent"] > 30:
        kind, verb = "call", "همین هفته زنگ بزنید؛ هنوز دیر نشده"
    elif wc:
        kind, verb = "complaint", f"شکایت باز {wc['complaint_id']} را پیگیری کنید"
    else:
        kind, verb = "call", "یک تماس پیگیری سفارش"

    # We never computed a safe discount and cannot: discount depth does not
    # So state the margin and say plainly that the size is not ours to give.
    if margin is None:
        guard = "هزینه این مشتری هنوز کامل ثبت نشده. تا روشن نشده، تخفیف ندهید."
    elif thin:
        guard = (f"از هر ۱۰۰ تومان که به این مشتری می‌فروشید فقط {margin * 100:.0f} تومان "
                 f"سود شماست. چیزی برای تخفیف دادن نمانده.")
    else:
        guard = (f"از هر ۱۰۰ تومان که به این مشتری می‌فروشید، {margin * 100:.0f} تومان سود شماست. "
                 f"هر تخفیفی مستقیم از همین کم می‌کند. چقدرش را ما نمی‌توانیم بگوییم — "
                 f"اثر تخفیف نیاز به بررسی دارد.")

    return {"action": verb, "action_kind": kind, "money_note": guard, "discount_ok": not thin and margin is not None}


def _pct(v: float) -> int:
    """Half-up. Python's .0f is banker's rounding and would print 30 next to a 31% chip."""
    return math.floor(v * 100 + 0.5)


def _explain(r: dict, runner_up: dict | None) -> dict:
    """The argument for this card, in words a first-time reader can follow.

    Three questions, in the order someone actually asks them: why this customer,
    where the percentage came from, and why this particular action.
    """
    si, oi = _cell(r["days_silent"], r["orders_12m"])
    n, left = N_CHURN[si][oi], LEFT_CHURN[si][oi]
    p = _pct(r["p_churn"])
    profit, at_risk = r["profit_12m"] or 0.0, r["ev_at_risk"]

    rank = {
        "headline": f"این مشتری سال گذشته حدود {_rough(profit)} سود برایتان داشته، و نشانه‌ها "
                    f"می‌گوید {p}٪ احتمال دارد دیگر برنگردد. اگر برود، حدود "
                    f"{_rough(at_risk)} از آن سود را از دست می‌دهید.",
        "steps": [
            f"سودی که سال گذشته از او گرفتید: {_money(profit)}",
            f"شانس اینکه دیگر برنگردد: {p}٪",
            f"پس این‌قدر سود در خطر است: {_money(at_risk)}",
        ],
    }
    if runner_up:
        gap = at_risk - runner_up["ev_at_risk"]
        where = "برای همین اول فهرست است" if r["rank"] == 1 else "برای همین بالاتر از او نشسته"
        rank["versus"] = (f"نفر بعدی، {runner_up['customer_id']}، حدود {_rough(gap)} کمتر "
                          f"در خطر دارد — {where}.")
    else:
        rank["versus"] = None

    prob = {
        "headline": "این وزن از جدول فرضی نمونه گرفته شده است.",
        "steps": [
            f"او {r['days_silent']} روز است خریدی نکرده، ولی سال گذشته {r['orders_12m']} بار خرید کرده.",
            f"در مثال فرضی {n} مشتری با این الگو در نظر گرفته‌ایم: همین‌قدر ساکت، همین‌قدر پرخرید.",
            f"{left} نفر از آن {n} نفر دیگر برنگشتند. می‌شود {p}٪.",
        ],
        "caveat": "این مقادیر برای نمایش روش رتبه‌بندی ساخته شده‌اند و برآورد واقعی ریزش نیستند.",
    }

    wc = r.get("worst_complaint")
    if r["action_kind"] == "complaint" and wc:
        act = {"rule": "قاعده ساده است: تا شکایت جدی باز است، سراغ قیمت نروید.",
               "because": f"شکایت {wc['complaint_id']} با شدت «{wc['severity']}» هنوز باز مانده. "
                          f"اول همین را ببندید."}
    elif r["action_kind"] == "winback":
        act = {"rule": "بعد از سه ماه سکوت، یک تماس ساده معمولاً کاری از پیش نمی‌برد.",
               "because": f"{r['days_silent']} روز است خبری از او نیست. برای برگرداندنش باید "
                          f"بروید سراغش، نه اینکه فقط زنگ بزنید."}
    else:
        act = {"rule": "بین یک تا سه ماه سکوت هنوز می‌شود مشتری را نگه داشت؛ بعد از آن سخت می‌شود.",
               "because": f"{r['days_silent']} روز است خریدی نکرده. هنوز دیر نشده."}

    return {"rank": rank, "probability": prob, "action_rule": act}


def _money(v) -> str:
    """Exact, for the arithmetic box."""
    return f"{(v or 0):,.0f}"


def _rough(v) -> str:
    """Rounded, for prose. Nobody says ten million four hundred nine thousand."""
    v = abs(v or 0)
    if v >= 1_000_000_000:
        return f"{v / 1_000_000_000:.1f} میلیارد"
    if v >= 1_000_000:
        return f"{v / 1_000_000:.1f} میلیون"
    if v >= 1_000:
        return f"{v / 1_000:.0f} هزار"
    return f"{v:,.0f}"


def _why(r: dict) -> list[str]:
    """Plain reasons, each traceable to a field on the row. No invented claims."""
    out = [f"{r['days_silent']} روز از آخرین سفارش گذشته است."]
    if r["orders_12m"]:
        out.append(f"{r['orders_12m']} فاکتور در دوازده ماه گذشته.")
    out.append(f"احتمال ریزش {_pct(r['p_churn'])}٪ بر اساس جدول کالیبراسیون.")
    if r["unreconciled_invoices"]:
        out.append(f"{r['unreconciled_invoices']} فاکتور بدون رکورد وصول.")
    if r["open_complaints"]:
        out.append(f"{r['open_complaints']} شکایت باز.")
    return out


def _hygiene(open_c: pd.DataFrame, as_of: pd.Timestamp) -> list[dict]:
    if open_c is None or open_c.empty:
        return []
    df = open_c.copy()
    df["days_open"] = (as_of - pd.to_datetime(df["Created_At"], errors="coerce")).dt.days
    df = df[df["days_open"] > COMPLAINT_SLA_DAYS]
    if df.empty:
        return []
    df["high"] = df["Severity"].isin(HIGH_SEVERITY)
    df = df.sort_values(["high", "days_open"], ascending=[False, False])
    return [
        {
            "complaint_id": r["Complaint_ID"],
            "customer_id": r["Customer_ID"],
            "severity": r["Severity"],
            "days_open": int(r["days_open"]),
            "high": bool(r["high"]),
        }
        for _, r in df.iterrows()
    ]
