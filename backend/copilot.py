"""Phase 3 Copilot — tool-calling loop over the Demo CRM metrics engine."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import llm

# ---------------------------------------------------------------------------
# Tool schemas
# ---------------------------------------------------------------------------

TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "customer_360",
            "description": (
                "دریافت کارت ۳۶۰ درجه یک مشتری: امتیازبندی، روند خرید ماهانه، "
                "زنجیره کیفیت، و اقدام بعدی (NBA). "
                "Get full 360 scorecard, monthly trend, quality chain, and NBA for a customer."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "customer_id": {
                        "type": "string",
                        "description": "Customer_ID exactly as in the dataset, e.g. C_DEMO01",
                    }
                },
                "required": ["customer_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rank_accounts",
            "description": (
                "رتبه‌بندی مشتریان بر اساس یکی از سه لیست خانه: "
                "at_risk (در معرض ریزش)، whales (نهنگ‌های زیان‌ده)، low_sow (سهم پایین سبد). "
                "Rank customers by one of three Home lists."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "list": {
                        "type": "string",
                        "enum": ["at_risk", "whales", "low_sow"],
                        "description": "Which list to return",
                    },
                    "top_n": {
                        "type": "integer",
                        "description": "How many rows to return (default 10)",
                        "default": 10,
                    },
                },
                "required": ["list"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "profitability",
            "description": (
                "سودآوری یک مشتری: درآمد، حاشیه واقعی، هزینه، و مرجوعی. "
                "Return profitability metrics for a single customer."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "customer_id": {
                        "type": "string",
                        "description": "Customer_ID exactly as in the dataset",
                    }
                },
                "required": ["customer_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "quality_trace",
            "description": (
                "ردیابی زنجیره کیفیت: شکایت → ردیف فروش → لات → نتیجه QC. "
                "Trace the quality chain for a customer, complaint, or lot."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "customer_id": {"type": "string", "description": "Optional Customer_ID filter"},
                    "complaint_id": {"type": "string", "description": "Optional Complaint_ID filter"},
                    "lot_id": {"type": "string", "description": "Optional Lot_ID filter"},
                },
                "required": [],
            },
        },
    },
]

# ---------------------------------------------------------------------------
# System prompt
# ---------------------------------------------------------------------------

SYSTEM_PROMPT = """تو کوپایلت CRM شرکت داشبورد فروش هستی. وظیفه‌ات کمک به تیم فروش و مدیریت است.

قوانین:
- همیشه به فارسی پاسخ بده.
- هرگز KPI یا عدد را از ذهن نساز — فقط از نتایج ابزار (tools) استفاده کن.
- هر عدد یا ادعا را با ID مربوطه ذکر کن: مثلاً [C_DEMO01]، [CMPL-xxx]، [LOT-xxx].
- اگر داده‌ای وجود ندارد، صادقانه بگو «داده‌ای یافت نشد».
- پاسخ‌ها کوتاه و مستقیم باشند — مثل یک گزارش کنترل کیفی، نه مقاله.
"""

# ---------------------------------------------------------------------------
# Tool dispatcher
# ---------------------------------------------------------------------------


def dispatch_tool(name: str, args: dict, engine: Any, as_of: str | None = None) -> str:
    """Call the right engine helper and return a JSON string."""
    from engine import (
        build_nba,
        json_records,
        monthly_trend,
    )

    snap = engine.snapshot(as_of)

    if name == "customer_360":
        cid = args["customer_id"]
        customers = snap["customers"]
        row = customers[customers["customer_id"].astype(str) == str(cid)]
        if row.empty:
            return json.dumps({"error": f"customer {cid} not found"})
        scorecard = json_records(row)[0]
        trend = monthly_trend(snap["lines"], snap["frames"]["share_of_wallet"], cid)
        chain = snap["chain"]
        if not chain.empty:
            chain = chain[chain["customer_id"].astype(str) == str(cid)]
        nba = build_nba(snap, cid)
        return json.dumps(
            {
                "scorecard": scorecard,
                "monthly_trend": json_records(trend)[-6:],  # last 6 months for brevity
                "quality_chain": json_records(chain),
                "nba": nba,
            },
            ensure_ascii=False,
            default=str,
        )

    if name == "rank_accounts":
        lst = args["list"]
        top_n = int(args.get("top_n", 10))
        home = snap["home"]
        key_map = {"at_risk": "at_risk", "whales": "unprofitable_whales", "low_sow": "low_sow"}
        df = home.get(key_map[lst])
        if df is None or df.empty:
            return json.dumps({"rows": []})
        return json.dumps(
            {"list": lst, "rows": json_records(df.head(top_n))},
            ensure_ascii=False,
            default=str,
        )

    if name == "profitability":
        cid = args["customer_id"]
        customers = snap["customers"]
        row = customers[customers["customer_id"].astype(str) == str(cid)]
        if row.empty:
            return json.dumps({"error": f"customer {cid} not found"})
        r = json_records(row)[0]
        fields = [
            "customer_id", "revenue_trail12", "margin_pct_trail12",
            "cost_missing", "returned_amount_trail12",
            "kg_trail12", "kg_last3", "kg_drop_pct",
        ]
        return json.dumps(
            {k: r.get(k) for k in fields if k in r},
            ensure_ascii=False,
            default=str,
        )

    if name == "quality_trace":
        if not args.get("customer_id") and not args.get("complaint_id") and not args.get("lot_id"):
            return json.dumps({"error": "at least one of customer_id, complaint_id, or lot_id is required"})
        df = snap["chain"]
        if df.empty:
            return json.dumps({"rows": []})
        if args.get("customer_id"):
            df = df[df["customer_id"].astype(str) == str(args["customer_id"])]
        if args.get("complaint_id"):
            df = df[df["complaint_id"].astype(str) == str(args["complaint_id"])]
        if args.get("lot_id"):
            df = df[df["lot_id"].astype(str) == str(args["lot_id"])]
        return json.dumps(
            {"rows": json_records(df)},
            ensure_ascii=False,
            default=str,
        )

    return json.dumps({"error": f"unknown tool: {name}"})


# ---------------------------------------------------------------------------
# Chat loop
# ---------------------------------------------------------------------------


def chat(
    messages: list[dict],
    engine: Any,
    max_rounds: int = 5,
    as_of: str | None = None,
    system: str | None = None,
    tools: list[dict] | None = None,
    dispatch: Callable[..., str] | None = None,
) -> dict:
    """Run the tool-calling loop and return the final assistant response.

    The Copilot page uses the defaults. The customer agent (backend/agent.py)
    passes its own system prompt, tool list, and dispatcher so the loop below
    is shared rather than copied.
    """
    client = llm.client()
    model = llm.model()
    extra_body = llm.extra_body()
    max_tokens = llm.max_tokens()
    tools = TOOLS if tools is None else tools
    dispatch = dispatch_tool if dispatch is None else dispatch

    # Build message list with system prompt
    full_messages: list[dict] = [{"role": "system", "content": system or SYSTEM_PROMPT}] + list(messages)

    tool_traces: list[dict] = []
    reasoning: list[str] = []

    for _ in range(max_rounds):
        response = client.chat.completions.create(
            model=model,
            messages=full_messages,
            tools=tools,
            tool_choice="auto",
            max_tokens=max_tokens,
            extra_body=extra_body,
        )
        msg = response.choices[0].message

        # Reasoning text is present only when OPENAI_REASONING_EFFORT is set and
        # the model supports it — collect it across rounds for the trace panel.
        thought = getattr(msg, "reasoning", None)
        if thought:
            reasoning.append(thought)

        # No tool calls → done
        if not msg.tool_calls:
            return {
                "role": "assistant",
                "content": msg.content or "",
                "tool_traces": tool_traces,
                "reasoning": "\n\n".join(reasoning),
            }

        # Append assistant message with tool_calls (minimal dict avoids null fields
        # that some providers reject, e.g. function_call: null alongside tool_calls).
        # reasoning_details is echoed back untouched — reasoning models refuse a
        # tool result whose thinking blocks went missing.
        details = getattr(msg, "reasoning_details", None)
        full_messages.append(
            {
                "role": "assistant",
                "content": msg.content,
                "tool_calls": [tc.model_dump() for tc in msg.tool_calls],
                **({"reasoning_details": details} if details else {}),
            }
        )

        # Dispatch each tool call
        for tc in msg.tool_calls:
            name = tc.function.name
            try:
                args = json.loads(tc.function.arguments)
            except json.JSONDecodeError:
                args = {}

            result = dispatch(name, args, engine, as_of=as_of)
            tool_traces.append({"tool": name, "args": args, "result_preview": result[:300]})

            full_messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "content": result,
                }
            )

    # Exceeded max rounds — force a final answer without further tool calls
    response = client.chat.completions.create(
        model=model,
        messages=full_messages,
        tool_choice="none",
        max_tokens=max_tokens,
        extra_body=extra_body,
    )
    final = response.choices[0].message
    if getattr(final, "reasoning", None):
        reasoning.append(final.reasoning)
    return {
        "role": "assistant",
        "content": final.content or "",
        "tool_traces": tool_traces,
        "reasoning": "\n\n".join(reasoning),
    }
