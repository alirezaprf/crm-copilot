"""Account prioritization with illustrative risk weights for synthetic examples."""

import pandas as pd

import actions


def test_demo_risk_table():
    """Pin the demo scoring weights."""
    assert actions.RISK_FLOOR == 0.15
    assert actions.P_CHURN == [
        [0.400, 0.250, 0.160, 0.050],
        [0.500, 0.360, 0.270, 0.120],
        [0.600, 0.450, 0.360, 0.280],
        [0.750, 0.650, 0.550, 0.500],
    ]


def test_p_churn_is_monotonic_in_both_axes():
    # more silence -> more risk, at every order count
    for oi in range(4):
        col = [actions.P_CHURN[si][oi] for si in range(4)]
        assert col == sorted(col), f"silence axis not monotonic at orders col {oi}"
    # more orders -> less risk, at every silence band
    for row in actions.P_CHURN:
        assert row == sorted(row, reverse=True), "order axis not monotonic"


def test_p_churn_lookup_picks_the_right_cell():
    assert actions.p_churn(5, 40) == 0.050      # fresh + frequent = safest
    assert actions.p_churn(400, 1) == 0.750     # long silent + one order = worst
    assert actions.p_churn(45, 3) == 0.360


def _raw():
    """Two customers: one silent and low-frequency, one active and frequent."""
    d = lambda s: pd.Timestamp(s)
    sales = pd.DataFrame([
        {"Sales_Line_ID": "S1", "Invoice_No": "I1", "Customer_ID": "C_QUIET",
         "Product_ID": "P1", "Sales_Date": d("2021-08-01"), "Quantity": 10.0, "Total_Amount": 1000.0},
        {"Sales_Line_ID": "S2", "Invoice_No": "I2", "Customer_ID": "C_QUIET",
         "Product_ID": "P1", "Sales_Date": d("2021-07-01"), "Quantity": 10.0, "Total_Amount": 1000.0},
        *[
            {"Sales_Line_ID": f"A{i}", "Invoice_No": f"J{i}", "Customer_ID": "C_ACTIVE",
             "Product_ID": "P1", "Sales_Date": d("2021-11-24") - pd.Timedelta(days=7 * i),
             "Quantity": 50.0, "Total_Amount": 5000.0}
            for i in range(12)
        ],
    ])
    return {
        "sales": sales,
        # I2 has no collection row -> one unreconciled invoice for C_QUIET
        "collections": pd.DataFrame([{"Invoice_No": "I1", "Collected_Amount": 1000.0}]),
        "complaints": pd.DataFrame(columns=["Complaint_ID", "Customer_ID", "Severity",
                                            "Complaint_Status", "Created_At"]),
    }


def test_ranks_by_expected_value_and_applies_the_floor():
    out = actions.build(_raw(), pd.Timestamp("2021-11-30"))
    ids = [a["customer_id"] for a in out["actions"]]

    # the whole point of the floor.
    assert ids == ["C_QUIET"]
    assert "C_ACTIVE" in [s["customer_id"] for s in out["suppressed"]]

    q = out["actions"][0]
    assert q["silence_band"] == "91+"
    assert q["orders_12m"] == 2           # -> the "2-3" column
    assert q["p_churn"] == 0.650
    assert q["ev_at_risk"] == 2000.0 * 0.650
    assert q["rank"] == 1
    assert out["summary"]["risk_floor"] == 0.15


def test_reconciliation_is_a_count_never_money():
    out = actions.build(_raw(), pd.Timestamp("2021-11-30"))
    recon = out["reconciliation"]
    assert [r["customer_id"] for r in recon] == ["C_QUIET"]
    assert recon[0]["unreconciled_invoices"] == 1
    # the open-balance figure is a linkage artifact — no money field may leak out
    assert not any("balance" in k or "amount" in k or "owed" in k for k in recon[0])
    assert out["summary"]["recon_invoices"] == 1
