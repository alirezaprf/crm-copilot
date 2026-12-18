"""Build the example from deterministic rules. No input files or network access."""
from datetime import date, timedelta
from pathlib import Path
from random import Random

from openpyxl import Workbook

from engine import DATASET, SHEETS

COLUMNS = {
    "customers": "Customer_ID Location_ID Customer_Segment Relationship_Start_Date Credit_Limit Payment_Terms_Days Customer_Status Source_System Sales_Rep_ID",
    "products": "Product_ID Product_Name Quality_Class_ID Luster_Class Product_Family Color_Class Denier_Subgroup Source_System",
    "invoices": "Invoice_No Invoice_Date Customer_ID Month_Code Year_Code Available_At Source_System",
    "sales": "Invoice_Row Sales_Date Payment_Type Customer_ID Product_ID Quality_Class_ID Quantity Unit_Price Total_Amount Invoice_No Month_Code Year_Code Luster_Class Product_Family Color_Class Denier_Subgroup Sales_Line_ID Lot_ID Hembaft_ID Hembaft_Lot_Key Available_At Source_System",
    "actual_costs": "Cost_Record_ID Sales_Line_ID Invoice_No Product_ID Cost_Per_Unit Returned_Qty Returned_Amount Cost_Close_Date Available_At Source_System",
    "collections": "Collection_ID Customer_ID Invoice_No Invoice_Date Due_Date Event_Date Available_At Collected_Amount Delay_Days Bounced_Check Source_System",
    "complaints": "Complaint_ID Customer_ID Product_ID Product_Family Complaint_Title Complaint_Text Hembaft_Reference Severity Created_At Available_At Complaint_Status Resolved_At Resolution_Available_At Resolution_Text Source_System",
    "complaint_bridge": "Complaint_ID Sales_Line_ID Invoice_No Customer_ID Product_ID Hembaft_ID Lot_ID Hembaft_Lot_Key Purchase_Date Quantity Return_Qty Complaint_Result Available_At",
    "crm": "Interaction_ID Record_Version Customer_ID Product_ID Event_Time Available_At Updated_At Interaction_Type Summary_Text Next_Action Record_Status Source_System Sales_Rep_ID",
    "dev_requests": "Request_ID Customer_ID Product_ID Created_At Available_At Request_Type Requirement_Text Decision_At Status Outcome_Text Owner_Unit Source_System",
    "lab_quality": "Quality_Record_ID Sales_Line_ID Lot_ID Hembaft_ID Hembaft_Lot_Key Product_ID Production_Date Measured_At Available_At Tensile_Strength_cN_dtex Elongation_Pct Evenness_CV_Pct Oil_Pickup_Pct Sample_Count Lab_Result Source_System",
    "hembaft_lot": "Hembaft_Lot_Key Hembaft_ID Lot_ID Product_ID First_Observed_Date Available_At Source_System",
    "offers": "Offer_ID Customer_ID Offer_Date Available_At Product_ID Product_Family Base_Price_per_unit Offered_Price_per_unit Offer_Discount_Pct Offer_Type Validity_Days Offer_Reason Result Decision_At Decision_Available_At Source_System",
    "share_of_wallet": "Customer_ID Month_Key Available_At Estimated_Total_Purchase Company_Purchase Main_Competitor Estimate_Source Source_System",
    "market_signals": "Week_ID Report_Date Available_At Product_Market Customer_ID Competitor Customer_Signal Price_Index Demand_Change Market_Trend Analysis Source_System",
    "monthly_cost": "Estimate_ID Product_ID Month_Key Available_At Cost_Per_Unit_Est Estimate_Version Source_System",
}
DAY = timedelta(days=1)
SOURCE = "synthetic"
FAMILIES = ("نخ تابیده", "نخ کشی", "نخ ظریف")
ISSUES = (
    ("اختلاف رنگ", "رنگ نمونه با رنگ سفارش یکسان نیست."),
    ("پارگی نخ", "رشته در سرعت بالای دستگاه پاره می‌شود."),
    ("تاخیر تحویل", "بسته‌ها پس از موعد رسیدند."),
)


def generate(path):
    rng = Random(23)
    book = Workbook(write_only=True)
    tabs = {key: book.create_sheet(title) for key, title in SHEETS.items()}
    for key, sheet in tabs.items():
        sheet.append(COLUMNS[key].split())

    def row(key, *values):
        assert len(values) == len(COLUMNS[key].split()), key
        tabs[key].append(values)

    for i in range(1, 49):
        segment = ("بافندگی", "تکمیل", "پوشاک", "پخش")[i % 4]
        row("customers", f"C_DEMO{i:02}", f"Z-D{i%8}", segment, date(2020, 1, 1),
            100000000 * (i % 6 + 1), 7, "فعال", SOURCE, f"REP-D{i%6}")
    products = {}
    for j in range(12):
        pid = f"P_DEMO{j+1:02}"
        attrs = ("مات" if j % 2 else "براق", FAMILIES[j % 3], "سفید", str(50 + j * 10))
        products[j] = pid, attrs
        row("products", pid, f"{attrs[1]} {attrs[3]}", "A", *attrs, SOURCE)

    for month in range(37):
        first = date(2020 + (month + 11) // 12, (month + 11) % 12 + 1, 1)
        key = first.strftime("%Y-%m")
        # A forecast is visible before its effective date. It must stay out of the agent's past.
        row("market_signals", f"OUTLOOK-D{month}", first + 20 * DAY, first, FAMILIES[month % 3],
            None, "ALT-D1", "پیش‌بینی", 95 + month, 2, "صعودی", "رشد تقاضای ماهانه", SOURCE)
        seen = set()
        for j, (pid, _) in products.items():
            row("monthly_cost", f"E-D{month}-{j}", pid, key, first, 74000 + j * 2000 + month * 200, 1, SOURCE)

        for i in range(1, 49):
            cid, rep = f"C_DEMO{i:02}", f"REP-D{i%6}"
            if i == 1 and month > 31 or i in (9, 15, 23, 30) and month > 29:
                continue
            if i % 5 == 0 and month % 3 or i % 7 == 0 and month % 2:
                continue
            j = (i + month // 6) % 12
            pid, attrs = products[j]
            family = attrs[1]
            d = first + DAY * (1 + (i * 3 + month) % 14)
            tag = f"D{month:02}{i:02}"
            inv, line = f"T_{tag}", f"SL-{tag}"
            lot, batch = f"LOT-D{month:02}{j:02}", f"H-D{month:02}{j:02}"
            link = batch + "/" + lot
            price = 100000 + 2000 * j + month * 230 + rng.randrange(-8, 9) * 1000
            qty = rng.randint(8, 25) * (1 + i % 6) * 10
            if month >= 34 and i % 4 == 2:
                qty //= 4
            amount = qty * price
            row("invoices", inv, d, cid, d.month, d.year, d, SOURCE)
            row("sales", 1, d, "اعتباری", cid, pid, "A", qty, price, amount, inv,
                d.month, d.year, *attrs, line, lot, batch, link, d, SOURCE)
            if j not in seen:
                row("hembaft_lot", link, batch, lot, pid, first, first, SOURCE)
                seen.add(j)
            failed = (j + month) % 11 == 0
            row("lab_quality", f"Q-{tag}", line, lot, batch, link, pid, first, d, d,
                2.2 if failed else 4.1, 22, 1.8, 0.9, 5, "رد" if failed else "قبول", SOURCE)
            returned = 0
            if failed or (month + i) % 9 == 0:
                complaint = f"CMP-{tag}"
                opened = d + DAY
                resolved = opened + 4 * DAY if (month + i) % 3 else None
                returned = qty // 5 if failed and resolved else 0
                title, body = ISSUES[1 if failed else i % 3]
                row("complaints", complaint, cid, pid, family, title, body, batch,
                    "زیاد" if failed or i % 2 else "متوسط", opened, opened,
                    "حل شده" if resolved else "درحال بررسی", resolved, resolved,
                    "نمونه جایگزین ارسال شد." if resolved else None, SOURCE)
                row("complaint_bridge", complaint, line, inv, cid, pid, batch, lot, link,
                    d, qty, returned, "مرجوعی" if returned else "بررسی", resolved or opened)
            if (i + month) % 8:
                closed = d + DAY * 8
                cost = 73000 + j * 2000 + month * 200 + rng.randrange(0, 10000)
                row("actual_costs", f"AC-{tag}", line, inv, pid, cost, returned,
                    returned * price, closed, closed + DAY, SOURCE)
            delay = rng.randint(0, 4) + (18 if i % 8 == 3 else 0)
            paid = d + (7 + delay) * DAY
            if paid <= date(2023, 12, 31):
                row("collections", f"COL-{tag}", cid, inv, d, d + 7 * DAY, paid, paid,
                    amount - returned * price, delay, "بله" if delay > 20 else "خیر", SOURCE)
            if (i + month) % 2 == 0:
                row("crm", f"INT-{tag}", 1, cid, pid, d, d, d, "تماس",
                    "درخواست بررسی موجودی رنگ سفید.", "رزرو نمونه", "فعال", SOURCE, rep)
                if i % 3 == 1:
                    row("crm", f"INT-{tag}", 2, cid, pid, d, d + DAY, d + DAY, "تماس",
                        "موجودی تایید شد.", "ارسال نمونه", "فعال", SOURCE, rep)
            if (i + month) % 10 == 0:
                row("dev_requests", f"PDR-{tag}", cid, pid, d, d + 6 * DAY, "نمونه",
                    "نخ با کشش بیشتر", d + 6 * DAY, "نمونه تأیید", "آماده ارسال", "آزمایشگاه", SOURCE)
            if (i + month) % 3 == 0:
                discount = rng.choice([3, 5, 8])
                decision = d + DAY * 3
                row("offers", f"OFF-{tag}", cid, d, d, pid, family, price,
                    round(price * (100 - discount) / 100), discount, "حجمی", 7,
                    "تمدید سفارش", rng.choice(["قبول", "رد"]), decision, decision + DAY, SOURCE)
            rival = f"ALT-D{i%3}"
            row("share_of_wallet", cid, key, first + 17 * DAY, qty + rng.randint(100, 800),
                qty, rival, "مدل نمایشی", SOURCE)
            if (i + month) % 4 == 0:
                row("market_signals", f"W-{tag}", d, d, family, cid, rival, "تغییر قیمت",
                    100 + month, -3, "نزولی", "کاهش تقاضا برای رنگ سفید", SOURCE)
    book.save(path)


if __name__ == "__main__":
    output = Path(__file__).resolve().parents[1] / DATASET
    generate(output)
    print(f"Generated {len(SHEETS)} synthetic sheets in {output}")
