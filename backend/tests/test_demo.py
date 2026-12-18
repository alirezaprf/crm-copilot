"""End-to-end checks for the same synthetic account used in the README."""
import pytest
from fastapi.testclient import TestClient

import engine
import explore
import llm
import main


@pytest.fixture(scope="module")
def demo():
    return engine.Engine()


def test_linked_entities(demo):
    frames = demo.raw
    for fk, parent in [
        ("Customer_ID", "customers"), ("Product_ID", "products"),
        ("Sales_Line_ID", "sales"), ("Invoice_No", "invoices"),
        ("Complaint_ID", "complaints"), ("Lot_ID", "hembaft_lot"),
    ]:
        ids = frames[parent][fk]
        assert ids.is_unique and ids.notna().all()
        for name, frame in frames.items():
            if fk in frame:
                assert frame[fk].dropna().isin(ids).all(), (name, fk)
    assert frames["sales"].groupby("Lot_ID")["Customer_ID"].nunique().max() > 1


def test_overview_and_timeline_use_the_same_account(monkeypatch, demo):
    monkeypatch.setattr(main, "eng", demo)
    client = TestClient(main.app)
    ranked = client.get("/actions?as_of=2023-12-31").json()["actions"]
    account = next(r for r in ranked if r["customer_id"] == "C_DEMO01")
    assert account["action_kind"] == "complaint"
    assert account["worst_complaint"]["complaint_id"] == "CMP-D0801"
    before = client.get("/customers/C_DEMO01?as_of=2023-07-07").json()["scorecard"]
    after = client.get("/customers/C_DEMO01?as_of=2023-12-31").json()["scorecard"]
    assert before["last_invoice_date"] < "2023-07-08"
    assert after["last_invoice_date"].startswith("2023-07-08")
    assert after["kg_last3"] == 0 < after["kg_prior3"]


def test_complaint_is_open_until_the_resolution_arrives(demo):
    rows = demo.raw["complaints"]
    case = rows[rows["Resolved_At"].notna()].iloc[0]
    day = case["Created_At"].strftime("%Y-%m-%d")
    complaints = demo.snapshot(day)["frames"]["complaints"].set_index("Complaint_ID")
    assert complaints.loc[case["Complaint_ID"], "Complaint_Status"] in engine.OPEN_COMPLAINT
    bundle = explore.customer_bundle(demo.raw, case["Customer_ID"], day)
    event = next(c for c in bundle["complaints"] if c["complaint_id"] == case["Complaint_ID"])
    assert event["status"] in engine.OPEN_COMPLAINT and event["resolved_at"] is None
    assert case["Complaint_Status"] not in engine.OPEN_COMPLAINT


def test_offline_lookup_does_not_call_model(monkeypatch, demo):
    monkeypatch.setattr(main, "eng", demo)
    monkeypatch.setattr(main, "USE_MODEL", False)
    monkeypatch.setattr(llm, "client", lambda **kw: pytest.fail("Unexpected LLM request"))
    client = TestClient(main.app)
    for endpoint in ["/explore/customers/C_DEMO01/agent", "/copilot/chat"]:
        reply = client.post(endpoint, json={
            "messages": [{"role": "user", "content": "C_DEMO01"}],
            "as_of": "2023-07-07",
        }).json()
        assert "2023-07-07" in reply["content"] and "C_DEMO01" in reply["content"]
        assert "2023-07-08" not in reply["content"]
        assert reply["tool_traces"] == []
