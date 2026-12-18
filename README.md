# CRM Copilot

[![Check demo](https://github.com/alirezaprf/crm-copilot/actions/workflows/checks.yml/badge.svg)](https://github.com/alirezaprf/crm-copilot/actions/workflows/checks.yml)
[![MIT](https://img.shields.io/badge/license-MIT-187e75)](LICENSE)

**A B2B sales desk that connects a missed order to the production lot behind it.** Pick a date, see which accounts need attention and follow a recommendation back to the invoices, customer conversations and lab results that informed it.

I built the original at the [Pol 3 industrial AI hackathon](https://aiif.ai/pol-hackathon3.html) on **August 19–21, 2026**, using real industrial sample data supplied for the challenge alongside simulated records. The interface is in Persian, with right-to-left layouts and Jalali date labels.

> **Everything you see here is synthetic.** The [generator](backend/generate_demo.py) creates 48 fictional accounts, 12 products and 1,439 invoices across 16 linked sheets. It needs no input data. The screenshots use that same demo. The public history excludes the challenge files, customer records and fitted risk table.

![Synthetic account C_DEMO01. Its scorecard shows a drop in orders and an open complaint, with links to the supporting records.](docs/account.jpg)

## Follow one decision

Take `C_DEMO01`. On July 7, 2023, its latest recorded invoice was June 7. Move forward a day and a new invoice appears. By December 31 the account has gone **176 days without another order**. Its last three calendar months show zero kilograms, down from 160 in the preceding three.

The sales team could offer a discount. There's a more immediate lead. Complaint `CMP-D0801` is still open, and the affected line traces back to lot `LOT-D0802`. The dashboard recommends following up on that complaint first.

The distinction that matters here is visible in the table below. The lab **passed** that lot. A different lot, `LOT-D0902`, failed a test and its complaint has already been resolved. Showing both records keeps a failed test on one order from becoming the explanation for another.

![Synthetic monthly volume, revenue and share of wallet above the six complaint-to-lot traces for the same account.](docs/quality.jpg)

## How it works

```mermaid
flowchart LR
    G[Python demo generator] --> W[16 linked sheets]
    W --> E[pandas snapshot engine]
    E --> A[Profit and action ranking]
    E --> Q[Complaint and lot trace]
    W --> T[Customer, plant and market timeline]
    A --> F[FastAPI]
    Q --> F
    T --> F
    F --> U[React + TypeScript]
    T --> C[Optional customer copilot]
    C -->|Read-only tools| E
    C --> F
```

| Engineering decision | Implementation |
| --- | --- |
| Reconstruct an earlier view | [Snapshot engine](backend/engine.py) filters by when information became available. A late cost close can change today's margin without rewriting yesterday's calculation. |
| Prioritize work by account economics | [Action ranker](backend/actions.py) combines trailing gross profit with a risk weight based on purchase frequency and silence. Missing costs and loss-making accounts get separate treatment. |
| Keep a quiet account in context | [Customer agent](backend/agent.py) starts with 90 days of events and extends the window until it covers 30 customer events or exhausts the history. Factory and market activity don't fill that quota. |
| Evaluate earlier warnings | [Backtest](backend/insights.py) compares flagged accounts with active peers and requires a six-month follow-up window. This evaluates the segment flag, independently of the example risk weights. |

[Read the design notes](docs/design.md) for the calculation, date boundaries, tool loop and limitations.

## Run locally

Use Python 3.12 and Node.js 22. Start in the repository root. No database or API key is required.

```sh
python -m venv .venv
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
# macOS / Linux instead
# source .venv/bin/activate

cd backend
python -m pip install -r requirements.txt
python generate_demo.py
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

In a second terminal, from the repository root, start the UI.

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1
```

Open the [action queue](http://127.0.0.1:5173/overview), [account timeline](http://127.0.0.1:5173/explore/C_DEMO01) or [quality trace and scorecard](http://127.0.0.1:5173/customers/C_DEMO01). The date control at the top changes the reference date. For a direct comparison, try the [July 7 snapshot](http://127.0.0.1:8000/customers/C_DEMO01?as_of=2023-07-07) and the [December 31 snapshot](http://127.0.0.1:8000/customers/C_DEMO01?as_of=2023-12-31) in the API.

### Copilot modes

By default, the [chat page](http://127.0.0.1:5173/copilot) looks up a scorecard locally. Type `C_DEMO01` to try it. This mode does no language generation.

For natural-language questions, set `CRM_ENABLE_LLM=1` and `OPENAI_API_KEY` in your environment or a local `backend/.env` and restart the API. `OPENAI_MODEL` and `OPENAI_BASE_URL` select an OpenAI-compatible provider. Enabling this sends prompts, selected records and tool results to the provider and can incur charges. Use the generated demo data and keep keys out of Git.

Try **چرا خرید این مشتری متوقف شده و اولین اقدام پیشنهادی چیست؟** in the account panel. It asks why purchasing stopped and which action to take first. Check the cited records before acting on a generated explanation.

### Verify

With the workbook generated, run `python -m pytest -q` from `backend/` and `npm run build` from `frontend/`. The [CI workflow](.github/workflows/checks.yml) builds the demo from scratch. [Interactive API docs](http://127.0.0.1:8000/docs) are available while the server is running.

The public edition keeps the dates of the original code commits. The demo generator, offline lookup, tests and documentation were added for publication in December 2026. [MIT license](LICENSE).
