"""Demo CRM metrics engine — load Excel, scorecards, Home lists, quality chain."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pandas as pd

SHEETS = {
    "customers": "مشتریان",
    "products": "محصولات",
    "invoices": "فاکتورها",
    "sales": "فروش",
    "actual_costs": "اجزای_هزینه_تحقق",
    "collections": "وصول",
    "complaints": "شکایات",
    "complaint_bridge": "اتصال_شکایت",
    "crm": "تعاملات_CRM",
    "dev_requests": "درخواست_توسعه",
    "lab_quality": "کیفیت_لات",
    "hembaft_lot": "همبافت_لات",
    "offers": "آفرها",
    "share_of_wallet": "سهم_سبد",
    "market_signals": "سیگنال_بازار",
    "monthly_cost": "برآورد_هزینه_ماهانه",
}

RENAMES = {
    "products": {
        "شرح کالا": "Product_Name",
        "دسته بندی براقیت": "Luster_Class",
        "گروه کالا": "Product_Family",
        "گروه رنگ": "Color_Class",
        "زیرگروه کالا": "Denier_Subgroup",
    },
    "invoices": {
        "شماره فاکتور": "Invoice_No",
        "تاریخ": "Invoice_Date",
        "ماه": "Month_Code",
        "سال": "Year_Code",
    },
    "sales": {
        "ردیف فاکتور": "Invoice_Row",
        "تاریخ": "Sales_Date",
        "نوع پرداخت": "Payment_Type",
        "مقدار": "Quantity",
        "قیمت فی فروش": "Unit_Price",
        "مبلغ کل": "Total_Amount",
        "شماره فاکتور": "Invoice_No",
        "ماه": "Month_Code",
        "سال": "Year_Code",
        "دسته بندی براقیت": "Luster_Class",
        "گروه کالا": "Product_Family",
        "گروه رنگ": "Color_Class",
        "زیرگروه کالا": "Denier_Subgroup",
    },
    "actual_costs": {
        "شماره فاکتور": "Invoice_No",
        "هزینه کل به ازای واحد": "Cost_Per_Unit",
        "مقدار برگشتی": "Returned_Qty",
        "مبلغ برگشتی": "Returned_Amount",
    },
    "collections": {
        "شماره فاکتور": "Invoice_No",
        "تاریخ فاکتور": "Invoice_Date",
        "تاریخ سررسید": "Due_Date",
        "تاریخ رویداد وصول": "Event_Date",
        "مبلغ وصول": "Collected_Amount",
        "روز تأخیر": "Delay_Days",
        "چک برگشتی": "Bounced_Check",
    },
    "complaints": {"گروه کالا": "Product_Family"},
    "complaint_bridge": {
        "شماره فاکتور": "Invoice_No",
        "مقدار": "Quantity",
        "مقدار برگشتی": "Return_Qty",
        "Link_Available_At": "Available_At",
    },
    "offers": {"گروه کالا": "Product_Family"},
    "monthly_cost": {"هزینه کل برآوردی به ازای واحد": "Cost_Per_Unit_Est"},
}

ACTIVE_STATUS = "فعال"
OPEN_COMPLAINT = {"نیازمند بررسی", "درحال بررسی"}
HIGH_SEVERITY = {"زیاد", "بحرانی"}
LAB_FAIL = "رد"
BOUNCED_YES = "بله"
MASTER_SHEETS = {"customers", "products"}

DATASET = "demo.xlsx"


def data_dir() -> Path:
    env = os.environ.get("DATA_DIR")
    if env:
        return Path(env)
    here = Path(__file__).resolve().parent
    root = here.parent
    if (root / DATASET).exists():
        return root
    return Path(".")


def _as_of_ts(as_of) -> pd.Timestamp:
    return pd.Timestamp(as_of).normalize()


def _on_or_before(series: pd.Series, as_of) -> pd.Series:
    ts = pd.to_datetime(series, errors="coerce")
    return ts.notna() & (ts.dt.normalize() <= _as_of_ts(as_of))


def _after(series: pd.Series, as_of) -> pd.Series:
    ts = pd.to_datetime(series, errors="coerce")
    return ts.notna() & (ts.dt.normalize() > _as_of_ts(as_of))


def month_windows(as_of) -> dict:
    end = pd.Timestamp(as_of).to_period("M")
    def keys(n, offset=0):
        return [(end - offset - i).strftime("%Y-%m") for i in range(n)]
    return {
        "last3": keys(3, 0),
        "prior3": keys(3, 3),
        "trail12": keys(12, 0),
        "as_of_month": end.strftime("%Y-%m"),
    }


def json_records(df: pd.DataFrame) -> list:
    if df is None or df.empty:
        return []
    return json.loads(df.to_json(orient="records", date_format="iso"))


def _rename(df: pd.DataFrame, alias: str) -> pd.DataFrame:
    return df.rename(columns=RENAMES.get(alias, {}))


def _jalali_to_gregorian(series: pd.Series) -> pd.Series:
    """Fix mixed-calendar date columns: ' 13xx/mm/dd' rows are Jalali."""
    import jdatetime

    def conv(v):
        s = str(v)
        if len(s) == 10 and s[4] == "/" and s[:2] in ("13", "14"):
            y, m, d = (int(p) for p in s.split("/"))
            return jdatetime.date(y, m, d).togregorian().strftime("%Y-%m-%d")
        return v

    return series.map(conv)


def load_workbook(path: Path | None = None) -> dict[str, pd.DataFrame]:
    xlsx = (path or data_dir()) / DATASET
    xl = pd.ExcelFile(xlsx)
    raw = {}
    for alias, sheet in SHEETS.items():
        df = _rename(pd.read_excel(xl, sheet), alias)
        if alias == "customers" and "Relationship_Start_Date" in df.columns:
            df["Relationship_Start_Date"] = _jalali_to_gregorian(df["Relationship_Start_Date"])
        for col in df.columns:
            if "Date" in col or col.endswith("_At") or col in (
                "Available_At",
                "Event_Time",
                "Updated_At",
                "Created_At",
                "Resolved_At",
                "Decision_At",
                "Measured_At",
                "Production_Date",
                "First_Observed_Date",
                "Purchase_Date",
                "Offer_Date",
                "Cost_Close_Date",
                "Report_Date",
            ):
                df[col] = pd.to_datetime(df[col], errors="coerce")
        raw[alias] = df
    return raw


def apply_as_of(raw: dict, as_of: pd.Timestamp) -> dict:
    out = {}
    for name, df in raw.items():
        if name in MASTER_SHEETS or "Available_At" not in df.columns:
            out[name] = df.copy()
            continue
        out[name] = df.loc[_on_or_before(df["Available_At"], as_of)].copy()
    c = out["complaints"]
    if "Resolution_Available_At" in c.columns:
        late = _after(c["Resolution_Available_At"], as_of)
        c.loc[late, ["Resolved_At", "Resolution_Text"]] = None
        if "Complaint_Status" in c:
            c.loc[late, "Complaint_Status"] = "درحال بررسی"
    o = out["offers"]
    if "Decision_Available_At" in o.columns:
        late = _after(o["Decision_Available_At"], as_of)
        o.loc[late, ["Result", "Decision_At"]] = None
    return out


def line_profit(sales: pd.DataFrame, actual_costs: pd.DataFrame, monthly_cost: pd.DataFrame) -> pd.DataFrame:
    s = sales.copy()
    s["Quantity"] = pd.to_numeric(s["Quantity"], errors="coerce")
    s["Total_Amount"] = pd.to_numeric(s["Total_Amount"], errors="coerce")
    s["Month_Key"] = pd.to_datetime(s["Sales_Date"], errors="coerce").dt.strftime("%Y-%m")
    costs = actual_costs.copy()
    if not costs.empty:
        costs["Cost_Per_Unit"] = pd.to_numeric(costs["Cost_Per_Unit"], errors="coerce")
        costs["Returned_Amount"] = pd.to_numeric(costs["Returned_Amount"], errors="coerce")
        if "Available_At" in costs.columns:
            costs = costs.sort_values("Available_At")
        costs = costs.drop_duplicates("Sales_Line_ID", keep="last")
        s = s.merge(
            costs[["Sales_Line_ID", "Cost_Per_Unit", "Returned_Amount"]],
            on="Sales_Line_ID",
            how="left",
        )
    else:
        s["Cost_Per_Unit"] = pd.NA
        s["Returned_Amount"] = 0.0
    est = monthly_cost.copy()
    if not est.empty:
        est["Cost_Per_Unit_Est"] = pd.to_numeric(est["Cost_Per_Unit_Est"], errors="coerce")
        if "Available_At" in est.columns:
            est = est.sort_values("Available_At")
        est = est.drop_duplicates(["Product_ID", "Month_Key"], keep="last")
        s = s.merge(est[["Product_ID", "Month_Key", "Cost_Per_Unit_Est"]], on=["Product_ID", "Month_Key"], how="left")
    else:
        s["Cost_Per_Unit_Est"] = pd.NA
    s["cost_per_unit"] = s["Cost_Per_Unit"].where(s["Cost_Per_Unit"].notna(), s["Cost_Per_Unit_Est"])
    s["cost_missing"] = s["cost_per_unit"].isna()
    s["Returned_Amount"] = pd.to_numeric(s["Returned_Amount"], errors="coerce").fillna(0)
    profit = s["Total_Amount"] - s["Quantity"] * s["cost_per_unit"] - s["Returned_Amount"]
    s["gross_profit"] = profit.where(~s["cost_missing"])
    return s


def _drop_pct(prior, last):
    prior = pd.to_numeric(prior, errors="coerce")
    last = pd.to_numeric(last, errors="coerce")
    return ((prior - last) / prior).where(prior > 0)


def _margin(profit, revenue, missing):
    revenue = pd.to_numeric(revenue, errors="coerce")
    profit = pd.to_numeric(profit, errors="coerce")
    missing = missing.fillna(False).astype(bool)
    return (profit / revenue).where((revenue > 0) & ~missing)


def _agg_window(lines: pd.DataFrame, months: list[str], id_col: str) -> pd.DataFrame:
    w = lines[lines["Month_Key"].isin(months)]
    if w.empty:
        return pd.DataFrame(columns=[id_col, "kg", "revenue", "profit", "cost_missing"])
    g = w.groupby(id_col, dropna=False)
    return pd.DataFrame({
        "kg": g["Quantity"].sum(),
        "revenue": g["Total_Amount"].sum(),
        "profit": g["gross_profit"].sum(min_count=1),
        "cost_missing": g["cost_missing"].any(),
    }).reset_index()


def _sow_latest(sow: pd.DataFrame, as_of_month: str) -> pd.DataFrame:
    if sow.empty:
        return pd.DataFrame(columns=[
            "Customer_ID", "sow_pct", "sow_drop_pp", "main_competitor", "estimated_total_purchase",
        ])
    df = sow.copy()
    df = df[df["Month_Key"].astype(str) <= as_of_month]
    if df.empty:
        return pd.DataFrame(columns=[
            "Customer_ID", "sow_pct", "sow_drop_pp", "main_competitor", "estimated_total_purchase",
        ])
    df["est"] = pd.to_numeric(df["Estimated_Total_Purchase"], errors="coerce")
    df["demo"] = pd.to_numeric(df["Company_Purchase"], errors="coerce")
    df["sow_pct"] = (df["demo"] / df["est"] * 100).where(df["est"] > 0)
    df = df.sort_values("Month_Key")
    latest = df.drop_duplicates("Customer_ID", keep="last")[
        ["Customer_ID", "Month_Key", "sow_pct", "Main_Competitor", "Estimated_Total_Purchase"]
    ].rename(columns={
        "Main_Competitor": "main_competitor",
        "Estimated_Total_Purchase": "estimated_total_purchase",
    })
    latest["prev_key"] = (
        pd.to_datetime(latest["Month_Key"] + "-01") - pd.DateOffset(months=3)
    ).dt.strftime("%Y-%m")
    prev = df[["Customer_ID", "Month_Key", "sow_pct"]].rename(
        columns={"Month_Key": "prev_key", "sow_pct": "sow_pct_prev"}
    )
    latest = latest.merge(prev, on=["Customer_ID", "prev_key"], how="left")
    latest["sow_drop_pp"] = latest["sow_pct_prev"] - latest["sow_pct"]
    return latest.drop(columns=["Month_Key", "prev_key", "sow_pct_prev"])


def customer_scorecards(frames: dict, lines: pd.DataFrame, win: dict) -> pd.DataFrame:
    cust = frames["customers"].copy()
    last3 = _agg_window(lines, win["last3"], "Customer_ID").rename(columns=lambda c: c if c == "Customer_ID" else f"{c}_last3")
    prior3 = _agg_window(lines, win["prior3"], "Customer_ID").rename(columns=lambda c: c if c == "Customer_ID" else f"{c}_prior3")
    trail = _agg_window(lines, win["trail12"], "Customer_ID").rename(columns=lambda c: c if c == "Customer_ID" else f"{c}_trail12")
    last_inv = lines.groupby("Customer_ID")["Sales_Date"].max().rename("last_invoice_date").reset_index()
    sow = _sow_latest(frames["share_of_wallet"], win["as_of_month"])

    complaints = frames["complaints"]
    open_hi = complaints[
        complaints["Severity"].isin(HIGH_SEVERITY) & complaints["Complaint_Status"].isin(OPEN_COMPLAINT)
    ]
    flags = (
        open_hi.groupby("Customer_ID").size().gt(0).rename("open_critical_or_high").reset_index()
        if not open_hi.empty else pd.DataFrame({"Customer_ID": [], "open_critical_or_high": []})
    )
    c_last = complaints.copy()
    c_last["Month_Key"] = pd.to_datetime(c_last.get("Created_At", c_last["Available_At"]), errors="coerce").dt.strftime("%Y-%m")
    c_cnt = (
        c_last[c_last["Month_Key"].isin(win["last3"])].groupby("Customer_ID").size().rename("complaint_count_last3").reset_index()
        if not c_last.empty else pd.DataFrame({"Customer_ID": [], "complaint_count_last3": []})
    )

    col = frames["collections"].copy()
    if not col.empty:
        col["Month_Key"] = pd.to_datetime(col["Event_Date"], errors="coerce").dt.strftime("%Y-%m")
        ct = col[col["Month_Key"].isin(win["trail12"])]
        delay = ct.groupby("Customer_ID")["Delay_Days"].mean().rename("delay_days_mean_trail12").reset_index() if not ct.empty else pd.DataFrame({"Customer_ID": [], "delay_days_mean_trail12": []})
        bounced = (
            ct[ct["Bounced_Check"] == BOUNCED_YES].groupby("Customer_ID").size().rename("bounced_count_trail12").reset_index()
            if not ct.empty else pd.DataFrame({"Customer_ID": [], "bounced_count_trail12": []})
        )
    else:
        delay = pd.DataFrame({"Customer_ID": [], "delay_days_mean_trail12": []})
        bounced = pd.DataFrame({"Customer_ID": [], "bounced_count_trail12": []})

    ret = lines[lines["Month_Key"].isin(win["trail12"])].groupby("Customer_ID")["Returned_Amount"].sum().rename("return_amount_trail12").reset_index()

    out = cust.merge(last3, on="Customer_ID", how="left")
    out = out.merge(prior3, on="Customer_ID", how="left")
    out = out.merge(trail, on="Customer_ID", how="left")
    out = out.merge(last_inv, on="Customer_ID", how="left")
    out = out.merge(sow, on="Customer_ID", how="left")
    out = out.merge(flags, on="Customer_ID", how="left")
    out = out.merge(c_cnt, on="Customer_ID", how="left")
    out = out.merge(delay, on="Customer_ID", how="left")
    out = out.merge(bounced, on="Customer_ID", how="left")
    out = out.merge(ret, on="Customer_ID", how="left")

    for col in (
        "kg_last3", "kg_prior3", "kg_trail12",
        "revenue_last3", "revenue_prior3", "revenue_trail12",
        "complaint_count_last3", "bounced_count_trail12", "return_amount_trail12",
    ):
        if col in out.columns:
            out[col] = pd.to_numeric(out[col], errors="coerce").fillna(0)
    out["open_critical_or_high"] = out["open_critical_or_high"].fillna(False).astype(bool)
    out["cost_missing"] = out.get("cost_missing_trail12", pd.Series(False, index=out.index)).fillna(False).astype(bool)
    out["kg_drop_pct"] = _drop_pct(out["kg_prior3"], out["kg_last3"])
    out["rev_drop_pct"] = _drop_pct(out["revenue_prior3"], out["revenue_last3"])
    out["margin_pct_last3"] = _margin(out.get("profit_last3"), out["revenue_last3"], out.get("cost_missing_last3", out["cost_missing"]))
    out["margin_pct_prior3"] = _margin(out.get("profit_prior3"), out["revenue_prior3"], out.get("cost_missing_prior3", out["cost_missing"]))
    out["margin_pct_trail12"] = _margin(out.get("profit_trail12"), out["revenue_trail12"], out["cost_missing"])

    out = out.rename(columns={
        "Customer_ID": "customer_id",
        "Customer_Segment": "segment",
        "Customer_Status": "status",
        "Sales_Rep_ID": "sales_rep_id",
        "Credit_Limit": "credit_limit",
        "Payment_Terms_Days": "payment_terms_days",
    })
    keep = [
        "customer_id", "segment", "status", "sales_rep_id", "credit_limit", "payment_terms_days",
        "kg_last3", "kg_prior3", "kg_trail12", "kg_drop_pct",
        "revenue_last3", "revenue_prior3", "revenue_trail12", "rev_drop_pct",
        "profit_last3", "profit_prior3", "profit_trail12",
        "margin_pct_last3", "margin_pct_prior3", "margin_pct_trail12",
        "sow_pct", "sow_drop_pp", "main_competitor", "estimated_total_purchase",
        "last_invoice_date", "complaint_count_last3", "open_critical_or_high",
        "delay_days_mean_trail12", "bounced_count_trail12", "return_amount_trail12",
        "cost_missing",
    ]
    for k in keep:
        if k not in out.columns:
            out[k] = pd.NA
    return out[keep]


def product_scorecards(frames: dict, lines: pd.DataFrame, win: dict) -> pd.DataFrame:
    products = frames["products"].copy()
    trail = _agg_window(lines, win["trail12"], "Product_ID")
    buyers = (
        lines[lines["Month_Key"].isin(win["trail12"])]
        .groupby("Product_ID")["Customer_ID"].nunique()
        .rename("buyer_count")
        .reset_index()
        if not lines.empty else pd.DataFrame({"Product_ID": [], "buyer_count": []})
    )
    last_sale = lines.groupby("Product_ID")["Sales_Date"].max().rename("last_sale_date").reset_index()
    n_lines = (
        lines[lines["Month_Key"].isin(win["trail12"])].groupby("Product_ID").size().rename("sales_line_count").reset_index()
        if not lines.empty else pd.DataFrame({"Product_ID": [], "sales_line_count": []})
    )
    comps = frames["complaints"].copy()
    if not comps.empty:
        comps["Month_Key"] = pd.to_datetime(comps.get("Created_At", comps["Available_At"]), errors="coerce").dt.strftime("%Y-%m")
        cc = comps[comps["Month_Key"].isin(win["trail12"])].groupby("Product_ID").size().rename("complaint_count").reset_index()
    else:
        cc = pd.DataFrame({"Product_ID": [], "complaint_count": []})

    out = products.merge(trail, on="Product_ID", how="left")
    out = out.merge(buyers, on="Product_ID", how="left")
    out = out.merge(last_sale, on="Product_ID", how="left")
    out = out.merge(n_lines, on="Product_ID", how="left")
    out = out.merge(cc, on="Product_ID", how="left")
    out["kg"] = pd.to_numeric(out.get("kg"), errors="coerce").fillna(0)
    out["revenue"] = pd.to_numeric(out.get("revenue"), errors="coerce").fillna(0)
    out["buyer_count"] = out["buyer_count"].fillna(0)
    out["sales_line_count"] = out["sales_line_count"].fillna(0)
    out["complaint_count"] = out["complaint_count"].fillna(0)
    out["cost_missing"] = out.get("cost_missing", pd.Series(False, index=out.index)).fillna(False).astype(bool)
    out["margin_pct"] = _margin(out.get("profit"), out["revenue"], out["cost_missing"])
    out["complaint_rate"] = (out["complaint_count"] / out["sales_line_count"]).where(out["sales_line_count"] > 0)
    out = out.rename(columns={
        "Product_ID": "product_id",
        "Product_Name": "product_name",
        "Product_Family": "product_family",
        "Denier_Subgroup": "denier_subgroup",
        "Luster_Class": "luster_class",
        "Color_Class": "color_class",
        "profit": "profit",
    })
    keep = [
        "product_id", "product_name", "product_family", "denier_subgroup", "luster_class", "color_class",
        "kg", "revenue", "profit", "margin_pct", "complaint_count", "complaint_rate",
        "buyer_count", "last_sale_date", "cost_missing",
    ]
    for k in keep:
        if k not in out.columns:
            out[k] = pd.NA
    return out[keep]


def home_rankings(cust: pd.DataFrame, n: int = 10) -> dict[str, pd.DataFrame]:
    a = cust[cust["status"] == ACTIVE_STATUS].copy()
    ar = a[a["kg_prior3"] > 0].copy()
    ar["at_risk_score"] = (
        0.35 * ar["kg_drop_pct"].clip(lower=0).fillna(0)
        + 0.25 * ar["rev_drop_pct"].clip(lower=0).fillna(0)
        + 0.20 * ar["sow_drop_pp"].clip(lower=0).fillna(0) / 100
        + 0.20 * ar["open_critical_or_high"].astype(float)
    )
    at_risk = ar.sort_values(["at_risk_score", "customer_id"], ascending=[False, True]).head(n)
    whales = a[a["margin_pct_trail12"].notna() & (a["margin_pct_trail12"] < 0.05)]
    whales = whales.sort_values(["revenue_trail12", "customer_id"], ascending=[False, True]).head(n)
    sow = a[a["sow_pct"].notna()]
    if sow.empty:
        low = sow
    else:
        q = sow["sow_pct"].quantile(0.1)
        low = sow[sow["sow_pct"] <= q].sort_values(
            ["estimated_total_purchase", "customer_id"], ascending=[False, True]
        ).head(n)
    cols_ar = [
        "customer_id", "segment", "at_risk_score", "kg_drop_pct", "rev_drop_pct",
        "sow_drop_pp", "open_critical_or_high", "complaint_count_last3", "kg_last3", "kg_prior3",
    ]
    cols_w = [
        "customer_id", "segment", "revenue_trail12", "margin_pct_trail12",
        "profit_trail12", "kg_drop_pct", "cost_missing",
    ]
    cols_s = ["customer_id", "segment", "sow_pct", "estimated_total_purchase", "main_competitor"]
    if "complaint_count_last3" not in at_risk.columns:
        at_risk = at_risk.copy()
        at_risk["complaint_count_last3"] = 0
    if "kg_drop_pct" not in whales.columns:
        whales = whales.copy()
        whales["kg_drop_pct"] = pd.NA
    return {
        "at_risk": at_risk[[c for c in cols_ar if c in at_risk.columns]],
        "unprofitable_whales": whales[[c for c in cols_w if c in whales.columns]],
        "low_sow": low[[c for c in cols_s if c in low.columns]] if not low.empty else pd.DataFrame(columns=cols_s),
    }


def quality_chain(frames: dict) -> pd.DataFrame:
    # METADATA: QC↔sales optional 0..1 on Sales_Line_ID; tracking key is Hembaft_Lot_Key (not Hembaft_ID==Lot_ID).
    bridge = frames["complaint_bridge"].copy()
    if bridge.empty:
        return pd.DataFrame()
    comps = frames["complaints"][
        [c for c in ["Complaint_ID", "Customer_ID", "Product_ID", "Severity", "Complaint_Status", "Complaint_Title", "Complaint_Text"] if c in frames["complaints"].columns]
    ]
    qc = frames["lab_quality"].copy()
    out = bridge.merge(comps, on="Complaint_ID", how="left", suffixes=("", "_c"))
    if "Customer_ID_c" in out.columns:
        out["Customer_ID"] = out["Customer_ID"].where(out["Customer_ID"].notna(), out["Customer_ID_c"])
    out["quality_record_id"] = pd.NA
    if not qc.empty:
        for key in ("Sales_Line_ID", "Hembaft_Lot_Key", "Lot_ID"):
            if key not in qc.columns or key not in out.columns:
                continue
            latest = qc.dropna(subset=[key]).sort_values("Available_At").drop_duplicates(key, keep="last")
            mapped = out[key].map(latest.set_index(key)["Quality_Record_ID"])
            out["quality_record_id"] = out["quality_record_id"].where(out["quality_record_id"].notna(), mapped)
        metrics = qc.rename(columns={
            "Quality_Record_ID": "quality_record_id",
            "Lab_Result": "lab_result",
            "Tensile_Strength_cN_dtex": "tensile_strength_cn_dtex",
            "Elongation_Pct": "elongation_pct",
            "Evenness_CV_Pct": "evenness_cv_pct",
            "Oil_Pickup_Pct": "oil_pickup_pct",
            "Measured_At": "measured_at",
        })
        mcols = [c for c in [
            "quality_record_id", "lab_result", "tensile_strength_cn_dtex",
            "elongation_pct", "evenness_cv_pct", "oil_pickup_pct", "measured_at",
        ] if c in metrics.columns]
        out = out.merge(metrics[mcols], on="quality_record_id", how="left")
    if "lab_result" not in out.columns:
        out["lab_result"] = pd.NA
    out["qc_fail"] = out["lab_result"].map({LAB_FAIL: True, "قبول": False})
    rename = {
        "Complaint_ID": "complaint_id",
        "Customer_ID": "customer_id",
        "Product_ID": "product_id",
        "Sales_Line_ID": "sales_line_id",
        "Invoice_No": "invoice_no",
        "Lot_ID": "lot_id",
        "Hembaft_Lot_Key": "hembaft_lot_key",
        "Return_Qty": "return_qty",
        "Complaint_Result": "complaint_result",
        "Severity": "severity",
        "Complaint_Status": "complaint_status",
        "Complaint_Title": "complaint_title",
    }
    out = out.rename(columns=rename)
    keep = [
        "complaint_id", "customer_id", "product_id", "sales_line_id", "invoice_no",
        "lot_id", "hembaft_lot_key", "return_qty", "complaint_result",
        "severity", "complaint_status", "complaint_title",
        "lab_result", "qc_fail", "quality_record_id",
        "tensile_strength_cn_dtex", "elongation_pct", "evenness_cv_pct", "oil_pickup_pct", "measured_at",
    ]
    for k in keep:
        if k not in out.columns:
            out[k] = pd.NA
    return out[keep]


def lot_radar(chain: pd.DataFrame) -> pd.DataFrame:
    """QC-fail lots shipped with no complaint yet."""
    if chain.empty:
        return pd.DataFrame()
    fail = chain[chain["qc_fail"] == True].copy()
    # Keep only rows where no complaint was filed
    silent = fail[fail["complaint_id"].isna() | (fail["complaint_id"].astype(str).str.strip() == "")]
    if silent.empty:
        return pd.DataFrame()
    # Aggregate per lot
    agg = (
        silent.groupby("lot_id", dropna=True)
        .agg(
            product_id=("product_id", "first"),
            affected_customers=("customer_id", "nunique"),
            total_kg=("return_qty", "sum"),
            lab_result=("lab_result", "first"),
            tensile_strength_cn_dtex=("tensile_strength_cn_dtex", "first"),
            elongation_pct=("elongation_pct", "first"),
            evenness_cv_pct=("evenness_cv_pct", "first"),
            oil_pickup_pct=("oil_pickup_pct", "first"),
        )
        .reset_index()
    )
    # Attach per-lot customer list as a separate helper (for detail endpoint)
    return agg


def lot_radar_customers(chain: pd.DataFrame, lot_id: str) -> pd.DataFrame:
    """All customers who received a given lot (silent or not)."""
    if chain.empty:
        return pd.DataFrame()
    rows = chain[chain["lot_id"] == lot_id]
    keep = [c for c in ["customer_id", "invoice_no", "sales_line_id", "return_qty",
                         "complaint_id", "complaint_status", "qc_fail", "lab_result"] if c in rows.columns]
    return rows[keep].drop_duplicates()


def latest_crm(crm: pd.DataFrame) -> pd.DataFrame:
    if crm.empty:
        return crm
    df = crm.sort_values("Record_Version")
    return df.drop_duplicates("Interaction_ID", keep="last")


def monthly_trend(lines: pd.DataFrame, sow: pd.DataFrame, customer_id: str) -> pd.DataFrame:
    sl = lines[lines["Customer_ID"].astype(str) == str(customer_id)]
    kg = sl.groupby("Month_Key").agg(kg=("Quantity", "sum"), revenue=("Total_Amount", "sum")).reset_index()
    sw = sow[sow["Customer_ID"].astype(str) == str(customer_id)].copy() if not sow.empty and "Customer_ID" in sow.columns else pd.DataFrame()
    if not sw.empty:
        sw["est"] = pd.to_numeric(sw["Estimated_Total_Purchase"], errors="coerce")
        sw["demo"] = pd.to_numeric(sw["Company_Purchase"], errors="coerce")
        sw["sow_pct"] = (sw["demo"] / sw["est"] * 100).where(sw["est"] > 0)
        sw = sw.rename(columns={"Month_Key": "Month_Key"})[["Month_Key", "sow_pct", "Main_Competitor"]]
        kg = kg.merge(sw, on="Month_Key", how="outer")
    kg = kg.rename(columns={"Month_Key": "month_key", "Main_Competitor": "main_competitor"})
    if not kg.empty:
        kg = kg.sort_values("month_key")
    return kg


PERSIAN_KEYS = {
    "چک برگشتی": "bounced_check",
    "روز تأخیر": "delay_days",
    "مبلغ وصول": "collected_amount",
    "تاریخ رویداد وصول": "event_date",
    "تاریخ فاکتور": "invoice_date",
    "تاریخ سررسید": "due_date",
    "شماره فاکتور": "invoice_no",
}


def _snake_key(name: str) -> str:
    name = str(name)
    if name in PERSIAN_KEYS:
        return PERSIAN_KEYS[name]
    out = []
    prev_lower = False
    for ch in name:
        if ch in " _-":
            out.append("_")
            prev_lower = False
            continue
        if ch.isupper() and prev_lower:
            out.append("_")
        out.append(ch.lower())
        prev_lower = ch.islower() or ch.isdigit()
    return "".join(out).replace("__", "_")


def english_records(df: pd.DataFrame) -> list:
    recs = json_records(df)
    return [{_snake_key(k): v for k, v in row.items()} for row in recs]


def _isna(v) -> bool:
    if v is None:
        return True
    try:
        return bool(pd.isna(v))
    except (TypeError, ValueError):
        return False


def _cite(kind: str, value) -> dict | None:
    if _isna(value):
        return None
    s = str(value).strip()
    if s in ("", "nan", "None"):
        return None
    return {"kind": kind, "id": s}


def _fmt_num(v, digits=1) -> str:
    if _isna(v):
        return "—"
    x = float(v)
    if abs(x) >= 100 or digits == 0:
        return f"{x:.0f}"
    return f"{x:.{digits}f}"


def _fmt_pct_frac(v) -> str:
    if _isna(v):
        return "—"
    return f"{float(v) * 100:.0f}%"


def _open_high_chain(chain: pd.DataFrame) -> pd.DataFrame:
    if chain is None or chain.empty:
        return pd.DataFrame()
    sev = chain["severity"] if "severity" in chain.columns else pd.Series(dtype=object)
    st = chain["complaint_status"] if "complaint_status" in chain.columns else pd.Series(dtype=object)
    return chain[sev.isin(HIGH_SEVERITY) & st.isin(OPEN_COMPLAINT)]


def sow_bottom_decile(cust: pd.DataFrame) -> float | None:
    a = cust[(cust["status"] == ACTIVE_STATUS) & cust["sow_pct"].notna()]
    if a.empty:
        return None
    return float(a["sow_pct"].quantile(0.1))


def customer_nba(card: dict, chain: pd.DataFrame, sow_q10: float | None) -> dict:
    cid = card["customer_id"]
    kg_drop = card.get("kg_drop_pct")
    sow_drop = card.get("sow_drop_pp")
    sow_pct = card.get("sow_pct")
    margin = card.get("margin_pct_trail12")
    cost_missing = bool(card.get("cost_missing"))
    bounced = float(card.get("bounced_count_trail12") or 0)
    delay = card.get("delay_days_mean_trail12")
    competitor = None if _isna(card.get("main_competitor")) else str(card.get("main_competitor"))
    last_inv = card.get("last_invoice_date")
    kg_last3 = card.get("kg_last3")

    chain = chain if chain is not None else pd.DataFrame()
    open_hi = _open_high_chain(chain)
    fails = chain[chain["qc_fail"] == True] if not chain.empty and "qc_fail" in chain.columns else pd.DataFrame()
    has_open = not open_hi.empty
    has_fail = not fails.empty

    discount_ok = (not cost_missing) and (not _isna(margin)) and float(margin) >= 0.05
    extend_ok = bounced == 0 and (_isna(delay) or float(delay) < 30)

    why: list[dict] = []
    if not _isna(kg_drop) and float(kg_drop) > 0:
        month = None
        if not _isna(last_inv):
            month = str(last_inv)[:7]
        cites = [c for c in (_cite("customer_id", cid), _cite("month", month)) if c]
        why.append({
            "text": f"خرید kg در سه ماه اخیر نسبت به سه ماه قبل {_fmt_pct_frac(kg_drop)} افت داشته است.",
            "citations": cites,
        })
    if has_open:
        row = open_hi.iloc[0]
        cites = [c for c in (_cite("complaint_id", row.get("complaint_id")), _cite("customer_id", cid)) if c]
        sev = row.get("severity") if not _isna(row.get("severity")) else "—"
        why.append({
            "text": f"شکایت باز با شدت {sev} ثبت شده است.",
            "citations": cites,
        })
    if has_fail:
        row = fails.iloc[0]
        cites = [c for c in (_cite("lot_id", row.get("lot_id")), _cite("complaint_id", row.get("complaint_id"))) if c]
        why.append({
            "text": "نتیجه آزمایشگاه لات رد شده است.",
            "citations": cites,
        })
    if not _isna(sow_drop) and float(sow_drop) > 0:
        cites = [c for c in (_cite("customer_id", cid),) if c]
        comp = competitor or "نامشخص"
        why.append({
            "text": f"سهم سبد {_fmt_num(sow_drop, 1)} واحد درصد کاهش یافته؛ رقیب اصلی {comp}.",
            "citations": cites,
        })
    if cost_missing:
        why.append({
            "text": "هزینه واقعی یا برآوردی برای بخشی از خطوط فروش ناقص است؛ حاشیه قابل اتکا نیست.",
            "citations": [c for c in (_cite("customer_id", cid),) if c],
        })
    elif not _isna(margin) and float(margin) < 0.05:
        label = "منفی" if float(margin) < 0 else f"{_fmt_pct_frac(margin)}"
        why.append({
            "text": f"حاشیه سود دوازده‌ماهه {label} است.",
            "citations": [c for c in (_cite("customer_id", cid),) if c],
        })
    if bounced > 0:
        why.append({
            "text": f"{_fmt_num(bounced, 0)} فقره چک برگشتی در دوازده ماه.",
            "citations": [c for c in (_cite("customer_id", cid),) if c],
        })
    if not _isna(delay) and float(delay) >= 30:
        why.append({
            "text": f"میانگین تأخیر وصول {_fmt_num(delay, 0)} روز است.",
            "citations": [c for c in (_cite("customer_id", cid),) if c],
        })

    open_fail = open_hi[open_hi["qc_fail"] == True] if has_open and "qc_fail" in open_hi.columns else pd.DataFrame()
    action_row = open_fail.iloc[0] if not open_fail.empty else (open_hi.iloc[0] if has_open else (fails.iloc[0] if has_fail else None))
    complaint_id = None if action_row is None else action_row.get("complaint_id")
    lot_id = None if action_row is None else action_row.get("lot_id")
    if has_fail and _isna(lot_id):
        lot_id = fails.iloc[0].get("lot_id")

    low_sow = (not _isna(sow_pct) and sow_q10 is not None and float(sow_pct) <= sow_q10)

    if has_open and has_fail:
        action = f"اعزام خدمات فنی برای لات {lot_id or '—'} و پیگیری شکایت {complaint_id or '—'}."
    elif has_open:
        action = f"بستن شکایت باز {complaint_id or '—'} قبل از پیشنهاد قیمت جدید."
    elif not _isna(kg_drop) and float(kg_drop) >= 0.2 and competitor:
        action = f"بازدید فروش برای جلوگیری از ریزش سهم به {competitor}."
    elif low_sow and discount_ok:
        action = "پیشنهاد افزایش سهم سبد با شرایط رقابتی محدود."
    elif (not _isna(margin) and float(margin) < 0.05) or cost_missing:
        action = "بازنگری قیمت و تخفیف؛ حاشیه نازک است یا هزینه ناقص است."
    else:
        date_s = str(last_inv)[:10] if not _isna(last_inv) else "—"
        action = f"پیگیری بر اساس آخرین فاکتور {date_s} و خرید {_fmt_num(kg_last3, 0)} kg در سه ماه اخیر."

    if (not _isna(kg_drop) and float(kg_drop) >= 0.2) or has_open or (not _isna(margin) and float(margin) < 0):
        urgency = "risk"
    elif has_fail or (not _isna(margin) and float(margin) < 0.05) or (not _isna(sow_drop) and float(sow_drop) > 0):
        urgency = "warn"
    else:
        urgency = "ok"

    summary_bits = [b["text"] for b in why[:3]]
    summary = " ".join(summary_bits) if summary_bits else action

    if cost_missing:
        money_note = "هزینه ناقص است؛ تخفیف پیشنهاد نشود."
    elif discount_ok:
        money_note = "تخفیف در محدوده حاشیه فعلی مجاز است."
    else:
        money_note = "حاشیه برای تخفیف کافی نیست."
    if not extend_ok:
        money_note += " تمدید مهلت توصیه نمی‌شود."

    return {
        "customer_id": cid,
        "urgency": urgency,
        "summary": summary,
        "why": why,
        "action": action,
        "money": {
            "discount_ok": discount_ok,
            "extend_terms_ok": extend_ok,
            "margin_pct_trail12": None if _isna(margin) else float(margin),
            "cost_missing": cost_missing,
            "note": money_note,
        },
    }


def build_nba(snap: dict, customer_id: str) -> dict:
    card_df = snap["customers"]
    row = card_df[card_df["customer_id"].astype(str) == str(customer_id)]
    if row.empty:
        return {}
    card = json_records(row)[0]
    chain = snap["chain"]
    if chain is None or chain.empty:
        chain = pd.DataFrame()
    else:
        chain = chain[chain["customer_id"].astype(str) == str(customer_id)]
    out = customer_nba(card, chain, sow_bottom_decile(card_df))
    out["as_of"] = snap["as_of"]
    return out


def product_drilldown(snap: dict, product_id: str) -> dict:
    win = snap["windows"]
    lines = snap["lines"]
    trail = lines[(lines["Product_ID"].astype(str) == str(product_id)) & (lines["Month_Key"].isin(win["trail12"]))]
    if trail.empty:
        buyers = pd.DataFrame(columns=["customer_id", "kg", "revenue"])
        lots = pd.DataFrame(columns=["lot_id", "kg", "last_sale_date"])
    else:
        buyers = (
            trail.groupby("Customer_ID", dropna=False)
            .agg(kg=("Quantity", "sum"), revenue=("Total_Amount", "sum"))
            .reset_index()
            .sort_values(["kg", "Customer_ID"], ascending=[False, True])
            .head(10)
            .rename(columns={"Customer_ID": "customer_id"})
        )
        if "Lot_ID" in trail.columns:
            lots = (
                trail.dropna(subset=["Lot_ID"])
                .groupby("Lot_ID", dropna=False)
                .agg(kg=("Quantity", "sum"), last_sale_date=("Sales_Date", "max"))
                .reset_index()
                .sort_values(["kg", "Lot_ID"], ascending=[False, True])
                .head(20)
                .rename(columns={"Lot_ID": "lot_id"})
            )
        else:
            lots = pd.DataFrame(columns=["lot_id", "kg", "last_sale_date"])
    comps = snap["frames"]["complaints"]
    if comps is None or comps.empty or "Product_ID" not in comps.columns:
        complaints = pd.DataFrame(columns=["complaint_id", "customer_id", "severity", "complaint_status"])
    else:
        c = comps[comps["Product_ID"].astype(str) == str(product_id)].copy()
        complaints = pd.DataFrame({
            "complaint_id": c["Complaint_ID"] if "Complaint_ID" in c.columns else pd.Series(dtype=object),
            "customer_id": c["Customer_ID"] if "Customer_ID" in c.columns else pd.Series(dtype=object),
            "severity": c["Severity"] if "Severity" in c.columns else pd.Series(dtype=object),
            "complaint_status": c["Complaint_Status"] if "Complaint_Status" in c.columns else pd.Series(dtype=object),
        })
    return {
        "buyers": json_records(buyers),
        "complaints": json_records(complaints),
        "lots": json_records(lots),
    }


class Engine:
    def __init__(self, data_dir_path: Path | None = None):
        self.raw = load_workbook(data_dir_path)
        inv = self.raw["invoices"]["Available_At"]
        self.default_as_of = _as_of_ts(inv.max())
        self._cache: dict[str, dict] = {}

    @classmethod
    def from_raw(cls, raw: dict, default_as_of) -> "Engine":
        obj = cls.__new__(cls)
        obj.raw = raw
        obj.default_as_of = _as_of_ts(default_as_of)
        obj._cache = {}
        return obj

    def resolve_as_of(self, as_of=None) -> pd.Timestamp:
        if as_of is None or as_of == "":
            return self.default_as_of
        return _as_of_ts(as_of)

    def snapshot(self, as_of=None) -> dict:
        ts = self.resolve_as_of(as_of)
        key = ts.strftime("%Y-%m-%d")
        if key in self._cache:
            return self._cache[key]
        frames = apply_as_of(self.raw, ts)
        win = month_windows(ts)
        lines = line_profit(frames["sales"], frames["actual_costs"], frames["monthly_cost"])
        customers = customer_scorecards(frames, lines, win)
        products = product_scorecards(frames, lines, win)
        chain = quality_chain(frames)
        home = home_rankings(customers)
        snap = {
            "as_of": key,
            "windows": win,
            "frames": frames,
            "lines": lines,
            "customers": customers,
            "products": products,
            "chain": chain,
            "home": home,
        }
        self._cache[key] = snap
        return snap

    def health(self) -> dict:
        available = [
            pd.to_datetime(df["Available_At"], errors="coerce").dropna()
            for df in self.raw.values()
            if "Available_At" in df.columns
        ]
        available = [series for series in available if not series.empty]
        all_available = pd.concat(available) if available else pd.Series(dtype="datetime64[ns]")
        return {
            "ok": True,
            "default_as_of": self.default_as_of.strftime("%Y-%m-%d"),
            "min_as_of": None if all_available.empty else all_available.min().strftime("%Y-%m-%d"),
            "max_as_of": None if all_available.empty else all_available.max().strftime("%Y-%m-%d"),
            "rows": {name: int(len(df)) for name, df in self.raw.items()},
        }
