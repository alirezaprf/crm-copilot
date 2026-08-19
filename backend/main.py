from datetime import date

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

from engine import (
    Engine,
    build_nba,
    english_records,
    json_records,
    latest_crm,
    monthly_trend,
    product_drilldown,
)
import copilot as copilot_module

app = FastAPI(title="Demo CRM metrics")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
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
            raise HTTPException(503, "demo.xlsx not found") from exc
    return eng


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


class ChatRequest(BaseModel):
    messages: list[dict]


@app.post("/copilot/chat")
def copilot_chat(req: ChatRequest):
    e = get_engine()
    try:
        result = copilot_module.chat(req.messages, e)
    except Exception as exc:
        raise HTTPException(500, str(exc)) from exc
    return result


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
