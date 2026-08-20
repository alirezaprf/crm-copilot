const n = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const n1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function num(v: number | null | undefined, digits = 0): string {
  if (v == null || Number.isNaN(v)) return "—";
  return (digits ? n1 : n).format(v);
}

export function pctFrac(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(0)}%`;
}

export function pctPts(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${v.toFixed(1)}`;
}

export function dateShort(v: string | null | undefined): string {
  if (!v) return "—";
  return v.slice(0, 10);
}

export function monthKey(v: string | null | undefined): string {
  if (!v) return "—";
  return v.slice(0, 7);
}

/* ── Jalali dates ─────────────────────────────────────────────────── */
/* Display only. Everything stored, sorted, compared or sent to the API stays
   Gregorian ISO — the workbook and `as_of` are Gregorian. Latin digits keep
   dates lined up with num() and the mono font; swap `-nu-latn` for `-nu-arabext`
   to render Persian digits instead. */

const JAL = "fa-IR-u-ca-persian-nu-latn";
const jDay = new Intl.DateTimeFormat(JAL, {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "UTC",
});
const jMonth = new Intl.DateTimeFormat(JAL, {
  year: "numeric",
  month: "2-digit",
  timeZone: "UTC",
});

/** "2022-06-06" or "2022-06-06T00:00:00" -> "1401/03/16". Non-dates pass through. */
export function jalali(v: string | null | undefined): string {
  if (!v) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return v;
  return jDay.format(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

const jName = new Intl.DateTimeFormat(JAL, {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});

/** "2022-06-06" -> "خرداد 1401" — for month separators, not for data cells. */
export function jalaliMonthName(v: string | null | undefined): string {
  if (!v) return "—";
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v);
  if (!m) return v;
  return jName.format(Date.UTC(+m[1], +m[2] - 1, +(m[3] ?? 15)));
}

/** "2022-06" or a full date -> "1401/03". */
export function jalaliMonth(v: string | null | undefined): string {
  if (!v) return "—";
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v);
  if (!m) return v;
  return jMonth.format(Date.UTC(+m[1], +m[2] - 1, +(m[3] ?? 15)));
}
