import os
from pathlib import Path
import threading
from datetime import date

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv(Path(__file__).with_name(".env"))
USE_MODEL = os.getenv("CRM_ENABLE_LLM") == "1" and bool(os.getenv("OPENAI_API_KEY"))

from engine import (
    DATASET,
    Engine,
    build_nba,
    english_records,
    json_records,
    latest_crm,
    lot_radar,
    lot_radar_customers,
    monthly_trend,
    product_drilldown,
)
import actions as actions_module
import agent as agent_module
import copilot as copilot_module
import explore
import insights as insights_module
import metrics as metrics_module

app = FastAPI(title="Demo CRM metrics")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

eng: Engine | None = None


def get_engine() -> Engine:
    global eng
    if eng is None:
        try:
            eng = Engine()
        except FileNotFoundError as exc:
            raise HTTPException(503, f"{DATASET} not found") from exc
    return eng


@app.on_event("startup")
def _warm_cache():
    """Pre-compute the default snapshot so the first user request is instant."""
    try:
        e = get_engine()
        e.snapshot()  # warms _cache[default_as_of]
        explore_customers(as_of=None)  # warms explorer index + marketing metrics
    except Exception:
        return  # missing demo.xlsx at dev time — health endpoint will report it
    # each scrubber stop costs ~2s of metrics; warm them off the request path
    threading.Thread(target=_warm_stops, daemon=True).start()


def _warm_stops():
    for stop in _get_stops():
        try:
            explore_customers(as_of=date.fromisoformat(stop))
        except Exception:
            return


def _as_of(as_of: date | None):
    return None if as_of is None else as_of.isoformat()


@app.get("/health")
def health():
    return get_engine().health()


@app.get("/home")
def home(as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    return {
        "as_of": snap["as_of"],
        "at_risk": json_records(snap["home"]["at_risk"]),
        "unprofitable_whales": json_records(snap["home"]["unprofitable_whales"]),
        "low_sow": json_records(snap["home"]["low_sow"]),
    }


@app.get("/actions")
def actions(as_of: date | None = Query(None), top_n: int = Query(actions_module.TOP_N)):
    """Ranked action overview — EV = gross profit x P(churn), floored at 15%."""
    eng = get_engine()
    ts = eng.resolve_as_of(_as_of(as_of))
    snap = eng.snapshot(_as_of(as_of))
    return actions_module.build(snap["frames"], ts, top_n)


@app.get("/customers")
def customers(as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    return {"as_of": snap["as_of"], "customers": json_records(snap["customers"])}


def _customer_row(snap, customer_id: str):
    df = snap["customers"]
    row = df[df["customer_id"].astype(str) == str(customer_id)]
    if row.empty:
        raise HTTPException(404, f"customer {customer_id} not found")
    return json_records(row)[0]


@app.get("/customers/{customer_id}")
def customer_detail(customer_id: str, as_of: date | None = Query(None)):
    e = get_engine()
    snap = e.snapshot(_as_of(as_of))
    card = _customer_row(snap, customer_id)
    chain = snap["chain"]
    if not chain.empty:
        chain = chain[chain["customer_id"].astype(str) == str(customer_id)]
    trend = monthly_trend(snap["lines"], snap["frames"]["share_of_wallet"], customer_id)
    return {
        "as_of": snap["as_of"],
        "scorecard": card,
        "monthly_trend": json_records(trend),
        "quality_chain": json_records(chain),
    }


def _panel(df, customer_id: str, col="Customer_ID"):
    if df is None or df.empty or col not in df.columns:
        return []
    return english_records(df[df[col].astype(str) == str(customer_id)])


@app.get("/customers/{customer_id}/nba")
def customer_nba_api(customer_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    _customer_row(snap, customer_id)
    return build_nba(snap, customer_id)


@app.get("/customers/{customer_id}/crm")
def customer_crm(customer_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    _customer_row(snap, customer_id)
    crm = latest_crm(snap["frames"]["crm"])
    return {"as_of": snap["as_of"], "crm": _panel(crm, customer_id)}


@app.get("/customers/{customer_id}/offers")
def customer_offers(customer_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    _customer_row(snap, customer_id)
    return {"as_of": snap["as_of"], "offers": _panel(snap["frames"]["offers"], customer_id)}


@app.get("/customers/{customer_id}/rd")
def customer_rd(customer_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    _customer_row(snap, customer_id)
    return {"as_of": snap["as_of"], "rd": _panel(snap["frames"]["dev_requests"], customer_id)}


@app.get("/customers/{customer_id}/collections")
def customer_collections(customer_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    _customer_row(snap, customer_id)
    return {"as_of": snap["as_of"], "collections": _panel(snap["frames"]["collections"], customer_id)}


@app.get("/products")
def products(as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    return {"as_of": snap["as_of"], "products": json_records(snap["products"])}


@app.get("/products/{product_id}")
def product_detail(product_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    df = snap["products"]
    row = df[df["product_id"].astype(str) == str(product_id)]
    if row.empty:
        raise HTTPException(404, f"product {product_id} not found")
    extra = product_drilldown(snap, product_id)
    return {
        "as_of": snap["as_of"],
        "product": json_records(row)[0],
        **extra,
    }


# --- data explorer -----------------------------------------------------------
# Raw per-customer view of every ERD entity. Separate from the metrics path:
# render what was knowable that day. See backend/explore.py.

_explore_index: dict[str, list[dict]] = {}  # key: as_of ISO date or "" for whole history
_explore_metrics: dict[str, dict] = {}  # key: as_of ISO date or "" for whole history
_explore_segments: dict | None = None


def _get_segments() -> dict:
    global _explore_segments
    if _explore_segments is None:
        _explore_segments = metrics_module.segment_history(get_engine().raw)
    return _explore_segments


def _get_metrics(as_of: str | None = None) -> dict:
    key = as_of or ""
    if key not in _explore_metrics:
        raw = get_engine().raw
        if as_of:
            from engine import apply_as_of
            import pandas as pd

            frames = apply_as_of(raw, pd.Timestamp(as_of))
            _explore_metrics[key] = metrics_module.customer_metrics(frames, ref_date=as_of)
        else:
            _explore_metrics[key] = metrics_module.customer_metrics(raw)
    return _explore_metrics[key]


_index_stops: list[str] | None = None


def _get_stops() -> list[str]:
    global _index_stops
    if _index_stops is None:
        _index_stops = explore.index_stops(get_engine().raw)
    return _index_stops


@app.get("/explore/customers")
def explore_customers(as_of: date | None = Query(None)):
    """Customer list, optionally as it was known on as_of (scrubber positions)."""
    iso = _as_of(as_of)
    key = iso or ""
    if key not in _explore_index:
        raw = get_engine().raw
        if iso:
            from engine import apply_as_of
            import pandas as pd

            frames = apply_as_of(raw, pd.Timestamp(iso))
        else:
            frames = raw
        m = _get_metrics(iso)
        rows = explore.customer_index(frames)
        for r in rows:
            mm = m.get(r["customer_id"])
            r["rfm_segment"] = mm["rfm"]["segment"] if mm else None
        _explore_index[key] = rows
    return {"customers": _explore_index[key], "as_of": iso, "stops": _get_stops()}


@app.get("/explore/backtest")
def explore_backtest_overview():
    return insights_module.backtest_overview(get_engine().raw, _get_segments())


@app.get("/explore/backtest/{month}")
def explore_backtest(month: str):
    if not (len(month) == 7 and month[4] == "-"):
        raise HTTPException(400, "month must be YYYY-MM")
    return insights_module.backtest(get_engine().raw, _get_segments(), month)


_explore_voc: dict | None = None


@app.get("/explore/voc")
def explore_voc():
    global _explore_voc
    if _explore_voc is None:
        _explore_voc = insights_module.voc_themes(get_engine().raw)
    return _explore_voc


@app.get("/explore/reps")
def explore_reps():
    return {"reps": insights_module.rep_list(get_engine().raw, _get_metrics())}


@app.get("/explore/reps/{rep_id}")
def explore_rep(rep_id: str):
    b = insights_module.rep_briefing(get_engine().raw, _get_metrics(), _get_segments(), rep_id)
    if not b:
        raise HTTPException(404, f"rep {rep_id} not found")
    return b


@app.get("/explore/customers/{customer_id}/offer-reco")
def explore_offer_reco(customer_id: str):
    raw = get_engine().raw
    if not (raw["customers"]["Customer_ID"].astype(str) == str(customer_id)).any():
        raise HTTPException(404, f"customer {customer_id} not found")
    m = _get_metrics().get(str(customer_id))
    margin = m["value"]["margin_pct"] if m else None
    return insights_module.offer_reco(raw, customer_id, margin)


@app.get("/explore/customers/{customer_id}")
def explore_customer(customer_id: str, as_of: date | None = Query(None)):
    iso = None if as_of is None else as_of.isoformat()
    bundle = explore.customer_bundle(get_engine().raw, customer_id, iso)
    if not bundle:
        raise HTTPException(404, f"customer {customer_id} not found")
    bundle["metrics"] = _get_metrics(iso).get(str(customer_id))
    bundle["segments"] = _get_segments().get(str(customer_id), [])
    return bundle


class ChatRequest(BaseModel):
    messages: list[dict]
    as_of: str | None = None


def _offline_reply(e, req, customer_id=None):
    """Offer a real scorecard lookup without pretending a model answered."""
    import re
    snap = e.snapshot(req.as_of)
    query = str(req.messages[-1].get("content", "")) if req.messages else ""
    match = re.search(r"\bC_DEMO\d{2}\b", query.upper())
    cid = customer_id or (match.group() if match else None)
    if cid:
        card = _customer_row(snap, cid)
        body = (f"**{cid}** · {snap['as_of']}\n\n"
                f"آخرین فاکتور: {str(card.get('last_invoice_date') or '—')[:10]}\n\n"
                f"فروش سه ماه اخیر: {card.get('revenue_last3') or 0:,.0f}\n\n"
                f"شکایت‌های مهم باز: {'بله' if card.get('open_critical_or_high') else 'خیر'}")
    else:
        body = "برای دیدن خلاصهٔ حساب، شناسهٔ مشتری مانند C_DEMO01 را بنویسید."
    return {"role": "assistant", "tool_traces": [], "reasoning": "", "context": None,
            "content": "حالت آفلاین · بدون مدل زبانی\n\n" + body if req.messages else ""}


@app.post("/copilot/chat")
def copilot_chat(req: ChatRequest):
    e = get_engine()
    if not USE_MODEL:
        return _offline_reply(e, req)
    try:
        result = copilot_module.chat(req.messages, e, as_of=req.as_of)
    except Exception as exc:
        raise HTTPException(502, "Copilot request failed") from exc
    return result


class CustomerAgentRequest(BaseModel):
    messages: list[dict]
    as_of: str | None = None


@app.post("/explore/customers/{customer_id}/agent")
def customer_agent(customer_id: str, req: CustomerAgentRequest):
    """Ask about one customer. Their timeline is already in the prompt."""
    e = get_engine()
    if not (e.raw["customers"]["Customer_ID"].astype(str) == str(customer_id)).any():
        raise HTTPException(404, f"customer {customer_id} not found")
    if not USE_MODEL:
        return _offline_reply(e, req, customer_id)
    # as_of resolves inside the agent, but metrics are cached per resolved date
    iso = e.resolve_as_of(req.as_of).strftime("%Y-%m-%d")
    try:
        return agent_module.chat(
            req.messages,
            e,
            customer_id,
            _get_metrics(iso),
            _get_segments(),
            as_of=req.as_of,
        )
    except Exception as exc:
        raise HTTPException(502, "Copilot request failed") from exc


@app.get("/quality-chain")
def quality_chain_api(
    as_of: date | None = Query(None),
    customer_id: str | None = None,
    complaint_id: str | None = None,
    lot_id: str | None = None,
):
    snap = get_engine().snapshot(_as_of(as_of))
    df = snap["chain"]
    if df.empty:
        return {"as_of": snap["as_of"], "rows": []}
    if customer_id:
        df = df[df["customer_id"] == customer_id]
    if complaint_id:
        df = df[df["complaint_id"] == complaint_id]
    if lot_id:
        df = df[df["lot_id"] == lot_id]
    return {"as_of": snap["as_of"], "rows": json_records(df)}


@app.get("/customers/{customer_id}/whatif")
def customer_whatif(
    customer_id: str,
    discount_pct: float = Query(0.0, ge=0, le=100),
    extra_days: int = Query(0, ge=0, le=365),
    as_of: date | None = Query(None),
):
    snap = get_engine().snapshot(_as_of(as_of))
    card = _customer_row(snap, customer_id)
    revenue = card.get("revenue_trail12") or 0
    margin_pct = card.get("margin_pct_trail12")
    profit = card.get("profit_trail12")

    if margin_pct is None and revenue and profit is not None:
        margin_pct = (profit / revenue * 100) if revenue else None

    new_margin_pct = None
    margin_delta = None
    affordable = None

    if margin_pct is not None and revenue:
        discount_loss = revenue * (discount_pct / 100)
        extra_days_cost = revenue * (extra_days / 365) * 0.20
        new_profit = (margin_pct / 100 * revenue) - discount_loss - extra_days_cost
        new_margin_pct = round(new_profit / revenue * 100, 2) if revenue else None
        margin_delta = round((new_margin_pct - margin_pct), 2) if new_margin_pct is not None else None
        affordable = new_margin_pct is not None and new_margin_pct > 0

    return {
        "as_of": snap["as_of"],
        "customer_id": customer_id,
        "current_margin_pct": round(margin_pct, 2) if margin_pct is not None else None,
        "new_margin_pct": new_margin_pct,
        "margin_delta": margin_delta,
        "revenue_trail12": revenue,
        "affordable": affordable,
        "inputs": {"discount_pct": discount_pct, "extra_days": extra_days},
    }


@app.get("/lots/radar")
def lots_radar_api(as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    radar = lot_radar(snap["chain"])
    return {"as_of": snap["as_of"], "lots": json_records(radar)}


@app.get("/lots/{lot_id}")
def lot_detail_api(lot_id: str, as_of: date | None = Query(None)):
    snap = get_engine().snapshot(_as_of(as_of))
    customers = lot_radar_customers(snap["chain"], lot_id)
    return {"as_of": snap["as_of"], "lot_id": lot_id, "rows": json_records(customers)}
