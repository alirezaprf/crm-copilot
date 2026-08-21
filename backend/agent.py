"""Phase 5 customer agent — the profile widget's brain.

One customer, already loaded. The page's timeline is rebuilt here as compact
Persian lines, split at 90 days: everything older is summarized once by the
model, everything newer goes in verbatim. That plus a header of precomputed
metrics is the system prompt, so the first question already has receipts.

"Now" is always the scrubber date. `Engine.resolve_as_of` turns an empty
scrubber into the dataset default rather than "the newest row", and every
frame the agent can reach is filtered to it.
"""

from __future__ import annotations

import hashlib
import json

import pandas as pd

import copilot
import llm
from engine import BOUNCED_YES, json_records

# ---------------------------------------------------------------------------
# Tuning
# ---------------------------------------------------------------------------

WINDOW_DAYS = 90
# evidence answer nothing — so the recent slice never drops below this.
FLOOR_EVENTS = 30
# what the summarizer reads, newest first, and tell it that it was capped.
SUMMARY_CAP = 700
PEER_ROWS = 25


# ---------------------------------------------------------------------------
# Timeline → one line per event
# ---------------------------------------------------------------------------

CUSTOMER = "مشتری"
PLANT = "کارخانه"
MARKET = "بازار"


def _n(v, digits: int = 0) -> str:
    """Numbers a Persian reader scans: 1,234 not 1234.0."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return "؟"
    if pd.isna(f):
        return "؟"
    return f"{f:,.{digits}f}"


def _pct(v, digits: int = 1) -> str:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return "؟"
    return "؟" if pd.isna(f) else f"{f * 100:.{digits}f}٪"


def _txt(v, cap: int = 160) -> str:
    s = "" if v is None else str(v).strip().replace("\n", " ")
    if s in ("", "nan", "None", "NaT"):
        return ""
    return s if len(s) <= cap else s[: cap - 1] + "…"


def _join(parts: list[str]) -> str:
    return " · ".join(p for p in parts if p)


def timeline_lines(bundle: dict, segments: list[dict] | None = None) -> list[dict]:
    """Every dated row in the bundle as `{date, lane, text}`, newest first.

    The same three lanes the page draws. Text carries the IDs, kg, and months
    the citation rule needs — a line the model cannot cite is not worth sending.
    """
    out: list[dict] = []

    def push(date, lane: str, text: str) -> None:
        iso = "" if date is None else str(date)[:10]
        if len(iso) == 10 and iso[4] == "-" and text:
            out.append({"date": iso, "lane": lane, "text": text})

    products = bundle.get("products") or {}

    def family(pid) -> str:
        p = products.get(str(pid))
        return _txt(p.get("Product_Family")) if p else ""

    # ── the customer's own lane ───────────────────────────────────────
    for i in bundle.get("invoices") or []:
        priced = [l for l in i["lines"] if l["gross_profit"] is not None]
        profit = sum(l["gross_profit"] for l in priced)
        priced_rev = sum(float(l["total_amount"] or 0) for l in priced)
        # "~" unless every rial rests on a measured cost, matching the page
        measured = all(l["cost_source"] == "actual" for l in priced) if priced else False
        # family is what a rep reasons about, so send those two and drop the rest
        pids = sorted({str(l["product_id"]) for l in i["lines"] if l["product_id"] is not None})
        fams = sorted({family(p) for p in pids} - {""})
        bits = [
            f"فاکتور {i['invoice_no']}",
            f"{_n(i['total_amount'])} ریال",
            f"{_n(i['quantity'], 1)}kg",
            f"{i['line_count']} خط",
        ]
        if pids:
            bits.append("، ".join(pids[:4]) + (f" +{len(pids) - 4}" if len(pids) > 4 else ""))
        if fams:
            bits.append("، ".join(fams[:3]))
        if priced:
            margin = f" ({_pct(profit / priced_rev)})" if priced_rev > 0 else ""
            bits.append(f"{'' if measured else '~'}سود {_n(profit)}{margin}")
        if i["outstanding"] > 0.5:
            bits.append(f"مانده {_n(i['outstanding'])}")
        if i["bounced"]:
            bits.append("چک برگشتی")
        if i["max_delay_days"]:
            bits.append(f"تأخیر {_n(i['max_delay_days'])} روز")
        if i["complaint_ids"]:
            bits.append("شکایت " + "، ".join(i["complaint_ids"]))
        push(i["invoice_date"], CUSTOMER, _join(bits))

        # Routine collections stay folded into the line above as مانده/تأخیر —
        # bounced cheque is not routine, and it lands weeks after the invoice,
        # so it gets its own date.
        for col in i["collections"]:
            if str(col.get("Bounced_Check")) != BOUNCED_YES:
                continue
            push(
                col.get("Event_Date"),
                CUSTOMER,
                _join([
                    f"چک برگشتی {col.get('Collection_ID')}",
                    f"فاکتور {i['invoice_no']}",
                    f"{_n(col.get('Collected_Amount'))} ریال",
                    f"سررسید {str(col.get('Due_Date'))[:10]}",
                    f"تأخیر {_n(col.get('Delay_Days'))} روز",
                ]),
            )

        # A return only exists inside the actual-cost record, so without this it
        # is a silent subtraction from gross profit and nothing else.
        for l in i["lines"]:
            cr = l["cost_record"]
            if not cr or l["returned_amount"] <= 0:
                continue
            push(
                cr.get("Cost_Close_Date"),
                CUSTOMER,
                _join([
                    f"برگشت کالا {_n(l['returned_amount'])} ریال",
                    f"{_n(cr.get('Returned_Qty'), 1)}kg",
                    f"محصول {l['product_id']}",
                    f"لات {l['lot_id']}" if l["lot_id"] else "",
                    f"فاکتور {i['invoice_no']}",
                ]),
            )

    for c in bundle.get("complaints") or []:
        bits = [
            f"شکایت {c['complaint_id']}",
            _txt(c["severity"]),
            _txt(c["title"], 90),
            f"محصول {c['product_id']}" if c["product_id"] else "",
            _txt(c["product_family"]),
            f"{c['link_count']} خط متصل" if c["link_count"] else "",
            f"{c['qc_fail_count']} QC مردود" if c["qc_fail_count"] else "",
            f"رفع {c['resolved_at']}" if c["resolved_at"] else "هنوز رفع نشده",
        ]
        push(c["created_at"], CUSTOMER, _join(bits))

    for o in bundle.get("offers") or []:
        disc = o.get("Offer_Discount_Pct")
        bits = [
            f"پیشنهاد {o.get('Offer_ID')}",
            _txt(o.get("Offer_Type")),
            f"{_n(disc, 1)}٪ تخفیف" if disc not in (None, "") else "",
            f"محصول {o.get('Product_ID')}" if o.get("Product_ID") else "",
            f"قیمت {_n(o.get('Offered_Price_per_unit'))} (پایه {_n(o.get('Base_Price_per_unit'))})",
            _txt(o.get("Offer_Reason"), 80),
            f"نتیجه {_txt(o.get('Result'))}" if _txt(o.get("Result")) else "بدون تصمیم",
        ]
        push(o.get("Offer_Date"), CUSTOMER, _join(bits))

    for r in bundle.get("crm") or []:
        bits = [
            f"تماس {_txt(r['interaction_type'])}",
            _txt(r["summary_text"], 180),
            f"اقدام بعدی: {_txt(r['next_action'], 90)}" if _txt(r["next_action"]) else "",
            f"فروشنده {r['sales_rep_id']}" if r.get("sales_rep_id") else "",
        ]
        push(r["event_time"], CUSTOMER, _join(bits))

    for d in bundle.get("dev_requests") or []:
        bits = [
            f"درخواست توسعه {d.get('Request_ID')}",
            _txt(d.get("Request_Type")),
            _txt(d.get("Requirement_Text"), 140),
            f"محصول {d.get('Product_ID')}" if d.get("Product_ID") else "",
            f"وضعیت {_txt(d.get('Status'))}",
            _txt(d.get("Outcome_Text"), 90),
        ]
        push(d.get("Created_At"), CUSTOMER, _join(bits))

    # Market signals filed against this customer by name — competitor intel
    # about them, not the wide reports that land in the market lane.
    for r in bundle.get("market_signals") or []:
        push(
            r.get("Report_Date"),
            CUSTOMER,
            _join([
                f"سیگنال بازار دربارهٔ این مشتری: {_txt(r.get('Customer_Signal'))}",
                f"رقیب {_txt(r.get('Competitor'))}",
                _txt(r.get("Product_Market")),
                f"شاخص قیمت {_n(r.get('Price_Index'), 1)}",
                f"تقاضا {_txt(r.get('Demand_Change'))}",
                f"روند {_txt(r.get('Market_Trend'))}",
            ]),
        )

    # Share of wallet is deliberately absent here: the header carries the whole
    # monthly series with both kg figures, which beats a dated delta per month.

    # RFM segment moves happen in quiet months with no events of their own —
    # they are the only trace of a customer going silent.
    prev = None
    for s in segments or []:
        if s.get("segment") and s["segment"] != prev:
            if prev is not None:
                push(f"{s['month']}-15", CUSTOMER, f"سگمنت RFM از {prev} به {s['segment']} تغییر کرد")
            prev = s["segment"]

    # ── plant and market lanes ────────────────────────────────────────
    for e in bundle.get("context") or []:
        kind = e["kind"]
        if kind == "qc_fail":
            text = _join([
                f"QC مردود روی لات {e['lot_id']}",
                f"محصول {e['product_id']}" if e.get("product_id") else "",
                f"استحکام {_n(e.get('tensile'), 2)}",
                f"ازدیاد طول {_n(e.get('elongation'), 1)}",
                f"یکنواختی CV {_n(e.get('evenness'), 1)}",
            ])
            push(e["date"], PLANT, text)
        elif kind == "peer_complaint":
            text = _join([
                f"مشتری دیگر ({e['peer_customer_id']}) روی همان لات {e['lot_id']} شکایت داد",
                f"شکایت {e['complaint_id']}",
                _txt(e.get("severity")),
                _txt(e.get("title"), 90),
            ])
            push(e["date"], PLANT, text)
        elif kind == "complaint_spike":
            push(
                e["date"],
                PLANT,
                f"موج شکایت در کل کارخانه در {e['month']} · {e['count']} شکایت (میانه {_n(e['median'], 1)})",
            )
        elif kind == "market":
            text = _join([
                "گزارش بازار",
                _txt(e.get("product_market")),
                f"رقیب {_txt(e.get('competitor'))}" if _txt(e.get("competitor")) else "",
                f"شاخص قیمت {_n(e.get('price_index'), 2)}",
                f"تقاضا {_txt(e.get('demand_change'))}",
                f"روند {_txt(e.get('market_trend'))}",
            ])
            push(e["date"], MARKET, text)
        elif kind == "cost_jump":
            text = (
                f"جهش هزینه محصول {e['product_id']} در {e['month']} · "
                f"{_n(e.get('prev_cost'))} ← {_n(e.get('cost'))} ({_pct(e.get('change_pct'))})"
            )
            push(e["date"], MARKET, text)

    out.sort(key=lambda x: x["date"], reverse=True)
    return out


def split_window(lines: list[dict], as_of: str) -> tuple[list[dict], list[dict], str]:
    """Split into (recent, older, effective_cut) at as_of − WINDOW_DAYS.

    Anything dated after as_of is dropped — the bundle already filters on
    Available_At, but an event row can carry a business date the company only
    learned later (a cost jump is stamped mid-month), so this is the backstop.

    The floor counts **customer-lane** events only. Plant and market lanes fire
    on their own schedule: for a quiet customer, thirty raw events is thirty
    market reports and not one invoice, which is the opposite of useful. So the
    boundary walks back until thirty of the customer's own events are inside it,
    and every plant/market event in that same span comes along.
    """
    lines = [l for l in lines if l["date"] <= as_of]
    cut = (pd.Timestamp(as_of) - pd.Timedelta(days=WINDOW_DAYS)).strftime("%Y-%m-%d")
    own = [l for l in lines if l["lane"] == CUSTOMER]
    if len(own) > sum(1 for l in own if l["date"] > cut):
        floor_at = own[min(FLOOR_EVENTS, len(own)) - 1]["date"]
        cut = min(cut, floor_at)
    n = sum(1 for l in lines if l["date"] >= cut)
    return lines[:n], lines[n:], cut


def render(lines: list[dict]) -> str:
    return "\n".join(f"{l['date']} [{l['lane']}] {l['text']}" for l in lines)


# ---------------------------------------------------------------------------
# Summary of everything older than the window
# ---------------------------------------------------------------------------

SUMMARY_SYSTEM = """تو تحلیل‌گر CRM شرکت داشبورد فروش هستی.

تایم‌لاین قدیمی یک مشتری به تو داده می‌شود (از تازه به قدیم). آن را به یک خلاصه فشرده فارسی تبدیل کن
که یک فروشنده بتواند در ده ثانیه بخواند.

قوانین:
- فقط از همین خطوط استفاده کن. هیچ عددی از ذهن نساز.
- شناسه‌ها، ماه‌ها، کیلوگرم و درصدها را نگه دار — خلاصه بدون شماره بی‌ارزش است.
- این سرفصل‌ها، هرکدام ۱ تا ۳ خط بولت:
  **رابطه و روند خرید** · **کیفیت و شکایت‌ها** · **پرداخت و وصول** · **پیشنهاد و قیمت** · **کارخانه و بازار** · **الگوهای تکرارشونده**
- سرفصلی که داده ندارد را کامل حذف کن.
- حداکثر ۴۰۰ کلمه."""

_summary_cache: dict[str, str] = {}


def summarize(older: list[dict], customer_id: str, as_of: str) -> tuple[str, bool]:
    """Persian summary of the pre-window timeline. Returns (text, was_cached).

    Keyed on the lines themselves, so moving the scrubber rebuilds it and
    landing on the same date twice does not.
    """
    if not older:
        return "", False
    body = render(older[:SUMMARY_CAP])
    key = hashlib.sha1(f"{customer_id}|{as_of}|{body}".encode()).hexdigest()
    if key in _summary_cache:
        return _summary_cache[key], True

    dropped = len(older) - SUMMARY_CAP
    head = f"مشتری {customer_id} — تایم‌لاین تا {as_of}، {len(older)} رویداد."
    if dropped > 0:
        head += f" فقط {SUMMARY_CAP} رویداد تازه‌تر آورده شده؛ {dropped} رویداد قدیمی‌تر حذف شده."

    res = llm.client().chat.completions.create(
        model=llm.model(),
        messages=[
            {"role": "system", "content": SUMMARY_SYSTEM},
            {"role": "user", "content": f"{head}\n\n{body}"},
        ],
        max_tokens=llm.max_tokens(),
        extra_body=llm.extra_body(),
    )
    text = res.choices[0].message.content or ""
    _summary_cache[key] = text
    return text, False


# ---------------------------------------------------------------------------
# Header — precomputed metrics, no LLM
# ---------------------------------------------------------------------------


def header(bundle: dict, metrics: dict | None, as_of: str) -> str:
    c = bundle["customer"]
    t = bundle["totals"]
    lines = [
        f"شناسه: {c.get('Customer_ID')}",
        f"امروز (تاریخ اسکرابر): {as_of} — هیچ داده‌ای بعد از این تاریخ در دسترس نیست.",
        f"سگمنت مشتری: {c.get('Customer_Segment')} · وضعیت: {c.get('Customer_Status')}"
        f" · فروشنده: {c.get('Sales_Rep_ID')} · محل: {c.get('Location_ID')}",
        f"سقف اعتبار: {_n(c.get('Credit_Limit'))} · مهلت پرداخت: {c.get('Payment_Terms_Days')} روز"
        f" · شروع رابطه: {str(c.get('Relationship_Start_Date'))[:10]}",
        f"خرید: {_n(t['revenue'])} ریال · {_n(t['quantity'], 1)}kg · {t['invoices']} فاکتور"
        f" · بازه {t.get('first_sale')} تا {t.get('last_sale')}",
        f"وصول: مانده {_n(t['outstanding'])} · {t['invoices_unpaid']} فاکتور بدون وصول"
        f" · {t['invoices_partial']} ناقص · {t['bounced_invoices']} چک برگشتی",
        f"سود ناخالص شناخته‌شده: {_n(t['gross_profit_known'])} روی {_n(t['revenue_with_cost'])} درآمدِ دارای هزینه"
        f" ({t['lines_cost_actual']} خط هزینهٔ واقعی، {t['lines_cost_estimate']} برآوردی، {t['lines_cost_missing']} بدون هزینه)",
        f"کیفیت: {t['complaints']} شکایت ({t['complaints_open']} باز) · {t['qc_fail']} QC مردود"
        f" روی {t['lines_with_qc']} خط دارای آزمون",
    ]

    if metrics:
        r = metrics.get("rfm") or {}
        v = metrics.get("value") or {}
        b = metrics.get("benchmark") or {}
        p = metrics.get("payment") or {}
        q = metrics.get("quality") or {}
        mk = metrics.get("market") or {}
        lines += [
            "",
            f"RFM: سگمنت {r.get('segment')} · R={r.get('r_score')} F={r.get('f_score')} M={r.get('m_score')}"
            f" · آخرین خرید {_n(r.get('recency_days'))} روز پیش"
            f" · نسبت سکوت {r.get('churn_ratio')}×{' ⚠ پرچم ریزش' if r.get('churn_flag') else ''}",
            f"حاشیه سود: {_pct(v.get('margin_pct'))}"
            + (f" (میانهٔ هم‌سگمنت‌ها {_pct(b.get('margin_pct_median'))})" if b else ""),
            f"رتبهٔ درآمد: صدک {_n((v.get('revenue_rank_pct') or 0) * 100)} · میانگین فاکتور {_n(v.get('aov'))}"
            + (f" (میانه {_n(b.get('aov_median'))})" if b else ""),
            f"پرداخت: میانگین تأخیر {p.get('avg_delay_days')} روز"
            + (f" (میانه {b.get('avg_delay_median')})" if b else "")
            + f" · به‌موقع {_pct(p.get('on_time_pct'))}",
            f"شکایت به ازای ۱۰۰ فاکتور: {q.get('complaints_per_100_inv')}"
            + (f" (میانه {b.get('complaints_per_100_median')})" if b else "")
            + f" · نرخ مرجوعی {_pct(q.get('return_rate'), 2)}",
            f"سهم سبد (SOW): میانگین {_pct(mk.get('sow_avg_pct'))} · آخرین {_pct(mk.get('sow_last_pct'))}"
            + (f" (میانه {_pct(b.get('sow_avg_median'))})" if b else "")
            + f" · رقیب اصلی: {mk.get('main_competitor')}",
        ]

    monthly = (bundle.get("monthly") or [])[-14:]
    if monthly:
        series = " · ".join(f"{m['month']}: {_n(m['revenue'])}/{_n(m['kg'], 0)}kg" for m in monthly)
        lines += ["", f"درآمد/کیلو ماهانه (۱۴ ماه آخر): {series}"]

    # The sheet has no percentage column: it is Demo CRM kg over the rep's estimate
    # of what the factory buys in total. Both halves matter — a customer whose
    # own demand held while our share went to zero is a different problem from
    # one whose demand collapsed.
    sow = (bundle.get("share_of_wallet") or [])[:8]
    parts = []
    for s in sow:
        if not s.get("Month_Key"):
            continue
        ours = float(s.get("Company_Purchase") or 0)
        total = float(s.get("Estimated_Total_Purchase") or 0)
        pct = f"{ours / total * 100:.1f}٪" if total > 0 else "؟"
        parts.append(f"{s['Month_Key']}: {pct} ({_n(ours)}kg از {_n(total)}kg)")
    if parts:
        comp = next((s.get("Main_Competitor") for s in sow if s.get("Main_Competitor")), None)
        lines += [
            f"سهم سبد ماهانه — شرکت از کل خرید برآوردی کارخانه (تازه‌ترین اول): {' · '.join(parts)}"
            + (f" · رقیب: {comp}" if comp else "")
        ]

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# System prompt
# ---------------------------------------------------------------------------

# The output shape is enforced here, not parsed out of the answer. A rep reads
# this between two phone calls: three bullets, one action, and the timeline rows
# that action rests on. Anything else is the model talking to itself.
RULES = """تو دستیار پروندهٔ همین مشتری در CRM داشبورد فروش هستی. تیم فروش بین دو تماس تو را می‌خواند.

## قالب پاسخ — مارک‌داون، دقیقاً همین ساختار

### پاسخ
- حداکثر ۳ بولت، هر بولت یک خط کوتاه. فقط همان چیزی که پرسیده شده.

### پیشنهاد

#### اقدام
یک کار مشخص و قابل انجام، در یک جمله. (نه «بررسی شود» — چه کسی، چه چیزی، چقدر.)

#### چرا
یک جمله. مکانیزم را بگو، نه توصیف را. «چون X باعث Y شده» نه «چون وضعیت بد است».

#### شاهد
- ۲ تا ۴ بولت. هر بولت یک رویداد واقعی از تایم‌لاین بالا: `YYYY-MM` یا `YYYY-MM-DD` + شناسه + عدد.

## قوانین شاهد — سخت‌گیرانه

- هر بولت «شاهد» باید یک ردیف واقعی از تایم‌لاین یا نتیجهٔ ابزار باشد. تاریخش را از همان‌جا بردار.
- شاهدی که نمی‌توانی تاریخ و شناسه‌اش را بنویسی، شاهد نیست — ننویسش.
- اگر تایم‌لاین هیچ اقدامی را پشتیبانی نمی‌کند، زیر «اقدام» بنویس «ندارم — شاهد کافی در تایم‌لاین نیست»
  و بگو چه داده‌ای لازم است. پیشنهاد بی‌شاهد ننویس.
- پیشنهاد باید از همان شواهد بیرون بیاید، نه از دانش عمومی صنعت.
- تخفیف یا تمدید مهلت را وقتی پیشنهاد بده که حاشیهٔ سود در پروندهٔ بالا جا داشته باشد؛ عدد حاشیه را بگو.

## کوتاه بودن — اجباری

- کل پاسخ زیر ۹۰ کلمه. هر بولت زیر ۲۰ کلمه.
- همیشه با همین سرتیترهای مارک‌داون. پاراگراف طولانی ننویس — بولت بنویس.
- کلمهٔ کلیدی هر بولت را **بولد** کن تا با یک نگاه خوانده شود.
- بدون سلام، بدون مقدمه، بدون تکرار سؤال، بدون «امیدوارم مفید باشد» یا «اگر خواستید بیشتر توضیح دهم».
- بدون سرتیتر اضافه، بدون جدول — مگر کاربر صراحتاً مقایسه یا فهرست بخواهد؛ آن‌وقت حداکثر ۶ ردیف.
- صفت‌های تزئینی («فوق‌العاده»، «بحرانی») را حذف کن مگر مقدارِ خودِ داده باشد. عدد جای صفت را می‌گیرد.

## داده

- همیشه فارسی. هیچ عددی از ذهن نساز — فقط از متن زیر یا نتیجهٔ ابزارها.
- شناسه‌ها را داخل کروشه بگذار تا در صفحه قابل کلیک شوند: [C_xxxxxx]، [CMP-xxxx]، [LOT-xxxxxx-xxxxxx]، [OFF-xxxxxxx].
- «امروز» تاریخ اسکرابر است. دربارهٔ آینده حرف نزن و وانمود نکن داده‌ای بعد از آن داری.
- خلاصهٔ تاریخچه فشرده است؛ برای جزئیات دقیق‌تر از ابزارها بگیر.
- برای مقایسه با بقیه از peer_stats و find_customers استفاده کن، حدس نزن.
- اگر داده نیست، بگو «داده‌ای در دسترس نیست».
- زنجیرهٔ علت را دنبال کن: افت خرید ← شکایت ← لات ← QC ← بازار."""


def build_context(bundle: dict, metrics: dict | None, segments: list[dict], as_of: str) -> dict:
    """System prompt plus a report of how it was assembled."""
    lines = timeline_lines(bundle, segments)
    recent, older, cut = split_window(lines, as_of)
    summary, cached = summarize(older, str(bundle["customer"].get("Customer_ID")), as_of)

    window = (pd.Timestamp(as_of) - pd.Timedelta(days=WINDOW_DAYS)).strftime("%Y-%m-%d")
    in_window = sum(1 for l in recent if l["date"] > window)

    parts = [RULES, "", "## پروندهٔ مشتری", header(bundle, metrics, as_of)]
    if summary:
        parts += [
            "",
            f"## خلاصهٔ تاریخچهٔ پیش از {cut} ({len(older)} رویداد، خلاصه‌شده توسط مدل)",
            summary,
        ]
    parts += [
        "",
        f"## تایم‌لاین کامل از {cut} تا {as_of} ({len(recent)} رویداد، تازه‌ترین اول)",
        "سه خط: [مشتری] خودش · [کارخانه] لات و QC و شکایت دیگران · [بازار] گزارش و هزینه",
        render(recent) or "— رویدادی ثبت نشده —",
    ]

    return {
        "prompt": "\n".join(parts),
        "report": {
            "as_of": as_of,
            "window_start": window,
            "context_start": cut,
            "window_days": WINDOW_DAYS,
            "events_total": len(lines),
            "events_recent": len(recent),
            "events_in_window": in_window,
            "events_summarized": len(older),
            "floor_applied": len(recent) > in_window,
            "summary_cached": cached,
            "has_summary": bool(summary),
        },
    }


# ---------------------------------------------------------------------------
# Tools — the two that look outside this customer
# ---------------------------------------------------------------------------

PEER_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "peer_stats",
            "description": (
                "مقایسهٔ این مشتری با هم‌گروه‌هایش: تعداد هم‌گروه، میانهٔ معیارها، و صدک این مشتری. "
                "Benchmark one customer against a cohort (its own Customer_Segment by default)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "customer_id": {"type": "string", "description": "Customer_ID to benchmark"},
                    "cohort": {
                        "type": "string",
                        "enum": ["segment", "rep", "family", "all"],
                        "description": (
                            "segment = same Customer_Segment (default), rep = same Sales_Rep_ID, "
                            "family = customers buying the same product families, all = whole book"
                        ),
                    },
                },
                "required": ["customer_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "find_customers",
            "description": (
                "یافتن مشتریان دیگر با فیلتر: سگمنت، فروشنده، خانوادهٔ محصول، یا لات مشترک. "
                "Find other customers by segment, rep, product family, or a shared Lot_ID."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "segment": {"type": "string", "description": "Customer_Segment, exact value from the data"},
                    "sales_rep_id": {"type": "string", "description": "Sales_Rep_ID"},
                    "product_family": {"type": "string", "description": "Product_Family they bought"},
                    "lot_id": {"type": "string", "description": "Lot_ID they also received"},
                    "sort_by": {
                        "type": "string",
                        "enum": ["revenue", "drop", "margin", "sow", "complaints"],
                        "description": "revenue (default), drop = biggest kg drop, margin = worst margin first",
                    },
                    "limit": {"type": "integer", "description": f"rows to return, max {PEER_ROWS}"},
                },
                "required": [],
            },
        },
    },
]

TOOLS: list[dict] = copilot.TOOLS + PEER_TOOLS

# scorecard column → (label, higher_is_better) for the benchmark table
BENCH = {
    "revenue_trail12": ("درآمد ۱۲ ماه", True),
    "kg_trail12": ("کیلوگرم ۱۲ ماه", True),
    "margin_pct_trail12": ("حاشیه سود ۱۲ ماه", True),
    "kg_drop_pct": ("افت کیلوگرم", False),
    "sow_pct": ("سهم سبد", True),
    "delay_days_mean_trail12": ("تأخیر پرداخت", False),
    "complaint_count_last3": ("شکایت ۳ ماه", False),
    "return_amount_trail12": ("مبلغ مرجوعی", False),
}

SORTS = {
    "revenue": ("revenue_trail12", False),
    "drop": ("kg_drop_pct", False),
    "margin": ("margin_pct_trail12", True),
    "sow": ("sow_pct", True),
    "complaints": ("complaint_count_last3", False),
}


def _cohort(snap: dict, cid: str, kind: str) -> tuple[pd.DataFrame, str]:
    cust = snap["customers"]
    me = cust[cust["customer_id"].astype(str) == cid]
    if me.empty or kind == "all":
        return cust, "همهٔ مشتریان"
    row = me.iloc[0]
    if kind == "rep":
        rep = row["sales_rep_id"]
        return cust[cust["sales_rep_id"] == rep], f"مشتریان فروشندهٔ {rep}"
    if kind == "family":
        lines = snap["lines"]
        mine = set(lines.loc[lines["Customer_ID"].astype(str) == cid, "Product_Family"].dropna())
        if not mine:
            return cust, "همهٔ مشتریان (خانوادهٔ محصول مشخص نشد)"
        peers = set(
            lines.loc[lines["Product_Family"].isin(mine), "Customer_ID"].astype(str)
        )
        return cust[cust["customer_id"].astype(str).isin(peers)], "خریداران همان خانوادهٔ محصول"
    seg = row["segment"]
    return cust[cust["segment"] == seg], f"هم‌سگمنت‌های «{seg}»"


def _peer_stats(args: dict, snap: dict) -> dict:
    cid = str(args["customer_id"])
    cust = snap["customers"]
    me = cust[cust["customer_id"].astype(str) == cid]
    if me.empty:
        return {"error": f"customer {cid} not found as of {snap['as_of']}"}
    peers, label = _cohort(snap, cid, str(args.get("cohort") or "segment"))
    row = me.iloc[0]

    metrics = []
    for col, (name, higher_better) in BENCH.items():
        s = pd.to_numeric(peers[col], errors="coerce").dropna()
        mine = pd.to_numeric(pd.Series([row[col]]), errors="coerce").iloc[0]
        if s.empty or pd.isna(mine):
            continue
        # percentile among peers, always read as "higher is better for them"
        pct = float((s <= mine).mean())
        metrics.append({
            "metric": name,
            "column": col,
            "value": round(float(mine), 4),
            "cohort_median": round(float(s.median()), 4),
            "cohort_p25": round(float(s.quantile(0.25)), 4),
            "cohort_p75": round(float(s.quantile(0.75)), 4),
            "percentile": round(pct * 100, 1),
            "better_than_median": bool(mine >= s.median()) == higher_better,
        })

    return {
        "as_of": snap["as_of"],
        "customer_id": cid,
        "cohort": label,
        "cohort_size": int(len(peers)),
        "metrics": metrics,
        "note": "صدک بین هم‌گروه‌ها. better_than_median جهت درست هر معیار را لحاظ کرده.",
    }


def _find_customers(args: dict, snap: dict) -> dict:
    cust = snap["customers"]
    df = cust
    used: list[str] = []

    if args.get("segment"):
        df = df[df["segment"].astype(str) == str(args["segment"])]
        used.append(f"segment={args['segment']}")
    if args.get("sales_rep_id"):
        df = df[df["sales_rep_id"].astype(str) == str(args["sales_rep_id"])]
        used.append(f"rep={args['sales_rep_id']}")
    if args.get("product_family") or args.get("lot_id"):
        lines = snap["lines"]
        hit = lines
        if args.get("product_family"):
            hit = hit[hit["Product_Family"].astype(str) == str(args["product_family"])]
            used.append(f"family={args['product_family']}")
        if args.get("lot_id"):
            hit = hit[hit["Lot_ID"].astype(str) == str(args["lot_id"])]
            used.append(f"lot={args['lot_id']}")
        ids = set(hit["Customer_ID"].astype(str))
        df = df[df["customer_id"].astype(str).isin(ids)]

    col, ascending = SORTS.get(str(args.get("sort_by") or "revenue"), SORTS["revenue"])
    df = df.sort_values(col, ascending=ascending, na_position="last")
    limit = min(int(args.get("limit") or 10), PEER_ROWS)

    cols = [
        "customer_id", "segment", "status", "sales_rep_id",
        "revenue_trail12", "kg_trail12", "margin_pct_trail12", "kg_drop_pct",
        "sow_pct", "main_competitor", "complaint_count_last3",
        "delay_days_mean_trail12", "last_invoice_date",
    ]
    return {
        "as_of": snap["as_of"],
        "filters": used or ["(none)"],
        "sorted_by": col,
        "matched": int(len(df)),
        "rows": json_records(df.head(limit)[cols]),
    }


def dispatch(name: str, args: dict, engine, as_of: str | None = None) -> str:
    """Peer tools first, then the four Phase 3 skills."""
    if name in ("peer_stats", "find_customers"):
        snap = engine.snapshot(as_of)
        out = _peer_stats(args, snap) if name == "peer_stats" else _find_customers(args, snap)
        return json.dumps(out, ensure_ascii=False, default=str)
    return copilot.dispatch_tool(name, args, engine, as_of=as_of)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def chat(
    messages: list[dict],
    engine,
    customer_id: str,
    metrics_map: dict,
    seg_history: dict,
    as_of: str | None = None,
) -> dict:
    """Answer about one customer, with their timeline already in the prompt."""
    import explore

    iso = engine.resolve_as_of(as_of).strftime("%Y-%m-%d")
    bundle = explore.customer_bundle(engine.raw, customer_id, iso)
    if not bundle:
        raise ValueError(f"customer {customer_id} not found")

    ctx = build_context(
        bundle,
        metrics_map.get(str(customer_id)),
        seg_history.get(str(customer_id), []),
        iso,
    )
    # Priming call: the widget sends no messages when it opens, so the summary
    # is built and cached while the rep is still reading the page rather than
    # after they hit send. Returns the context report and nothing else.
    if not messages:
        return {"role": "assistant", "content": "", "tool_traces": [], "reasoning": "", "context": ctx["report"]}

    result = copilot.chat(
        messages,
        engine,
        as_of=iso,
        system=ctx["prompt"],
        tools=TOOLS,
        dispatch=dispatch,
    )
    result["context"] = ctx["report"]
    return result
