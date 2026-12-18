"""Exercise the customer timeline using a synthetic account."""

import pandas as pd
import pytest

import agent
import engine
import explore
import metrics

GOLDEN = "C_DEMO01"


@pytest.fixture(scope="module")
def eng():
    return engine.Engine()


@pytest.fixture(scope="module")
def as_of(eng):
    return eng.resolve_as_of(None).strftime("%Y-%m-%d")


@pytest.fixture(scope="module")
def lines(eng, as_of):
    bundle = explore.customer_bundle(eng.raw, GOLDEN, as_of)
    segs = metrics.segment_history(eng.raw).get(GOLDEN, [])
    return agent.timeline_lines(bundle, segs)


def test_timeline_covers_every_lane_and_cites_ids(lines):
    assert {l["lane"] for l in lines} == {agent.CUSTOMER, agent.PLANT, agent.MARKET}
    assert lines == sorted(lines, key=lambda l: l["date"], reverse=True)
    # a line the model cannot cite is not worth sending
    blob = agent.render(lines)
    assert "CMP-" in blob and "LOT-" in blob and "OFF-" in blob and "فاکتور T_" in blob


def test_nothing_after_the_scrubber_survives(lines, as_of):
    """Market outlooks carry a future business date that can outrun as_of."""
    assert max(l["date"] for l in lines) > as_of, "fixture would not prove anything"
    recent, older, _ = agent.split_window(lines, as_of)
    assert max(l["date"] for l in recent) <= as_of
    assert not older or max(l["date"] for l in older) <= as_of


def test_floor_fires_for_the_quiet_golden_customer(lines, as_of):
    """A short recent timeline should include older evidence."""
    window = (pd.Timestamp(as_of) - pd.Timedelta(days=agent.WINDOW_DAYS)).strftime("%Y-%m-%d")
    in_window = sum(1 for l in lines if window < l["date"] <= as_of and l["lane"] == agent.CUSTOMER)
    assert in_window < agent.FLOOR_EVENTS

    recent, older, cut = agent.split_window(lines, as_of)
    own = [l for l in recent if l["lane"] == agent.CUSTOMER]
    assert len(own) >= agent.FLOOR_EVENTS
    assert cut < window, "the boundary should have walked back past the 90-day mark"
    assert len(recent) + len(older) == sum(1 for l in lines if l["date"] <= as_of)


def test_floor_counts_customer_events_not_market_noise():
    """Plant and market lanes fire on their own schedule and must not fill the floor."""
    lines = (
        [{"date": f"2022-05-{d:02d}", "lane": agent.MARKET, "text": "m"} for d in range(1, 29)]
        + [{"date": f"2021-0{m}-01", "lane": agent.CUSTOMER, "text": "c"} for m in range(1, 10)]
    )
    lines.sort(key=lambda l: l["date"], reverse=True)
    recent, _, _ = agent.split_window(lines, "2022-06-07")
    own = [l for l in recent if l["lane"] == agent.CUSTOMER]
    assert len(own) == 9, "every customer event should be pulled in when there are fewer than the floor"


def test_summary_is_cached_per_customer_and_date(monkeypatch, lines, as_of):
    calls = []

    class _Msg:
        content = "خلاصه"

    class _Res:
        choices = [type("C", (), {"message": _Msg()})()]

    class _Client:
        class chat:
            class completions:
                @staticmethod
                def create(**kw):
                    calls.append(kw)
                    return _Res()

    monkeypatch.setattr(agent.llm, "client", lambda **kw: _Client())
    agent._summary_cache.clear()
    _, older, _ = agent.split_window(lines, as_of)

    text, cached = agent.summarize(older, GOLDEN, as_of)
    assert text == "خلاصه" and cached is False and len(calls) == 1
    text, cached = agent.summarize(older, GOLDEN, as_of)
    assert cached is True and len(calls) == 1, "same customer and date must not pay twice"
    # a different scrubber stop is a different timeline, so it must rebuild
    agent.summarize(older[:-1], GOLDEN, "2022-01-01")
    assert len(calls) == 2


def test_summary_cap_is_declared_to_the_model(monkeypatch):
    sent = {}

    class _Client:
        class chat:
            class completions:
                @staticmethod
                def create(**kw):
                    sent.update(kw)
                    return type("R", (), {"choices": [type("C", (), {"message": type("M", (), {"content": "x"})()})()]})()

    monkeypatch.setattr(agent.llm, "client", lambda **kw: _Client())
    agent._summary_cache.clear()
    big = [{"date": "2020-01-01", "lane": agent.CUSTOMER, "text": f"e{i}"} for i in range(agent.SUMMARY_CAP + 40)]
    agent.summarize(big, GOLDEN, "2022-06-07")
    user = sent["messages"][1]["content"]
    assert "40 رویداد قدیمی‌تر حذف شده" in user
    assert user.count("\n") <= agent.SUMMARY_CAP + 2


def test_prompt_states_the_scrubber_date_and_holds_the_recent_lines(monkeypatch, eng, as_of):
    monkeypatch.setattr(agent, "summarize", lambda older, cid, d: ("خلاصهٔ آزمایشی", False))
    bundle = explore.customer_bundle(eng.raw, GOLDEN, as_of)
    m = metrics.customer_metrics(engine.apply_as_of(eng.raw, pd.Timestamp(as_of)), ref_date=as_of)
    segs = metrics.segment_history(eng.raw).get(GOLDEN, [])
    ctx = agent.build_context(bundle, m.get(GOLDEN), segs, as_of)

    assert f"امروز (تاریخ اسکرابر): {as_of}" in ctx["prompt"]
    assert "خلاصهٔ آزمایشی" in ctx["prompt"]
    # the recommendation contract is the feature, not a style preference:
    # one action, its mechanism, and the timeline rows it rests on
    for clause in ("### پیشنهاد", "#### اقدام", "#### چرا", "#### شاهد", "شاهد کافی در تایم‌لاین نیست"):
        assert clause in ctx["prompt"], clause
    r = ctx["report"]
    assert r["floor_applied"] is True
    assert r["events_recent"] > r["events_in_window"]
    knowable = sum(1 for l in agent.timeline_lines(bundle, segs) if l["date"] <= as_of)
    assert r["events_recent"] + r["events_summarized"] == knowable
    assert knowable < r["events_total"], "post-as_of business dates must be dropped"


def test_peer_stats_benchmarks_against_the_same_segment(eng, as_of):
    snap = eng.snapshot(as_of)
    out = agent._peer_stats({"customer_id": GOLDEN}, snap)
    assert out["cohort_size"] > 1
    assert out["as_of"] == as_of
    names = {m["column"] for m in out["metrics"]}
    assert {"revenue_trail12", "margin_pct_trail12", "kg_drop_pct"} <= names
    for m in out["metrics"]:
        assert 0 <= m["percentile"] <= 100
    # lower is better for delay, so beating the median means sitting below it
    delay = next(m for m in out["metrics"] if m["column"] == "delay_days_mean_trail12")
    assert delay["better_than_median"] is (delay["value"] < delay["cohort_median"])


def test_peer_stats_unknown_customer(eng, as_of):
    assert "error" in agent._peer_stats({"customer_id": "NOPE"}, eng.snapshot(as_of))


def test_find_customers_filters_and_sorts(eng, as_of):
    snap = eng.snapshot(as_of)
    seg = snap["customers"].loc[
        snap["customers"]["customer_id"].astype(str) == GOLDEN, "segment"
    ].iloc[0]

    out = agent._find_customers({"segment": seg, "sort_by": "revenue", "limit": 5}, snap)
    assert out["matched"] > 0 and len(out["rows"]) == 5
    assert all(r["segment"] == seg for r in out["rows"])
    rev = [r["revenue_trail12"] for r in out["rows"]]
    assert rev == sorted(rev, reverse=True)
    assert out["as_of"] == as_of

    assert agent._find_customers({"limit": 99}, snap)["rows"].__len__() == agent.PEER_ROWS


def test_find_customers_by_shared_lot(eng, as_of):
    snap = eng.snapshot(as_of)
    lot = snap["lines"]["Lot_ID"].dropna().astype(str).iloc[0]
    out = agent._find_customers({"lot_id": lot}, snap)
    expected = set(snap["lines"].loc[snap["lines"]["Lot_ID"].astype(str) == lot, "Customer_ID"].astype(str))
    assert out["matched"] == len(expected)


def test_peer_tools_respect_the_scrubber(eng):
    """Rolling the scrubber back must shrink what the tools can see.

    The customer master is never as-of filtered — a customer that exists, exists
    — so the row count does not move. The numbers on those rows do, and a lot
    that has not shipped yet matches nobody.
    """
    late = eng.resolve_as_of(None).strftime("%Y-%m-%d")
    early = "2021-01-31"
    early_snap, late_snap = eng.snapshot(early), eng.snapshot(late)

    def top_revenue(snap):
        out = agent._find_customers({"sort_by": "revenue", "limit": 1}, snap)
        return out["rows"][0]["revenue_trail12"]

    assert top_revenue(early_snap) < top_revenue(late_snap)

    lot = late_snap["lines"].loc[
        late_snap["lines"]["Sales_Date"].astype(str) > "2022-01", "Lot_ID"
    ].dropna().astype(str).iloc[0]
    assert agent._find_customers({"lot_id": lot}, late_snap)["matched"] > 0
    assert agent._find_customers({"lot_id": lot}, early_snap)["matched"] == 0


def test_agent_tools_include_the_phase3_four():
    names = {t["function"]["name"] for t in agent.TOOLS}
    assert {"customer_360", "rank_accounts", "profitability", "quality_trace"} <= names
    assert {"peer_stats", "find_customers"} <= names


def test_priming_call_builds_context_without_asking_the_model(monkeypatch, eng):
    monkeypatch.setattr(agent, "summarize", lambda older, cid, d: ("خلاصه", True))
    monkeypatch.setattr(
        agent.copilot, "chat", lambda *a, **k: pytest.fail("priming must not call the model")
    )
    m = metrics.customer_metrics(eng.raw)
    out = agent.chat([], eng, GOLDEN, m, metrics.segment_history(eng.raw))
    assert out["content"] == ""
    assert out["context"]["events_total"] > 0
