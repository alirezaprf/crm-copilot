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
    costs = pd.DataFrame([
        {"Sales_Line_ID": sid, "Cost_Per_Unit": 70.0, "Returned_Amount": 0.0}
        for sid in sales["Sales_Line_ID"]
    ])
    return {
        "sales": sales,
        "actual_costs": costs,
        "monthly_cost": pd.DataFrame(columns=["Product_ID", "Month_Key", "Cost_Per_Unit_Est"]),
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
    assert q["profit_12m"] == 600.0
    assert q["ev_at_risk"] == 600.0 * 0.650
    assert q["revenue_at_risk"] == 2000.0 * 0.650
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


def test_every_action_carries_a_concrete_step_and_a_money_gate():
    """The guide's bar: a usable next step, not 'contact the customer'."""
    out = actions.build(_raw(), pd.Timestamp("2021-11-30"))
    a = out["actions"][0]
    assert a["action_kind"] in {"complaint", "call", "winback"}
    assert a["action"] and "تماس بگیرید" not in a["action"]
    assert a["action_kind"] == "winback"
    # margin is visible and gates the discount rather than ranking the list
    assert a["margin_pct"] == 0.30
    assert a["discount_ok"] is True


def test_thin_margin_blocks_the_discount():
    raw = _raw()
    raw["actual_costs"]["Cost_Per_Unit"] = 98.0  # 2% margin, under THIN_MARGIN
    out = actions.build(raw, pd.Timestamp("2021-11-30"))
    a = out["actions"][0]
    # assert the substance, not the wording — the copy is meant to be rewritten
    assert a["discount_ok"] is False
    assert "2" in a["money_note"]              # the actual margin is stated
    assert "سقف" not in a["money_note"]        # never a ceiling we did not compute


def test_loss_making_accounts_are_released_not_ranked():
    """Volume is not value — a money-losing account is not worth a rep's morning."""
    raw = _raw()
    raw["actual_costs"]["Cost_Per_Unit"] = 130.0  # cost > price -> negative margin
    out = actions.build(raw, pd.Timestamp("2021-11-30"))
    assert out["actions"] == []                       # nothing worth saving
    assert [r["customer_id"] for r in out["let_go"]] == ["C_QUIET"]
    assert out["let_go"][0]["profit_12m"] < 0
    assert out["summary"]["let_go_count"] == 1


def test_unknown_cost_is_counted_not_silently_dropped():
    """No value-at-risk without cost, so it cannot rank — but it must stay visible."""
    raw = _raw()
    raw["actual_costs"] = raw["actual_costs"].iloc[0:0]      # no actual cost
    raw["monthly_cost"] = raw["monthly_cost"].iloc[0:0]      # and no estimate either
    out = actions.build(raw, pd.Timestamp("2021-11-30"))
    assert out["actions"] == []
    assert out["let_go"] == []                                # not negative, just unknown
    assert out["summary"]["cost_unknown_count"] >= 1          # counted, not invisible


def test_card_explains_itself_without_prior_knowledge():
    """A first-time reader must get why this account, where the % came from,
    and why this action — each grounded in a number, not a claim."""
    out = actions.build(_raw(), pd.Timestamp("2021-11-30"))
    ex = out["actions"][0]["explain"]

    # the ranking arithmetic is spelled out, ending in the number on the card
    assert "600" in ex["rank"]["steps"][0]              # profit
    assert "65" in ex["rank"]["steps"][1]               # p(churn) as a percent
    assert "390" in ex["rank"]["steps"][-1]

    assert str(actions.N_CHURN[3][1]) in ex["probability"]["steps"][1]
    assert str(actions.LEFT_CHURN[3][1]) in ex["probability"]["steps"][2]
    assert ex["probability"]["caveat"]

    # the rule that fired is named, with the fact that triggered it
    assert ex["action_rule"]["rule"] and ex["action_rule"]["because"]


def test_money_note_never_promises_a_discount_ceiling():
    out = actions.build(_raw(), pd.Timestamp("2021-11-30"))
    note = out["actions"][0]["money_note"]
    assert "سقف" not in note                            # no invented ceiling
    assert "۱۰۰ تومان" in note
