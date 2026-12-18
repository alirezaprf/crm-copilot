# Design notes

[Back to CRM Copilot](../README.md)

## Two dates for one fact

A sale has a business date. The accounting team may close its cost a week later. When asking what a rep knew on the sale date, the invoice belongs in the answer and the final cost does not.

[Engine.snapshot](../backend/engine.py) normalizes the date to a day, selects rows where `Available_At` falls on or before that day and caches the result under `YYYY-MM-DD`. Customer and product master rows are treated as static. A complaint or offer can have two publication dates. The engine masks resolution details and offer outcomes that were unavailable on the selected day. A pending resolution leaves the complaint under review.

```mermaid
sequenceDiagram
    participant Rep
    participant API as FastAPI
    participant Engine as Snapshot engine
    participant Rows as In-memory sheets
    Rep->>API: Open C_DEMO01 on 2023-07-07
    API->>Engine: snapshot(2023-07-07)
    Engine->>Rows: Select available rows
    Rows-->>Engine: June invoice, no July invoice
    Engine-->>Rep: Latest invoice June 7
    Rep->>API: Advance to July 8
    API->>Engine: snapshot(2023-07-08)
    Engine->>Rows: Re-evaluate the cutoff
    Rows-->>Engine: Include T_D3101
    Engine-->>Rep: Show sale with estimated cost
```

The July invoice only has an estimate. For an example where a cost is finalized, go back one invoice. The generator records the cost of `T_D3001` on June 15 and releases it on June 16. To reproduce the change, start Python in `backend/` after generating the workbook.

```python
from engine import Engine

engine = Engine()
for day in ["2023-06-06", "2023-06-07", "2023-06-16"]:
    lines = engine.snapshot(day)["lines"]
    invoice = lines.loc[lines["Invoice_No"] == "T_D3001"]
    print(day, invoice[["Quantity", "cost_per_unit", "gross_profit"]].to_dict("records"))
```

For each line, the engine uses the latest available actual cost, falling back to the product's monthly estimate. With neither, the line's profit stays unknown. Returns are deducted once.

```text
gross_profit = total_amount − quantity × unit_cost − returned_amount
```

Scorecards compare three calendar months including the selected month against the preceding three. A date in the middle of a month therefore produces a partial month. Action ranking uses a rolling twelve-month lookback.

## From account value to a work queue

[actions.py](../backend/actions.py) considers accounts that bought within the last six months. Days since the last purchase and distinct invoices over twelve months select one of sixteen **illustrative** weights. The original fitted values were removed. The public table and its examples of 100 hypothetical accounts are teaching aids.

The ranker applies a 15% eligibility threshold. It multiplies positive trailing gross profit by the weight and orders descending, breaking ties by customer ID. It reports unpriced accounts separately when all relevant costs are unavailable. A loss-making account can appear in the separate review list. When only some costs are missing, the sum reflects priced lines only.

For `C_DEMO01` on December 31 the inputs are seven invoices, 176 days of silence and 31,495,320 units of trailing gross profit. Its example weight is 0.55, so its score is **17,322,426**. The weight determines priority. The action rule then considers the oldest serious open complaint before suggesting a pricing discussion. This score is neither an observed loss nor a forecast of savings.

## From a complaint to a batch

```mermaid
flowchart LR
    C[Complaint] --> B[Complaint bridge]
    B --> L[Sales line]
    L --> I[Invoice]
    L --> K[Production batch and lot]
    K --> P[Other customers on the lot]
    L --> Q[Latest visible lab result]
    K -. fallback .-> Q
```

The [quality chain](../backend/engine.py) tries `Sales_Line_ID`, then `Hembaft_Lot_Key`, then `Lot_ID`. Within each key it takes the latest available result. A missing test remains unknown. Cross-account complaints and failed tests are useful leads, but a shared lot alone cannot establish cause.

## Where the model fits

[explore.py](../backend/explore.py) assembles the three event lanes. [agent.py](../backend/agent.py) turns them into dated Persian lines, discards events after the chosen day and forms a 90-day window. If that window has fewer than 30 customer events, it expands back to the thirtieth or earliest available customer event. This keeps frequent factory reports from crowding out the account's own history.

With the provider enabled, opening the customer panel can prime a summary before a question is submitted. The summarizer sees up to 700 older events. Its in-memory cache key includes the account, cutoff and rendered summary input. The [shared chat loop](../backend/copilot.py) allows up to five rounds of tool calls and can request a final response with tools disabled. The account agent adds peer comparisons and customer filtering to the general tools. The prompt asks for an action, rationale and cited evidence. These are instructions to the model, not an automatic check of its claims.

Without a provider, the API serves deterministic account lookups. The [voice-of-customer view](../backend/insights.py) can group by raw complaint title when model-generated themes are unavailable.

## Evaluation and scope

The [historical evaluation](../backend/insights.py) groups customers by their month-end segment. The comparison cohort bought within the preceding six months and was outside the warning group. The outcome is a six-month period without an invoice. The month picker excludes windows that extend past the last sufficiently populated month. A sparse final month could otherwise look like widespread churn.

This is a local hackathon application. The API has no user authentication, and snapshots are cached in process. Keep it on loopback. Restart after regenerating the workbook. The historical controls apply to dated snapshots and customer timelines. Aggregate pages such as rep briefings and complaint themes use the full workbook. The demo can illustrate a decision path, but it cannot validate predictive performance or show whether a recommended call changed a customer's behavior.
