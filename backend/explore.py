"""Raw data explorer — per-customer view of every ERD entity.

Deliberately separate from engine.py's metrics path: no scorecards, no rankings,
no derived business scores. It reads the workbook frames and returns the rows as
they are, nested the way METADATA.xlsx says they join:

    invoice -> sales lines -> (actual cost, lab QC, complaint links)
    complaint -> bridge -> sales line -> lab QC
    crm interaction -> versions

context_events() is the one exception: it looks *outward* from the customer at
plant- and market-side rows (QC failures, other customers on the same lot,
plant-wide complaint months, market reports, cost jumps) so the 360 timeline can
draw them as branch lanes beside the customer's own history.

Column names stay as the workbook has them (post engine.RENAMES) so the UI can
show real field names.
"""

from __future__ import annotations

import pandas as pd

from engine import BOUNCED_YES, MASTER_SHEETS, json_records

# an invoice counts as settled at this fraction of its line total
PAID_THRESHOLD = 0.999

# --- context lanes (plant / market events around the customer) ---------------
QC_FAIL = "رد"
CONTEXT_CAP = 60          # per kind, so a noisy year cannot bury the main lane
SPIKE_QUANTILE = 0.85     # plant-wide complaint months above this count as spikes
COST_JUMP = 0.08          # |month-over-month| cost move that is worth a row

# what counts as the customer touching us: (kind, frame, date column)
INTERACTIONS = (
    ("invoice", "invoices", "Invoice_Date"),
    ("collection", "collections", "Event_Date"),
    ("complaint", "complaints", "Created_At"),
    ("crm", "crm", "Event_Time"),
    ("offer", "offers", "Offer_Date"),
    ("dev_request", "dev_requests", "Created_At"),
)


def _month_mid(month: str) -> str | None:
    """YYYY-MM -> mid-month, for putting a monthly row on a date axis.

    Mid-month, not month-end: the UI renders dates in the Jalali calendar, whose
    months start around the 21st of a Gregorian one. A Gregorian month-end always
    falls into the *next* Jalali month, so the row would file itself under a
    separator that disagrees with its own label. The midpoint always lands in the
    Jalali month that covers most of it.
    """
    if not month or len(month) < 7 or month[4] != "-":
        return None
    return f"{month}-15"


def _num(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s, errors="coerce")


def _f(v) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return 0.0
    return 0.0 if pd.isna(x) else x


def _rows(df: pd.DataFrame, col: str, value: str) -> pd.DataFrame:
    if df is None or df.empty or col not in df.columns:
        return pd.DataFrame()
    return df[df[col].astype(str) == str(value)]


def _iso(v) -> str | None:
    if v is None or pd.isna(v):
        return None
    return pd.Timestamp(v).strftime("%Y-%m-%d")


def _avail(df: pd.DataFrame, ts: pd.Timestamp | None) -> pd.DataFrame:
    """Keep only rows known on or before ts (no-op when ts is None)."""
    if ts is None or df.empty or "Available_At" not in df.columns:
        return df
    return df[pd.to_datetime(df["Available_At"], errors="coerce") <= ts]


def index_stops(raw: dict, parts: int = 10) -> list[str]:
    """Split the whole data history into `parts` slices of equal *volume*.

    Returns the end date of each slice, so the last stop is the live view.
    These are the customer-list scrubber positions. Cutting by calendar time
    instead would give several identical stops — the workbook has multi-year
    gaps where nothing became knowable — so every stop here adds ~10% of rows.
    """
    known = [
        pd.to_datetime(df["Available_At"], errors="coerce").dropna()
        for name, df in raw.items()
        if name not in MASTER_SHEETS and df is not None and "Available_At" in df.columns
    ]
    known = [s for s in known if not s.empty]
    if not known:
        return []
    all_dates = pd.concat(known)
    stops: list[str] = []
    for i in range(parts):
        d = all_dates.quantile((i + 1) / parts).normalize().strftime("%Y-%m-%d")
        if d not in stops:
            stops.append(d)
    return stops


def customer_index(raw: dict) -> list[dict]:
    """One row per customer: master fields + a row count for every ERD entity.

    As-of gating happens in the caller: pass engine.apply_as_of() frames to get
    the list as it was known on a date.
    """
    cust = raw["customers"].copy()
    sales = raw["sales"]
    amount = _num(sales["Total_Amount"])
    qty = _num(sales["Quantity"])
    sale_date = pd.to_datetime(sales["Sales_Date"], errors="coerce")

    by = sales.groupby("Customer_ID")
    agg = pd.DataFrame({
        "sales_lines": by.size(),
        "revenue": amount.groupby(sales["Customer_ID"]).sum(),
        "kg": qty.groupby(sales["Customer_ID"]).sum(),
        "first_sale": sale_date.groupby(sales["Customer_ID"]).min(),
        "last_sale": sale_date.groupby(sales["Customer_ID"]).max(),
    })

    counts = {
        name: raw[frame]["Customer_ID"].astype(str).value_counts()
        for name, frame in (
            ("invoices", "invoices"),
            ("collections", "collections"),
            ("complaints", "complaints"),
            ("offers", "offers"),
            ("dev_requests", "dev_requests"),
            ("sow_months", "share_of_wallet"),
            ("signals", "market_signals"),
        )
    }
    # CRM is the one versioned sheet: a corrected interaction is a second row.
    crm = raw["crm"]
    counts["crm"] = crm.groupby(crm["Customer_ID"].astype(str))["Interaction_ID"].nunique()

    # newest real touchpoint per customer, and which kind it was — a customer
    # last heard from through a complaint reads very differently from one last
    # seen buying. Share-of-wallet and market signals are excluded: they are
    # things we observed, not things the customer did.
    last: dict[str, tuple[str, str]] = {}
    for kind, frame, col in INTERACTIONS:
        df = raw[frame]
        if df.empty or col not in df.columns:
            continue
        d = pd.to_datetime(df[col], errors="coerce")
        newest = d.groupby(df["Customer_ID"].astype(str)).max().dropna()
        for cid, when in newest.items():
            iso = when.strftime("%Y-%m-%d")
            if cid not in last or iso > last[cid][0]:
                last[cid] = (iso, kind)

    out = []
    for row in json_records(cust):
        cid = str(row["Customer_ID"])
        a = agg.loc[cid] if cid in agg.index else None
        item = {
            "customer_id": cid,
            "segment": row.get("Customer_Segment"),
            "status": row.get("Customer_Status"),
            "location_id": row.get("Location_ID"),
            "sales_rep_id": row.get("Sales_Rep_ID"),
            "credit_limit": row.get("Credit_Limit"),
            "payment_terms_days": row.get("Payment_Terms_Days"),
            "relationship_start": row.get("Relationship_Start_Date"),
            "sales_lines": 0 if a is None else int(a["sales_lines"]),
            "revenue": 0.0 if a is None else _f(a["revenue"]),
            "kg": 0.0 if a is None else _f(a["kg"]),
            "first_sale": None if a is None else _iso(a["first_sale"]),
            "last_sale": None if a is None else _iso(a["last_sale"]),
            "last_event": last.get(cid, (None, None))[0],
            "last_event_kind": last.get(cid, (None, None))[1],
        }
        for name, vc in counts.items():
            item[name] = int(vc.get(cid, 0))
        out.append(item)
    return out


def _quality_map(raw: dict, line_ids: set, ts=None) -> dict:
    q = _avail(raw["lab_quality"], ts)
    if q.empty or not line_ids:
        return {}
    hit = q[q["Sales_Line_ID"].astype(str).isin(line_ids)]
    return {str(r["Sales_Line_ID"]): r for r in json_records(hit)}


def _cost_map(raw: dict, line_ids: set, ts=None) -> dict:
    c = _avail(raw["actual_costs"], ts)
    if c.empty or not line_ids:
        return {}
    hit = c[c["Sales_Line_ID"].astype(str).isin(line_ids)]
    if "Available_At" in hit.columns:
        hit = hit.sort_values("Available_At")
    hit = hit.drop_duplicates("Sales_Line_ID", keep="last")
    return {str(r["Sales_Line_ID"]): r for r in json_records(hit)}


def _estimate_map(raw: dict, pairs: set, ts=None) -> dict:
    """(Product_ID, YYYY-MM) -> estimated unit cost, for lines with no actual cost."""
    est = _avail(raw["monthly_cost"], ts)
    if est.empty or not pairs:
        return {}
    products = {p for p, _ in pairs}
    hit = est[est["Product_ID"].astype(str).isin(products)]
    if "Available_At" in hit.columns:
        hit = hit.sort_values("Available_At")
    hit = hit.drop_duplicates(["Product_ID", "Month_Key"], keep="last")
    out = {}
    for r in json_records(hit):
        key = (str(r["Product_ID"]), str(r["Month_Key"]))
        if key in pairs:
            out[key] = r.get("Cost_Per_Unit_Est")
    return out


def _timeline(frames: dict[str, tuple[pd.DataFrame, str]]) -> list[dict]:
    """Monthly event counts across the customer's whole (unfiltered) history."""
    months: dict[str, dict] = {}
    for kind, (df, col) in frames.items():
        if df.empty or col not in df.columns:
            continue
        m = pd.to_datetime(df[col], errors="coerce").dt.strftime("%Y-%m").dropna()
        for month, count in m.value_counts().items():
            months.setdefault(month, {"month": month})[kind] = int(count)
    return [months[k] for k in sorted(months)]


def context_events(raw: dict, customer_id: str, lines: list[dict], ts=None) -> list[dict]:
    """Plant- and market-side events around this customer.

    These are things that happened to *us* or to the market, not to them: a lot
    failing QC, another customer complaining about a lot this one also received,
    a plant-wide complaint spike, a market report with no customer attached, a
    cost estimate jumping. They are the branch lanes of the 360 timeline.

    Scoped to what this customer actually touches (their lots, their products,
    their product families) and capped per kind so one noisy year cannot bury
    the customer's own history.
    """
    lots = {str(l["lot_id"]) for l in lines if l["lot_id"] is not None}
    products = {str(l["product_id"]) for l in lines if l["product_id"] is not None}
    out: list[dict] = []

    # ── QC failures on lots this customer received ────────────────────
    lq = _avail(raw["lab_quality"], ts)
    if not lq.empty and lots:
        fails = lq[(lq["Lot_ID"].astype(str).isin(lots)) & (lq["Lab_Result"] == QC_FAIL)]
        # newest first, or the cap would throw away the failures that still matter
        fails = fails.sort_values("Measured_At", ascending=False)
        for r in json_records(fails.head(CONTEXT_CAP)):
            out.append({
                "kind": "qc_fail",
                "lane": "plant",
                "date": _iso(r.get("Measured_At") or r.get("Production_Date")),
                "lot_id": r.get("Lot_ID"),
                "product_id": r.get("Product_ID"),
                "sales_line_id": r.get("Sales_Line_ID"),
                "production_date": _iso(r.get("Production_Date")),
                "tensile": r.get("Tensile_Strength_cN_dtex"),
                "elongation": r.get("Elongation_Pct"),
                "evenness": r.get("Evenness_CV_Pct"),
                "sample_count": r.get("Sample_Count"),
                "record_id": r.get("Quality_Record_ID"),
            })

    # ── other customers complaining about a lot this one also got ─────
    bridge = _avail(raw["complaint_bridge"], ts)
    comp = _avail(raw["complaints"], ts)
    if not bridge.empty and lots:
        peers = bridge[
            (bridge["Lot_ID"].astype(str).isin(lots))
            & (bridge["Customer_ID"].astype(str) != str(customer_id))
        ]
        if not peers.empty:
            meta = {str(r["Complaint_ID"]): r for r in json_records(comp)} if not comp.empty else {}
            # one row per (lot, complaint) — the same complaint can span lines
            seen: set[tuple[str, str]] = set()
            for r in json_records(peers):
                key = (str(r["Lot_ID"]), str(r["Complaint_ID"]))
                if key in seen:
                    continue
                seen.add(key)
                m = meta.get(str(r["Complaint_ID"]), {})
                out.append({
                    "kind": "peer_complaint",
                    "lane": "plant",
                    "date": _iso(m.get("Created_At") or r.get("Purchase_Date")),
                    "lot_id": r.get("Lot_ID"),
                    "product_id": r.get("Product_ID"),
                    "complaint_id": r.get("Complaint_ID"),
                    "peer_customer_id": r.get("Customer_ID"),
                    "title": m.get("Complaint_Title"),
                    "severity": m.get("Severity"),
                    "text": m.get("Complaint_Text"),
                    "return_qty": r.get("Return_Qty"),
                    "result": r.get("Complaint_Result"),
                })

    # ── months the whole plant got unusually many complaints ──────────
    if not comp.empty:
        by_month = (
            pd.to_datetime(comp["Created_At"], errors="coerce").dt.strftime("%Y-%m").dropna().value_counts()
        )
        if len(by_month) >= 6:
            spike = by_month.quantile(SPIKE_QUANTILE)
            median = float(by_month.median())
            for month, count in by_month.items():
                if count >= spike and count > median:
                    out.append({
                        "kind": "complaint_spike",
                        "lane": "plant",
                        "date": _month_mid(str(month)),
                        "month": str(month),
                        "count": int(count),
                        "median": median,
                    })

    # ── market reports with no customer attached, in families we sell them ──
    ms = _avail(raw["market_signals"], ts)
    if not ms.empty:
        families = set()
        prod = raw["products"]
        if products and "Product_Family" in prod.columns:
            hit = prod[prod["Product_ID"].astype(str).isin(products)]
            families = {str(v) for v in hit["Product_Family"].dropna()}
        wide = ms[ms["Customer_ID"].isna()]
        # with no known families there is no basis to narrow, so keep them all
        if families and "Product_Market" in wide.columns:
            wide = wide[wide["Product_Market"].astype(str).isin(families | {"ALL_DEMO_FAMILIES"})]
        wide = wide.sort_values("Report_Date", ascending=False)
        for r in json_records(wide.head(CONTEXT_CAP)):
            out.append({
                "kind": "market",
                "lane": "market",
                "date": _iso(r.get("Report_Date")),
                "week_id": r.get("Week_ID"),
                "product_market": r.get("Product_Market"),
                "competitor": r.get("Competitor"),
                "customer_signal": r.get("Customer_Signal"),
                "price_index": r.get("Price_Index"),
                "demand_change": r.get("Demand_Change"),
                "market_trend": r.get("Market_Trend"),
                "analysis": r.get("Analysis"),
            })

    # ── cost estimate jumps on products this customer buys ────────────
    mc = _avail(raw["monthly_cost"], ts)
    if not mc.empty and products:
        hit = mc[mc["Product_ID"].astype(str).isin(products)].copy()
        if not hit.empty:
            hit["cost"] = pd.to_numeric(hit["Cost_Per_Unit_Est"], errors="coerce")
            if "Available_At" in hit.columns:
                hit = hit.sort_values("Available_At")
            hit = hit.drop_duplicates(["Product_ID", "Month_Key"], keep="last")
            hit = hit.sort_values(["Product_ID", "Month_Key"])
            hit["prev"] = hit.groupby("Product_ID")["cost"].shift()
            hit["change"] = (hit["cost"] - hit["prev"]) / hit["prev"]
            jumps = hit[hit["change"].abs() >= COST_JUMP]
            jumps = jumps.reindex(jumps["change"].abs().sort_values(ascending=False).index)
            for r in json_records(jumps.head(CONTEXT_CAP)):
                out.append({
                    "kind": "cost_jump",
                    "lane": "market",
                    "date": _month_mid(str(r.get("Month_Key"))),
                    "month": r.get("Month_Key"),
                    "product_id": r.get("Product_ID"),
                    "cost": r.get("cost"),
                    "prev_cost": r.get("prev"),
                    "change_pct": r.get("change"),
                })

    return sorted((e for e in out if e["date"]), key=lambda e: e["date"], reverse=True)


def customer_bundle(raw: dict, customer_id: str, as_of: str | None = None) -> dict:
    """Everything the ERD hangs off one Customer_ID, nested for drill-down.

    When as_of is given, only rows with Available_At <= as_of are shown, and
    resolution/decision fields that were published later are blanked — the
    page renders what the company knew on that date.
    """
    cust = _rows(raw["customers"], "Customer_ID", customer_id)
    if cust.empty:
        return {}
    ts = None if not as_of else pd.Timestamp(as_of)

    sales_all = _rows(raw["sales"], "Customer_ID", customer_id)
    invoices_all = _rows(raw["invoices"], "Customer_ID", customer_id)
    complaints_all = _rows(raw["complaints"], "Customer_ID", customer_id)
    offers_all = _rows(raw["offers"], "Customer_ID", customer_id)
    crm_all = _rows(raw["crm"], "Customer_ID", customer_id)
    collections_all = _rows(raw["collections"], "Customer_ID", customer_id)
    bridge_all = _rows(raw["complaint_bridge"], "Customer_ID", customer_id)
    dev_all = _rows(raw["dev_requests"], "Customer_ID", customer_id)
    sow_all = _rows(raw["share_of_wallet"], "Customer_ID", customer_id)
    signals_all = _rows(raw["market_signals"], "Customer_ID", customer_id)

    timeline = _timeline({
        "invoices": (invoices_all, "Invoice_Date"),
        "complaints": (complaints_all, "Created_At"),
        "offers": (offers_all, "Offer_Date"),
        "crm": (crm_all, "Event_Time"),
    })

    # every distinct date on which the knowable data changed — scrubber stops
    event_dates: set[str] = set()
    for frame, cols in (
        (sales_all, ("Available_At",)),
        (invoices_all, ("Available_At",)),
        (collections_all, ("Available_At",)),
        (complaints_all, ("Available_At", "Resolution_Available_At")),
        (offers_all, ("Available_At", "Decision_Available_At")),
        (crm_all, ("Available_At",)),
        (bridge_all, ("Available_At",)),
        (dev_all, ("Available_At",)),
        (sow_all, ("Available_At",)),
        (signals_all, ("Available_At",)),
    ):
        for c in cols:
            if not frame.empty and c in frame.columns:
                d = pd.to_datetime(frame[c], errors="coerce").dropna()
                event_dates.update(d.dt.strftime("%Y-%m-%d"))

    sales = _avail(sales_all, ts).copy()
    invoices = _avail(invoices_all, ts)
    collections = _avail(collections_all, ts)
    complaints = _avail(complaints_all, ts).copy()
    bridge = _avail(bridge_all, ts)
    crm = _avail(crm_all, ts)
    offers = _avail(offers_all, ts).copy()
    dev = _avail(dev_all, ts)
    sow = _avail(sow_all, ts)
    signals = _avail(signals_all, ts)

    # resolutions/decisions published after as_of are not yet known
    if ts is not None and not complaints.empty and "Resolution_Available_At" in complaints.columns:
        late = pd.to_datetime(complaints["Resolution_Available_At"], errors="coerce") > ts
        complaints.loc[late, ["Resolved_At", "Resolution_Text"]] = None
        if "Complaint_Status" in complaints:
            complaints.loc[late, "Complaint_Status"] = "درحال بررسی"
    if ts is not None and not offers.empty and "Decision_Available_At" in offers.columns:
        late = pd.to_datetime(offers["Decision_Available_At"], errors="coerce") > ts
        offers.loc[late, ["Result", "Decision_At"]] = None

    line_ids = set(sales["Sales_Line_ID"].astype(str)) if not sales.empty else set()
    line_ids |= set(bridge["Sales_Line_ID"].astype(str)) if not bridge.empty else set()
    quality = _quality_map(raw, line_ids, ts)
    costs = _cost_map(raw, line_ids, ts)

    if not sales.empty:
        sales["Month_Key"] = pd.to_datetime(sales["Sales_Date"], errors="coerce").dt.strftime("%Y-%m")
        need_est = {
            (str(r["Product_ID"]), str(r["Month_Key"]))
            for r in json_records(sales)
            if str(r["Sales_Line_ID"]) not in costs
        }
    else:
        need_est = set()
    estimates = _estimate_map(raw, need_est, ts)

    # complaint links per sales line, so a line can point back at its complaints
    line_complaints: dict[str, list[str]] = {}
    for r in json_records(bridge):
        line_complaints.setdefault(str(r["Sales_Line_ID"]), []).append(str(r["Complaint_ID"]))

    def build_line(r: dict) -> dict:
        sid = str(r["Sales_Line_ID"])
        cost = costs.get(sid)
        est = estimates.get((str(r.get("Product_ID")), str(r.get("Month_Key"))))
        qty = _f(r.get("Quantity"))
        if cost is not None:
            unit_cost, source = cost.get("Cost_Per_Unit"), "actual"
        elif est is not None:
            unit_cost, source = est, "estimate"
        else:
            unit_cost, source = None, "none"
        returned = _f(cost.get("Returned_Amount")) if cost is not None else 0.0
        profit = None
        if unit_cost is not None:
            profit = _f(r.get("Total_Amount")) - qty * _f(unit_cost) - returned
        qc = quality.get(sid)
        return {
            "sales_line_id": sid,
            "product_id": r.get("Product_ID"),
            "lot_id": r.get("Lot_ID"),
            "hembaft_lot_key": r.get("Hembaft_Lot_Key"),
            "quality_class_id": r.get("Quality_Class_ID"),
            "payment_type": r.get("Payment_Type"),
            "sales_date": _iso(r.get("Sales_Date")),
            "quantity": qty,
            "unit_price": r.get("Unit_Price"),
            "total_amount": r.get("Total_Amount"),
            "unit_cost": unit_cost,
            "cost_source": source,
            "returned_amount": returned,
            "gross_profit": profit,
            "complaint_ids": line_complaints.get(sid, []),
            "quality": qc,
            "cost_record": cost,
            "raw": r,
        }

    lines_by_invoice: dict[str, list[dict]] = {}
    all_lines: list[dict] = []
    for r in json_records(sales):
        line = build_line(r)
        all_lines.append(line)
        lines_by_invoice.setdefault(str(r.get("Invoice_No")), []).append(line)

    line_by_id = {l["sales_line_id"]: l for l in all_lines}

    collections_by_invoice: dict[str, list[dict]] = {}
    for r in json_records(collections):
        collections_by_invoice.setdefault(str(r.get("Invoice_No")), []).append(r)

    invoice_rows = []
    for r in json_records(invoices):
        no = str(r["Invoice_No"])
        lines = lines_by_invoice.get(no, [])
        cols = collections_by_invoice.get(no, [])
        total = sum(_f(l["total_amount"]) for l in lines)
        collected = sum(_f(c.get("Collected_Amount")) for c in cols)
        if not cols:
            status = "unpaid"
        elif total > 0 and collected >= total * PAID_THRESHOLD:
            status = "paid"
        else:
            status = "partial"
        delays = [_f(c.get("Delay_Days")) for c in cols]
        invoice_rows.append({
            "invoice_no": no,
            "invoice_date": _iso(r.get("Invoice_Date")),
            "available_at": _iso(r.get("Available_At")),
            "line_count": len(lines),
            "quantity": sum(_f(l["quantity"]) for l in lines),
            "total_amount": total,
            "collected_amount": collected,
            "outstanding": total - collected,
            "payment_status": status,
            "collection_count": len(cols),
            "max_delay_days": max(delays) if delays else None,
            "bounced": any(str(c.get("Bounced_Check")) == BOUNCED_YES for c in cols),
            "due_date": _iso(cols[0].get("Due_Date")) if cols else None,
            "complaint_ids": sorted({cid for l in lines for cid in l["complaint_ids"]}),
            "lines": lines,
            "collections": cols,
            "raw": r,
        })
    invoice_rows.sort(key=lambda x: x["invoice_date"] or "", reverse=True)

    links_by_complaint: dict[str, list[dict]] = {}
    for r in json_records(bridge):
        sid = str(r["Sales_Line_ID"])
        line = line_by_id.get(sid)
        links_by_complaint.setdefault(str(r["Complaint_ID"]), []).append({
            "sales_line_id": sid,
            "invoice_no": r.get("Invoice_No"),
            "lot_id": r.get("Lot_ID"),
            "hembaft_lot_key": r.get("Hembaft_Lot_Key"),
            "product_id": r.get("Product_ID"),
            "purchase_date": _iso(r.get("Purchase_Date")),
            "quantity": r.get("Quantity"),
            "return_qty": r.get("Return_Qty"),
            "complaint_result": r.get("Complaint_Result"),
            "quality": quality.get(sid),
            "line_found": line is not None,
            "raw": r,
        })

    complaint_rows = []
    for r in json_records(complaints):
        cid = str(r["Complaint_ID"])
        links = links_by_complaint.get(cid, [])
        complaint_rows.append({
            "complaint_id": cid,
            "product_id": r.get("Product_ID"),
            "product_family": r.get("Product_Family"),
            "title": r.get("Complaint_Title"),
            "text": r.get("Complaint_Text"),
            "severity": r.get("Severity"),
            "status": r.get("Complaint_Status"),
            "created_at": _iso(r.get("Created_At")),
            "resolved_at": _iso(r.get("Resolved_At")),
            "resolution_text": r.get("Resolution_Text"),
            "hembaft_reference": r.get("Hembaft_Reference"),
            "link_count": len(links),
            "qc_fail_count": sum(1 for l in links if l["quality"] and l["quality"].get("Lab_Result") == "رد"),
            "links": links,
            "raw": r,
        })
    complaint_rows.sort(key=lambda x: x["created_at"] or "", reverse=True)

    # CRM is versioned: group every Interaction_ID and keep all versions newest first
    crm_groups: dict[str, list[dict]] = {}
    for r in json_records(crm):
        crm_groups.setdefault(str(r["Interaction_ID"]), []).append(r)
    crm_rows = []
    for iid, versions in crm_groups.items():
        versions.sort(key=lambda v: _f(v.get("Record_Version")), reverse=True)
        latest = versions[0]
        crm_rows.append({
            "interaction_id": iid,
            "version_count": len(versions),
            "latest_version": latest.get("Record_Version"),
            "event_time": _iso(latest.get("Event_Time")),
            "interaction_type": latest.get("Interaction_Type"),
            "summary_text": latest.get("Summary_Text"),
            "next_action": latest.get("Next_Action"),
            "record_status": latest.get("Record_Status"),
            "product_id": latest.get("Product_ID"),
            "sales_rep_id": latest.get("Sales_Rep_ID"),
            "versions": versions,
        })
    crm_rows.sort(key=lambda x: x["event_time"] or "", reverse=True)

    # lots rolled up from this customer's own sales lines
    lots: dict[str, dict] = {}
    for l in all_lines:
        lot = l["lot_id"]
        if lot is None:
            continue
        e = lots.setdefault(str(lot), {
            "lot_id": str(lot),
            "line_count": 0,
            "quantity": 0.0,
            "products": set(),
            "qc_records": 0,
            "qc_fail": 0,
            "complaint_ids": set(),
            "lines": [],
        })
        e["line_count"] += 1
        e["quantity"] += _f(l["quantity"])
        if l["product_id"] is not None:
            e["products"].add(str(l["product_id"]))
        if l["quality"]:
            e["qc_records"] += 1
            if l["quality"].get("Lab_Result") == "رد":
                e["qc_fail"] += 1
        e["complaint_ids"].update(l["complaint_ids"])
        e["lines"].append(l["sales_line_id"])
    lot_rows = sorted(
        (
            {**e, "products": sorted(e["products"]), "complaint_ids": sorted(e["complaint_ids"])}
            for e in lots.values()
        ),
        key=lambda x: (-x["qc_fail"], -x["line_count"]),
    )

    # product lookup, only for products this customer actually touches
    touched = {str(l["product_id"]) for l in all_lines if l["product_id"] is not None}
    for frame, col in ((complaints, "Product_ID"), (offers, "Product_ID"), (dev, "Product_ID")):
        if not frame.empty and col in frame.columns:
            touched |= {str(v) for v in frame[col].dropna()}
    prod = raw["products"]
    prod_hit = prod[prod["Product_ID"].astype(str).isin(touched)] if touched else prod.head(0)
    products = {str(r["Product_ID"]): r for r in json_records(prod_hit)}

    keys = {str(l["hembaft_lot_key"]) for l in all_lines if l["hembaft_lot_key"] is not None}
    if not bridge.empty and "Hembaft_Lot_Key" in bridge.columns:
        keys |= {str(v) for v in bridge["Hembaft_Lot_Key"].dropna()}
    hl = _avail(raw["hembaft_lot"], ts)
    hembaft = json_records(hl[hl["Hembaft_Lot_Key"].astype(str).isin(keys)]) if keys else []

    sow_rows = sorted(json_records(sow), key=lambda r: str(r.get("Month_Key") or ""), reverse=True)
    revenue = sum(_f(l["total_amount"]) for l in all_lines)
    known_cost = [l for l in all_lines if l["gross_profit"] is not None]

    monthly: dict[str, dict] = {}
    for l in all_lines:
        mk = (l["sales_date"] or "")[:7]
        if not mk:
            continue
        e = monthly.setdefault(mk, {"month": mk, "revenue": 0.0, "kg": 0.0})
        e["revenue"] += _f(l["total_amount"])
        e["kg"] += _f(l["quantity"])

    return {
        "customer": json_records(cust)[0],
        "as_of": as_of,
        "timeline": timeline,
        "context": context_events(raw, customer_id, all_lines, ts),
        "event_dates": sorted(event_dates),
        "monthly": [monthly[k] for k in sorted(monthly)],
        "totals": {
            "invoices": len(invoice_rows),
            "sales_lines": len(all_lines),
            "revenue": revenue,
            "quantity": sum(_f(l["quantity"]) for l in all_lines),
            "collected": sum(i["collected_amount"] for i in invoice_rows),
            "outstanding": sum(i["outstanding"] for i in invoice_rows),
            "invoices_paid": sum(1 for i in invoice_rows if i["payment_status"] == "paid"),
            "invoices_partial": sum(1 for i in invoice_rows if i["payment_status"] == "partial"),
            "invoices_unpaid": sum(1 for i in invoice_rows if i["payment_status"] == "unpaid"),
            "bounced_invoices": sum(1 for i in invoice_rows if i["bounced"]),
            "gross_profit_known": sum(l["gross_profit"] for l in known_cost),
            "revenue_with_cost": sum(_f(l["total_amount"]) for l in known_cost),
            "lines_cost_actual": sum(1 for l in all_lines if l["cost_source"] == "actual"),
            "lines_cost_estimate": sum(1 for l in all_lines if l["cost_source"] == "estimate"),
            "lines_cost_missing": sum(1 for l in all_lines if l["cost_source"] == "none"),
            "lines_with_qc": sum(1 for l in all_lines if l["quality"]),
            "qc_fail": sum(1 for l in all_lines if l["quality"] and l["quality"].get("Lab_Result") == "رد"),
            "complaints": len(complaint_rows),
            "complaints_open": sum(1 for c in complaint_rows if not c["resolved_at"]),
            "crm": len(crm_rows),
            "offers": len(offers),
            "dev_requests": len(dev),
            "lots": len(lot_rows),
            "sow_months": len(sow_rows),
            "signals": len(signals),
            "first_sale": min((l["sales_date"] for l in all_lines if l["sales_date"]), default=None),
            "last_sale": max((l["sales_date"] for l in all_lines if l["sales_date"]), default=None),
        },
        "invoices": invoice_rows,
        "complaints": complaint_rows,
        "crm": crm_rows,
        "offers": sorted(json_records(offers), key=lambda r: str(r.get("Offer_Date") or ""), reverse=True),
        "dev_requests": sorted(json_records(dev), key=lambda r: str(r.get("Created_At") or ""), reverse=True),
        "lots": lot_rows,
        "share_of_wallet": sow_rows,
        "market_signals": sorted(
            json_records(signals), key=lambda r: str(r.get("Report_Date") or ""), reverse=True
        ),
        "hembaft_lot": hembaft,
        "products": products,
    }
