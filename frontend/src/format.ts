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
