from fastapi.testclient import TestClient
import pandas as pd

import main as api
from engine import Engine, customer_nba
from test_phase1 import _tiny_raw


def test_nba_qc_fail_open_from_api():
    api.eng = Engine.from_raw(_tiny_raw(), "2026-07-23")
    client = TestClient(api.app)
    nba = client.get("/customers/C1/nba").json()
    assert nba["customer_id"] == "C1"
    assert nba["urgency"] == "risk"
    assert "LOT-1" in nba["action"]
    assert "Q1" in nba["action"]
    kinds = {c["kind"] for b in nba["why"] for c in b["citations"]}
    assert "complaint_id" in kinds
    assert "lot_id" in kinds
    assert nba["money"]["discount_ok"] is True
    assert nba["money"]["extend_terms_ok"] is True
    prod = client.get("/products/P1").json()
    assert prod["product"]["product_id"] == "P1"
    assert prod["buyers"][0]["customer_id"] == "C1"
    assert prod["lots"][0]["lot_id"] == "LOT-1"
    assert prod["complaints"][0]["complaint_id"] == "Q1"
    home = client.get("/home").json()
    assert "complaint_count_last3" in (home["at_risk"][0] if home["at_risk"] else {"complaint_count_last3": 0})


def test_nba_thin_margin_no_discount():
    card = {
        "customer_id": "C2",
        "kg_drop_pct": 0.05,
        "open_critical_or_high": False,
        "sow_pct": 40.0,
        "sow_drop_pp": 0.0,
        "main_competitor": "X",
        "margin_pct_trail12": 0.01,
        "cost_missing": False,
        "bounced_count_trail12": 0,
        "delay_days_mean_trail12": 5,
        "last_invoice_date": "2026-07-01",
        "kg_last3": 10,
        "complaint_count_last3": 0,
    }
    nba = customer_nba(card, pd.DataFrame(), sow_q10=5.0)
    assert nba["money"]["discount_ok"] is False
    assert "حاشیه" in nba["action"] or "تخفیف" in nba["action"]


def test_nba_default_cites_invoice():
    card = {
        "customer_id": "C3",
        "kg_drop_pct": 0.0,
        "open_critical_or_high": False,
        "sow_pct": 40.0,
        "sow_drop_pp": 0.0,
        "main_competitor": "X",
        "margin_pct_trail12": 0.20,
        "cost_missing": False,
        "bounced_count_trail12": 0,
        "delay_days_mean_trail12": 4,
        "last_invoice_date": "2026-07-11",
        "kg_last3": 80,
        "complaint_count_last3": 0,
    }
    nba = customer_nba(card, pd.DataFrame(), sow_q10=5.0)
    assert "2026-07-11" in nba["action"]
    assert "80" in nba["action"]
    assert nba["urgency"] == "ok"


def test_nba_bounced_blocks_extend():
    card = {
        "customer_id": "C4",
        "kg_drop_pct": None,
        "sow_pct": 12.0,
        "sow_drop_pp": 0.0,
        "main_competitor": "X",
        "margin_pct_trail12": 0.18,
        "cost_missing": False,
        "bounced_count_trail12": 2,
        "delay_days_mean_trail12": 4,
        "last_invoice_date": "2026-06-01",
        "kg_last3": 5,
    }
    nba = customer_nba(card, pd.DataFrame(), sow_q10=5.0)
    assert nba["money"]["extend_terms_ok"] is False
    assert nba["money"]["discount_ok"] is True
    assert any("چک برگشتی" in b["text"] for b in nba["why"])


def test_home_whales_include_kg_drop():
    api.eng = Engine.from_raw(_tiny_raw(), "2026-07-23")
    snap = api.eng.snapshot()
    whales = snap["home"]["unprofitable_whales"]
    if not whales.empty:
        assert "kg_drop_pct" in whales.columns
