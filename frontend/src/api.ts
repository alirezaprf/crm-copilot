const BASE = "/api";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    throw new Error(`${res.status}`);
  }
  return res.json() as Promise<T>;
}

export type HomeRow = {
  customer_id: string;
  segment: string;
  at_risk_score?: number;
  kg_drop_pct?: number | null;
  rev_drop_pct?: number | null;
  sow_drop_pp?: number | null;
  open_critical_or_high?: boolean;
  complaint_count_last3?: number;
  kg_last3?: number;
  kg_prior3?: number;
  revenue_trail12?: number;
  margin_pct_trail12?: number | null;
  profit_trail12?: number | null;
  cost_missing?: boolean;
  sow_pct?: number | null;
  estimated_total_purchase?: number | null;
  main_competitor?: string | null;
};

export type HomePayload = {
  as_of: string;
  at_risk: HomeRow[];
  unprofitable_whales: HomeRow[];
  low_sow: HomeRow[];
};

export type Scorecard = {
  customer_id: string;
  segment: string;
  status: string;
  sales_rep_id: string | null;
  credit_limit: number | null;
  payment_terms_days: number | null;
  kg_last3: number;
  kg_prior3: number;
  kg_trail12: number;
  kg_drop_pct: number | null;
  revenue_last3: number;
  revenue_trail12: number;
  rev_drop_pct: number | null;
  profit_trail12: number | null;
  margin_pct_last3: number | null;
  margin_pct_trail12: number | null;
  sow_pct: number | null;
  sow_drop_pp: number | null;
  main_competitor: string | null;
  estimated_total_purchase: number | null;
  last_invoice_date: string | null;
  complaint_count_last3: number;
  open_critical_or_high: boolean;
  delay_days_mean_trail12: number | null;
  bounced_count_trail12: number;
  return_amount_trail12: number;
  cost_missing: boolean;
};

export type TrendRow = {
  month_key: string;
  kg?: number | null;
  revenue?: number | null;
  sow_pct?: number | null;
  main_competitor?: string | null;
};

export type ChainRow = {
  complaint_id: string | null;
  customer_id: string | null;
  product_id: string | null;
  sales_line_id: string | null;
  invoice_no: string | null;
  lot_id: string | null;
  hembaft_lot_key: string | null;
  severity: string | null;
  complaint_status: string | null;
  complaint_title: string | null;
  lab_result: string | null;
  qc_fail: boolean | null;
};

export type CustomerDetail = {
  as_of: string;
  scorecard: Scorecard;
  monthly_trend: TrendRow[];
  quality_chain: ChainRow[];
};

export type Citation = { kind: string; id: string };

export type NbaPayload = {
  as_of: string;
  customer_id: string;
  urgency: "risk" | "warn" | "ok";
  summary: string;
  why: { text: string; citations: Citation[] }[];
  action: string;
  money: {
    discount_ok: boolean;
    extend_terms_ok: boolean;
    margin_pct_trail12: number | null;
    cost_missing: boolean;
    note: string;
  };
};

export type ProductCard = {
  product_id: string;
  product_name: string | null;
  product_family: string | null;
  denier_subgroup: string | null;
  luster_class: string | null;
  color_class: string | null;
  kg: number;
  revenue: number;
  profit: number | null;
  margin_pct: number | null;
  complaint_count: number;
  complaint_rate: number | null;
  buyer_count: number;
  last_sale_date: string | null;
  cost_missing: boolean;
};

export function fetchHome() {
  return get<HomePayload>("/home");
}

export function fetchCustomers() {
  return get<{ as_of: string; customers: Scorecard[] }>("/customers");
}

export function fetchCustomer(id: string) {
  return get<CustomerDetail>(`/customers/${encodeURIComponent(id)}`);
}

export function fetchNba(id: string) {
  return get<NbaPayload>(`/customers/${encodeURIComponent(id)}/nba`);
}

export function fetchCrm(id: string) {
  return get<{ as_of: string; crm: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/crm`);
}

export function fetchOffers(id: string) {
  return get<{ as_of: string; offers: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/offers`);
}

export function fetchRd(id: string) {
  return get<{ as_of: string; rd: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/rd`);
}

export function fetchCollections(id: string) {
  return get<{ as_of: string; collections: Record<string, unknown>[] }>(
    `/customers/${encodeURIComponent(id)}/collections`,
  );
}

export function fetchProducts() {
  return get<{ as_of: string; products: ProductCard[] }>("/products");
}

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type ToolTrace = { tool: string; args: Record<string, unknown>; result_preview: string };

export type ChatResponse = {
  role: "assistant";
  content: string;
  tool_traces: ToolTrace[];
};

export async function postCopilotChat(messages: ChatMessage[]): Promise<ChatResponse> {
  const res = await fetch(`${BASE}/copilot/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => String(res.status));
    throw new Error(text);
  }
  return res.json() as Promise<ChatResponse>;
}

export function fetchProduct(id: string) {
  return get<{
    as_of: string;
    product: ProductCard;
    buyers: { customer_id: string; kg: number; revenue: number }[];
    complaints: { complaint_id: string; customer_id: string; severity: string; complaint_status: string }[];
    lots: { lot_id: string; kg: number; last_sale_date: string | null }[];
  }>(`/products/${encodeURIComponent(id)}`);
}
