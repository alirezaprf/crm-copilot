from __future__ import annotations

from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import main as api
from engine import (
    ACTIVE_STATUS,
    DATASET,
    Engine,
    apply_as_of,
    home_rankings,
    latest_crm,
    line_profit,
    month_windows,
    quality_chain,
)

ROOT = Path(__file__).resolve().parents[2]


def _ts(s):
    return pd.Timestamp(s)


def test_line_profit_actual_then_estimate_then_missing():
    sales = pd.DataFrame({
        "Sales_Line_ID": ["L1", "L2", "L3"],
        "Customer_ID": ["C1", "C1", "C1"],
        "Product_ID": ["P1", "P1", "P2"],
        "Quantity": [10.0, 10.0, 5.0],
        "Total_Amount": [100.0, 100.0, 50.0],
        "Sales_Date": pd.to_datetime(["2026-07-01", "2026-07-01", "2026-07-01"]),
        "Available_At": pd.to_datetime(["2026-07-01"] * 3),
    })
    actual = pd.DataFrame({
        "Sales_Line_ID": ["L1"],
        "Cost_Per_Unit": [4.0],
        "Returned_Amount": [10.0],
        "Available_At": pd.to_datetime(["2026-07-02"]),
    })
    monthly = pd.DataFrame({
        "Product_ID": ["P1"],
        "Month_Key": ["2026-07"],
        "Cost_Per_Unit_Est": [3.0],
        "Available_At": pd.to_datetime(["2026-07-01"]),
    })
    out = line_profit(sales, actual, monthly)
    by = out.set_index("Sales_Line_ID")
    assert by.loc["L1", "gross_profit"] == 100 - 10 * 4 - 10
    assert not bool(by.loc["L1", "cost_missing"])
    assert by.loc["L2", "gross_profit"] == 100 - 10 * 3 - 0
    assert bool(by.loc["L3", "cost_missing"])
    assert pd.isna(by.loc["L3", "gross_profit"])


def test_as_of_drops_future_rows():
    raw = {
        "customers": pd.DataFrame({"Customer_ID": ["C1"]}),
        "products": pd.DataFrame({"Product_ID": ["P1"]}),
        "sales": pd.DataFrame({
            "Sales_Line_ID": ["L1", "L2"],
            "Available_At": pd.to_datetime(["2024-01-01", "2026-01-01"]),
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Available_At": pd.to_datetime(["2024-01-01"]),
            "Resolution_Available_At": pd.to_datetime(["2026-01-01"]),
            "Resolution_Text": ["secret"],
            "Resolved_At": pd.to_datetime(["2026-01-01"]),
        }),
        "offers": pd.DataFrame({
            "Offer_ID": ["O1"],
            "Available_At": pd.to_datetime(["2024-01-01"]),
            "Decision_Available_At": pd.to_datetime(["2026-01-01"]),
            "Result": ["قبول"],
            "Decision_At": pd.to_datetime(["2026-01-01"]),
        }),
    }
    out = apply_as_of(raw, _ts("2025-01-01"))
    assert len(out["sales"]) == 1
    assert pd.isna(out["complaints"].iloc[0]["Resolution_Text"])
    assert pd.isna(out["offers"].iloc[0]["Result"])


def test_as_of_keeps_same_day_afternoon_and_drops_blank():
    raw = {
        "customers": pd.DataFrame({"Customer_ID": ["C1"]}),
        "products": pd.DataFrame({"Product_ID": ["P1"]}),
        "sales": pd.DataFrame({
            "Sales_Line_ID": ["L1", "L2", "L3"],
            "Available_At": pd.to_datetime(["2025-01-01 18:00:00", "2025-01-02 00:00:00", None]),
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": [],
            "Available_At": pd.to_datetime([]),
            "Resolution_Available_At": pd.to_datetime([]),
            "Resolution_Text": [],
            "Resolved_At": pd.to_datetime([]),
        }),
        "offers": pd.DataFrame({
            "Offer_ID": [],
            "Available_At": pd.to_datetime([]),
            "Decision_Available_At": pd.to_datetime([]),
            "Result": [],
            "Decision_At": pd.to_datetime([]),
        }),
    }
    out = apply_as_of(raw, _ts("2025-01-01"))
    assert list(out["sales"]["Sales_Line_ID"]) == ["L1"]


def test_month_windows():
    w = month_windows("2026-07-23")
    assert w["last3"] == ["2026-07", "2026-06", "2026-05"]
    assert w["prior3"] == ["2026-04", "2026-03", "2026-02"]
    assert w["trail12"][0] == "2026-07"
    assert w["trail12"][-1] == "2025-08"


def test_home_rankings_rules():
    cust = pd.DataFrame({
        "customer_id": ["A", "B", "C", "D"],
        "segment": ["A"] * 4,
        "status": [ACTIVE_STATUS] * 3 + ["غیرفعال"],
        "kg_prior3": [100.0, 100.0, 0.0, 100.0],
        "kg_last3": [40.0, 90.0, 10.0, 10.0],
        "kg_drop_pct": [0.6, 0.1, None, 0.9],
        "rev_drop_pct": [0.5, 0.0, 0.0, 0.9],
        "sow_drop_pp": [0.0, 0.0, 0.0, 0.0],
        "open_critical_or_high": [False, True, False, True],
        "margin_pct_trail12": [0.01, 0.20, 0.02, 0.01],
        "revenue_trail12": [50.0, 999.0, 10.0, 1000.0],
        "profit_trail12": [0.5, 200.0, 0.2, 10.0],
        "cost_missing": [False] * 4,
        "sow_pct": [2.0, 50.0, 3.0, 1.0],
        "estimated_total_purchase": [500.0, 10.0, 400.0, 999.0],
        "main_competitor": ["X", "Y", "Z", "W"],
    })
    home = home_rankings(cust, n=10)
    assert list(home["at_risk"]["customer_id"])[0] == "A"
    assert "C" not in set(home["at_risk"]["customer_id"])
    assert "D" not in set(home["at_risk"]["customer_id"])
    whales = list(home["unprofitable_whales"]["customer_id"])
    assert whales[0] == "A"
    assert "B" not in whales
    low = list(home["low_sow"]["customer_id"])
    assert "A" in low or "C" in low


def test_qc_latest_per_lot():
    frames = {
        "complaint_bridge": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Sales_Line_ID": ["L1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Invoice_No": ["I1"],
            "Lot_ID": ["LOT-1"],
            "Hembaft_Lot_Key": ["H1"],
            "Return_Qty": [2.0],
            "Complaint_Result": ["ok"],
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Severity": ["بحرانی"],
            "Complaint_Status": ["درحال بررسی"],
            "Complaint_Title": ["fuzz"],
            "Complaint_Text": ["t"],
        }),
        "lab_quality": pd.DataFrame({
            "Quality_Record_ID": ["QC1", "QC2"],
            "Lot_ID": ["LOT-1", "LOT-1"],
            "Available_At": pd.to_datetime(["2020-01-01", "2021-01-01"]),
            "Lab_Result": ["قبول", "رد"],
            "Tensile_Strength_cN_dtex": [1.0, 2.0],
            "Elongation_Pct": [1.0, 2.0],
            "Evenness_CV_Pct": [1.0, 2.0],
            "Oil_Pickup_Pct": [1.0, 2.0],
            "Measured_At": pd.to_datetime(["2020-01-01", "2021-01-01"]),
            "Hembaft_Lot_Key": ["H1", "H1"],
        }),
    }
    chain = quality_chain(frames)
    assert len(chain) == 1
    assert chain.iloc[0]["quality_record_id"] == "QC2"
    assert chain.iloc[0]["lab_result"] == "رد"
    assert bool(chain.iloc[0]["qc_fail"])


def test_qc_prefers_hembaft_key_over_mismatched_lot():
    frames = {
        "complaint_bridge": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Sales_Line_ID": ["L-NO-QC"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Invoice_No": ["I1"],
            "Lot_ID": ["LOT-MISSING"],
            "Hembaft_Lot_Key": ["H-HIT"],
            "Return_Qty": [1.0],
            "Complaint_Result": ["ok"],
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Severity": ["کم"],
            "Complaint_Status": ["بسته‌شده"],
            "Complaint_Title": ["t"],
            "Complaint_Text": ["t"],
        }),
        "lab_quality": pd.DataFrame({
            "Quality_Record_ID": ["QC-H"],
            "Sales_Line_ID": ["OTHER"],
            "Lot_ID": ["LOT-OTHER"],
            "Hembaft_Lot_Key": ["H-HIT"],
            "Available_At": pd.to_datetime(["2021-01-01"]),
            "Lab_Result": ["رد"],
            "Tensile_Strength_cN_dtex": [1.0],
            "Elongation_Pct": [1.0],
            "Evenness_CV_Pct": [1.0],
            "Oil_Pickup_Pct": [1.0],
            "Measured_At": pd.to_datetime(["2021-01-01"]),
        }),
    }
    chain = quality_chain(frames)
    assert chain.iloc[0]["quality_record_id"] == "QC-H"


def test_qc_fail_null_when_no_lab_row():
    frames = {
        "complaint_bridge": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Sales_Line_ID": ["L1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Invoice_No": ["I1"],
            "Lot_ID": ["LOT-NONE"],
            "Hembaft_Lot_Key": ["H-NONE"],
            "Return_Qty": [1.0],
            "Complaint_Result": ["ok"],
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": ["Q1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Severity": ["کم"],
            "Complaint_Status": ["بسته‌شده"],
            "Complaint_Title": ["t"],
            "Complaint_Text": ["t"],
        }),
        "lab_quality": pd.DataFrame({
            "Quality_Record_ID": ["QC1"],
            "Sales_Line_ID": ["OTHER"],
            "Lot_ID": ["LOT-OTHER"],
            "Hembaft_Lot_Key": ["H-OTHER"],
            "Available_At": pd.to_datetime(["2021-01-01"]),
            "Lab_Result": ["قبول"],
            "Tensile_Strength_cN_dtex": [1.0],
            "Elongation_Pct": [1.0],
            "Evenness_CV_Pct": [1.0],
            "Oil_Pickup_Pct": [1.0],
            "Measured_At": pd.to_datetime(["2021-01-01"]),
        }),
    }
    chain = quality_chain(frames)
    assert pd.isna(chain.iloc[0]["qc_fail"])
    assert pd.isna(chain.iloc[0]["lab_result"])


def test_crm_latest_version():
    crm = pd.DataFrame({
        "Interaction_ID": ["I1", "I1"],
        "Record_Version": [1, 2],
        "Summary_Text": ["old", "new"],
        "Customer_ID": ["C1", "C1"],
    })
    out = latest_crm(crm)
    assert len(out) == 1
    assert out.iloc[0]["Summary_Text"] == "new"


def _tiny_raw():
    asof = _ts("2026-07-23")
    return {
        "customers": pd.DataFrame({
            "Customer_ID": ["C1"],
            "Customer_Segment": ["A"],
            "Customer_Status": [ACTIVE_STATUS],
            "Sales_Rep_ID": ["R1"],
            "Credit_Limit": [1],
            "Payment_Terms_Days": [30],
        }),
        "products": pd.DataFrame({
            "Product_ID": ["P1"],
            "Product_Name": ["yarn"],
            "Product_Family": ["F1"],
            "Denier_Subgroup": ["150"],
            "Luster_Class": ["SD"],
            "Color_Class": ["W"],
        }),
        "invoices": pd.DataFrame({"Invoice_No": ["INV1"], "Available_At": [asof]}),
        "sales": pd.DataFrame({
            "Sales_Line_ID": ["L1"],
            "Customer_ID": ["C1"],
            "Product_ID": ["P1"],
            "Quantity": [10.0],
            "Total_Amount": [100.0],
            "Sales_Date": [_ts("2026-07-01")],
            "Invoice_No": ["INV1"],
            "Lot_ID": ["LOT-1"],
            "Hembaft_Lot_Key": ["H1"],
            "Available_At": [asof],
        }),
        "actual_costs": pd.DataFrame({
            "Sales_Line_ID": ["L1"],
            "Cost_Per_Unit": [5.0],
            "Returned_Amount": [0.0],
            "Available_At": [asof],
        }),
        "monthly_cost": pd.DataFrame({
            "Product_ID": ["P1"], "Month_Key": ["2026-07"], "Cost_Per_Unit_Est": [9.0],
            "Available_At": [asof],
        }),
        "collections": pd.DataFrame({
            "Collection_ID": ["X1"], "Customer_ID": ["C1"], "Event_Date": [_ts("2026-07-10")],
            "Delay_Days": [3], "Bounced_Check": ["خیر"], "Available_At": [asof],
        }),
        "complaints": pd.DataFrame({
            "Complaint_ID": ["Q1"], "Customer_ID": ["C1"], "Product_ID": ["P1"],
            "Severity": ["بحرانی"], "Complaint_Status": ["درحال بررسی"],
            "Complaint_Title": ["t"], "Complaint_Text": ["x"],
            "Created_At": [_ts("2026-07-01")], "Available_At": [asof],
            "Resolution_Available_At": [pd.NaT], "Resolved_At": [pd.NaT], "Resolution_Text": [None],
        }),
        "complaint_bridge": pd.DataFrame({
            "Complaint_ID": ["Q1"], "Sales_Line_ID": ["L1"], "Customer_ID": ["C1"],
            "Product_ID": ["P1"], "Invoice_No": ["INV1"], "Lot_ID": ["LOT-1"],
            "Hembaft_Lot_Key": ["H1"], "Return_Qty": [1.0], "Complaint_Result": ["r"],
            "Available_At": [asof],
        }),
        "crm": pd.DataFrame({
            "Interaction_ID": ["I1"], "Record_Version": [1], "Customer_ID": ["C1"],
            "Summary_Text": ["hi"], "Available_At": [asof],
        }),
        "dev_requests": pd.DataFrame({
            "Request_ID": ["D1"], "Customer_ID": ["C1"], "Available_At": [asof],
        }),
        "lab_quality": pd.DataFrame({
            "Quality_Record_ID": ["QC1"], "Lot_ID": ["LOT-1"], "Available_At": [asof],
            "Lab_Result": ["رد"], "Tensile_Strength_cN_dtex": [1], "Elongation_Pct": [1],
            "Evenness_CV_Pct": [1], "Oil_Pickup_Pct": [1], "Measured_At": [asof],
            "Hembaft_Lot_Key": ["H1"],
        }),
        "hembaft_lot": pd.DataFrame({"Hembaft_Lot_Key": ["H1"], "Available_At": [asof]}),
        "offers": pd.DataFrame({
            "Offer_ID": ["O1"], "Customer_ID": ["C1"], "Available_At": [asof],
            "Decision_Available_At": [pd.NaT], "Result": ["قبول"], "Decision_At": [pd.NaT],
        }),
        "share_of_wallet": pd.DataFrame({
            "Customer_ID": ["C1", "C1"],
            "Month_Key": ["2026-04", "2026-07"],
            "Estimated_Total_Purchase": [100.0, 100.0],
            "Company_Purchase": [20.0, 10.0],
            "Main_Competitor": ["X", "X"],
            "Available_At": [asof, asof],
        }),
        "market_signals": pd.DataFrame({"Week_ID": ["W1"], "Available_At": [asof]}),
    }


def test_api_tiny_engine():
    api.eng = Engine.from_raw(_tiny_raw(), "2026-07-23")
    client = TestClient(api.app)
    h = client.get("/health").json()
    assert h["ok"] is True
    assert h["min_as_of"] <= h["max_as_of"]
    home = client.get("/home").json()
    assert "at_risk" in home
    c = client.get("/customers/C1").json()
    assert c["scorecard"]["customer_id"] == "C1"
    assert c["scorecard"]["open_critical_or_high"] is True
    assert client.get("/customers/NOPE").status_code == 404
    crm = client.get("/customers/C1/crm").json()
    assert len(crm["crm"]) == 1
    assert client.get("/quality-chain", params={"lot_id": "LOT-1"}).json()["rows"][0]["qc_fail"] is True


@pytest.mark.skipif(not (ROOT / DATASET).exists(), reason=f"{DATASET} missing")
def test_xlsx_smoke():
    e = Engine(ROOT)
    health = e.health()
    assert health["rows"]["customers"] == 48
    assert health["rows"]["products"] == 12
    assert health["min_as_of"] == "2020-12-01"
    assert health["max_as_of"] == "2023-12-31"
    snap = e.snapshot()
    home = snap["home"]
    assert len(home["at_risk"]) <= 10
    assert len(home["unprofitable_whales"]) <= 10
    assert len(home["low_sow"]) <= 10
    past = e.snapshot("2022-01-01")
    assert past["lines"]["Quantity"].sum() < snap["lines"]["Quantity"].sum()
