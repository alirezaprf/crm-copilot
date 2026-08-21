const BASE = "/api";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    throw new Error(`${res.status}`);
  }
  return res.json() as Promise<T>;
}

function qs(asOf: string | null | undefined) {
  return asOf ? `?as_of=${encodeURIComponent(asOf)}` : "";
}

export type DatasetRange = {
  min_as_of: string | null;
  max_as_of: string | null;
  default_as_of: string;
};

export function fetchDatasetRange() {
  return get<DatasetRange>("/health");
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

export function fetchHome(asOf?: string | null) {
  return get<HomePayload>(`/home${qs(asOf)}`);
}

export function fetchCustomers(asOf?: string | null) {
  return get<{ as_of: string; customers: Scorecard[] }>(`/customers${qs(asOf)}`);
}

export function fetchCustomer(id: string, asOf?: string | null) {
  return get<CustomerDetail>(`/customers/${encodeURIComponent(id)}${qs(asOf)}`);
}

export function fetchNba(id: string, asOf?: string | null) {
  return get<NbaPayload>(`/customers/${encodeURIComponent(id)}/nba${qs(asOf)}`);
}

export function fetchCrm(id: string, asOf?: string | null) {
  return get<{ as_of: string; crm: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/crm${qs(asOf)}`);
}

export function fetchOffers(id: string, asOf?: string | null) {
  return get<{ as_of: string; offers: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/offers${qs(asOf)}`);
}

export function fetchRd(id: string, asOf?: string | null) {
  return get<{ as_of: string; rd: Record<string, unknown>[] }>(`/customers/${encodeURIComponent(id)}/rd${qs(asOf)}`);
}

export function fetchCollections(id: string, asOf?: string | null) {
  return get<{ as_of: string; collections: Record<string, unknown>[] }>(
    `/customers/${encodeURIComponent(id)}/collections${qs(asOf)}`,
  );
}

export function fetchProducts(asOf?: string | null) {
  return get<{ as_of: string; products: ProductCard[] }>(`/products${qs(asOf)}`);
}

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type ToolTrace = { tool: string; args: Record<string, unknown>; result_preview: string };

export type ChatResponse = {
  role: "assistant";
  content: string;
  tool_traces: ToolTrace[];
  /** Model thinking — empty unless OPENAI_REASONING_EFFORT is set. */
  reasoning?: string;
};

/** How the customer agent assembled its prompt — shown in the widget's disclosure. */
export type AgentContext = {
  as_of: string;
  /** as_of - 90 days */
  window_start: string;
  /** where the context actually starts: the window, or further back if the floor fired */
  context_start: string;
  window_days: number;
  events_total: number;
  events_recent: number;
  events_in_window: number;
  events_summarized: number;
  floor_applied: boolean;
  summary_cached: boolean;
  has_summary: boolean;
};

export type AgentResponse = ChatResponse & { context: AgentContext };

/** Ask about one customer. Send no messages to prime the summary cache. */
export async function postCustomerAgentChat(
  customerId: string,
  messages: ChatMessage[],
  asOf?: string | null,
): Promise<AgentResponse> {
  const res = await fetch(`${BASE}/explore/customers/${encodeURIComponent(customerId)}/agent`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, as_of: asOf ?? null }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => String(res.status));
    throw new Error(text);
  }
  return res.json() as Promise<AgentResponse>;
}

export async function postCopilotChat(messages: ChatMessage[], asOf?: string | null): Promise<ChatResponse> {
  const res = await fetch(`${BASE}/copilot/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, as_of: asOf ?? null }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => String(res.status));
    throw new Error(text);
  }
  return res.json() as Promise<ChatResponse>;
}

export type LotRadarRow = {
  lot_id: string;
  product_id: string | null;
  affected_customers: number;
  total_kg: number | null;
  lab_result: string | null;
  tensile_strength_cn_dtex: number | null;
  elongation_pct: number | null;
  evenness_cv_pct: number | null;
  oil_pickup_pct: number | null;
};

export type LotCustomerRow = {
  customer_id: string | null;
  invoice_no: string | null;
  sales_line_id: string | null;
  return_qty: number | null;
  complaint_id: string | null;
  complaint_status: string | null;
  qc_fail: boolean | null;
  lab_result: string | null;
};

export type WhatIfResult = {
  as_of: string;
  customer_id: string;
  current_margin_pct: number | null;
  new_margin_pct: number | null;
  margin_delta: number | null;
  revenue_trail12: number;
  affordable: boolean | null;
  inputs: { discount_pct: number; extra_days: number };
};

export function fetchWhatIf(id: string, discountPct: number, extraDays: number, asOf?: string | null) {
  return get<WhatIfResult>(
    `/customers/${encodeURIComponent(id)}/whatif?discount_pct=${discountPct}&extra_days=${extraDays}${asOf ? `&as_of=${encodeURIComponent(asOf)}` : ""}`,
  );
}

export function getLotRadar(asOf?: string | null) {
  return get<{ as_of: string; lots: LotRadarRow[] }>(`/lots/radar${qs(asOf)}`);
}

export function getLotDetail(id: string, asOf?: string | null) {
  return get<{ as_of: string; lot_id: string; rows: LotCustomerRow[] }>(
    `/lots/${encodeURIComponent(id)}${qs(asOf)}`,
  );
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

/* ── data explorer (raw ERD view, /explore) ───────────────────────── */

export type Rec = Record<string, unknown>;

export type ExploreIndexRow = {
  customer_id: string;
  segment: string | null;
  status: string | null;
  location_id: string | null;
  sales_rep_id: string | null;
  credit_limit: number | null;
  payment_terms_days: number | null;
  relationship_start: string | null;
  sales_lines: number;
  revenue: number;
  kg: number;
  first_sale: string | null;
  last_sale: string | null;
  /** newest touchpoint of any kind, and which kind it was */
  last_event: string | null;
  last_event_kind: string | null;
  invoices: number;
  collections: number;
  complaints: number;
  crm: number;
  offers: number;
  dev_requests: number;
  sow_months: number;
  signals: number;
  rfm_segment: string | null;
};

export type ExploreLine = {
  sales_line_id: string;
  product_id: string | null;
  lot_id: string | null;
  hembaft_lot_key: string | null;
  quality_class_id: string | null;
  payment_type: string | null;
  sales_date: string | null;
  quantity: number;
  unit_price: number | null;
  total_amount: number | null;
  unit_cost: number | null;
  cost_source: "actual" | "estimate" | "none";
  returned_amount: number;
  gross_profit: number | null;
  complaint_ids: string[];
  quality: Rec | null;
  cost_record: Rec | null;
  raw: Rec;
};

export type ExploreInvoice = {
  invoice_no: string;
  invoice_date: string | null;
  available_at: string | null;
  line_count: number;
  quantity: number;
  total_amount: number;
  collected_amount: number;
  outstanding: number;
  payment_status: "paid" | "partial" | "unpaid";
  collection_count: number;
  max_delay_days: number | null;
  bounced: boolean;
  due_date: string | null;
  complaint_ids: string[];
  lines: ExploreLine[];
  collections: Rec[];
  raw: Rec;
};

export type ExploreComplaintLink = {
  sales_line_id: string;
  invoice_no: string | null;
  lot_id: string | null;
  hembaft_lot_key: string | null;
  product_id: string | null;
  purchase_date: string | null;
  quantity: number | null;
  return_qty: number | null;
  complaint_result: string | null;
  quality: Rec | null;
  line_found: boolean;
  raw: Rec;
};

export type ExploreComplaint = {
  complaint_id: string;
  product_id: string | null;
  product_family: string | null;
  title: string | null;
  text: string | null;
  severity: string | null;
  status: string | null;
  created_at: string | null;
  resolved_at: string | null;
  resolution_text: string | null;
  hembaft_reference: string | null;
  link_count: number;
  qc_fail_count: number;
  links: ExploreComplaintLink[];
  raw: Rec;
};

export type ExploreCrm = {
  interaction_id: string;
  version_count: number;
  latest_version: number | null;
  event_time: string | null;
  interaction_type: string | null;
  summary_text: string | null;
  next_action: string | null;
  record_status: string | null;
  product_id: string | null;
  sales_rep_id: string | null;
  versions: Rec[];
};

export type ExploreLot = {
  lot_id: string;
  line_count: number;
  quantity: number;
  products: string[];
  qc_records: number;
  qc_fail: number;
  complaint_ids: string[];
  lines: string[];
};

export type ExploreTotals = {
  invoices: number;
  sales_lines: number;
  revenue: number;
  quantity: number;
  collected: number;
  outstanding: number;
  invoices_paid: number;
  invoices_partial: number;
  invoices_unpaid: number;
  bounced_invoices: number;
  gross_profit_known: number;
  revenue_with_cost: number;
  lines_cost_actual: number;
  lines_cost_estimate: number;
  lines_cost_missing: number;
  lines_with_qc: number;
  qc_fail: number;
  complaints: number;
  complaints_open: number;
  crm: number;
  offers: number;
  dev_requests: number;
  lots: number;
  sow_months: number;
  signals: number;
  first_sale: string | null;
  last_sale: string | null;
};


export type ExploreMetrics = {
  reference_date: string;
  rfm: {
    recency_days: number | null;
    frequency: number | null;
    monetary: number | null;
    r_score: number | null;
    f_score: number | null;
    m_score: number | null;
    segment: string | null;
    churn_ratio: number | null;
    churn_flag: boolean;
  };
  benchmark: {
    segment: string;
    margin_pct_median: number | null;
    avg_delay_median: number | null;
    complaints_per_100_median: number | null;
    aov_median: number | null;
    sow_avg_median: number | null;
  } | null;
  value: {
    revenue: number | null;
    kg: number | null;
    clv_historic: number | null;
    margin_pct: number | null;
    aov: number | null;
    monthly_revenue: number | null;
    revenue_rank_pct: number | null;
    profit_rank_pct: number | null;
  };
  behavior: {
    first_sale: string | null;
    last_sale: string | null;
    tenure_days: number | null;
    active_months: number | null;
    avg_interval_days: number | null;
    lines_per_invoice: number | null;
    product_count: number | null;
    family_count: number | null;
  };
  payment: {
    avg_delay_days: number | null;
    on_time_pct: number | null;
    bounced_count: number | null;
    collected_pct: number | null;
    outstanding: number | null;
  };
  quality: {
    complaint_count: number | null;
    open_complaints: number | null;
    complaints_per_100_inv: number | null;
    qc_fail_rate: number | null;
    return_rate: number | null;
    returned_amount: number | null;
  };
  engagement: {
    crm_count: number | null;
    last_crm: string | null;
    offer_count: number | null;
    offer_accept_rate: number | null;
    dev_count: number | null;
    dev_approved: number | null;
  };
  market: {
    sow_avg_pct: number | null;
    sow_last_pct: number | null;
    main_competitor: string | null;
  };
};

/** A plant- or market-side event: something that happened to us, not to them.
 *  Shape varies by `kind`; the timeline maps each kind to its own row. */
export type ContextEvent = Rec & {
  kind: "qc_fail" | "peer_complaint" | "complaint_spike" | "market" | "cost_jump";
  lane: "plant" | "market";
  date: string;
};

export type ExploreBundle = {
  customer: Rec;
  totals: ExploreTotals;
  invoices: ExploreInvoice[];
  complaints: ExploreComplaint[];
  crm: ExploreCrm[];
  offers: Rec[];
  dev_requests: Rec[];
  lots: ExploreLot[];
  share_of_wallet: Rec[];
  market_signals: Rec[];
  hembaft_lot: Rec[];
  products: Record<string, Rec>;
  metrics: ExploreMetrics | null;
  as_of: string | null;
  timeline: TimelineMonth[];
  monthly: MonthlyPoint[];
  segments: SegmentPoint[];
  event_dates: string[];
  context: ContextEvent[];
};

export type TimelineMonth = {
  month: string;
  invoices?: number;
  complaints?: number;
  offers?: number;
  crm?: number;
};

export type MonthlyPoint = { month: string; revenue: number; kg: number };

export type SegmentPoint = { month: string; segment: string };

export type ExploreIndex = {
  customers: ExploreIndexRow[];
  as_of: string | null;
  /** the whole data history cut into 10 equal-volume slices — scrubber stops */
  stops: string[];
};

export function fetchExploreIndex(asOf?: string | null) {
  return get<ExploreIndex>(
    `/explore/customers${asOf ? `?as_of=${encodeURIComponent(asOf)}` : ""}`,
  );
}

export function fetchExploreCustomer(id: string, asOf?: string | null) {
  return get<ExploreBundle>(
    `/explore/customers/${encodeURIComponent(id)}${asOf ? `?as_of=${encodeURIComponent(asOf)}` : ""}`,
  );
}

/* ── insight features ─────────────────────────────────────────────── */

export type BacktestOverview = {
  horizon_months: number;
  months: { month: string; flagged: number }[];
};

export type BacktestRow = {
  customer_id: string;
  churned: boolean;
  revenue: number;
  last_invoice_month: string | null;
  returned_month: string | null;
};

export type BacktestResult = {
  month: string;
  horizon_months: number;
  truncated: boolean;
  flagged: number;
  churned: number;
  precision: number | null;
  peers_active: number;
  peers_churned: number;
  baseline_churn: number | null;
  lift: number | null;
  flagged_gap_min: number | null;
  flagged_gap_max: number | null;
  matched_n: number | null;
  matched_churn: number | null;
  matched_lift: number | null;
  customers: BacktestRow[];
};

export function fetchBacktestOverview() {
  return get<BacktestOverview>("/explore/backtest");
}

export function fetchBacktest(month: string) {
  return get<BacktestResult>(`/explore/backtest/${encodeURIComponent(month)}`);
}

export type OfferReco = {
  customer_id: string;
  segment: string | null;
  revenue_quartile: number | null;
  peer_count: number;
  pool_offers: number;
  margin_pct: number | null;
  own_offers: number;
  own_decided: number;
  own_accepted: number;
  own_accept_rate: number | null;
  signal: {
    overall_accept_rate: number;
    best_z: number;
    is_significant: boolean;
  } | null;
  recommendations: {
    offer_type: string;
    band: string;
    win_rate: number;
    n: number;
    accepted: number;
    avg_discount: number | null;
    evidence_offers: string[];
    over_margin: boolean;
  }[];
};

export function fetchOfferReco(id: string) {
  return get<OfferReco>(`/explore/customers/${encodeURIComponent(id)}/offer-reco`);
}

export type RepSummary = { rep_id: string; customers: number; at_risk: number; churn_flags: number };

export type RepVisit = {
  customer_id: string;
  segment: string | null;
  churn_flag: boolean;
  churn_ratio: number | null;
  revenue: number | null;
  margin_pct: number | null;
  open_complaints: number;
  complaints: { complaint_id: string; title: string; severity: string }[];
  last_touch: { event_time: string | null; summary: string; next_action: string } | null;
  offer: OfferReco["recommendations"][number] | null;
};

export type RepBriefing = {
  rep_id: string;
  customer_count: number;
  segment_changes: { customer_id: string; month: string; segment: string }[];
  open_actions: {
    customer_id: string;
    interaction_id: string;
    event_time: string | null;
    age_days: number | null;
    interaction_type: string;
    next_action: string;
    summary: string;
  }[];
  visits: RepVisit[];
};

export function fetchReps() {
  return get<{ reps: RepSummary[] }>("/explore/reps");
}

export function fetchRepBriefing(id: string) {
  return get<RepBriefing>(`/explore/reps/${encodeURIComponent(id)}`);
}

export type VocTheme = {
  theme: string;
  titles: string[];
  count: number;
  open: number;
  customers: number;
  revenue_linked: number;
  lots: number;
  qc_fails: number;
  trend: number[];
  by_step: number[];
  rank_by_step: (number | null)[];
  dev_type: string | null;
  dev_requests: number;
  recent: {
    complaint_id: string;
    customer_id: string;
    created_at: string;
    severity: string;
    title: string;
  }[];
};

export type VocResult = {
  llm_model: string | null;
  months: string[];
  steps: string[];
  themes: VocTheme[];
};

export function fetchVoc() {
  return get<VocResult>("/explore/voc");
}

/* ── Action overview ──────────────────────────────────────────────── */

export type ActionRow = {
  rank: number;
  customer_id: string;
  ev_at_risk: number;
  revenue_at_risk: number;
  revenue_12m: number;
  kg_12m: number;
  p_churn: number;
  days_silent: number;
  silence_band: string;
  orders_12m: number;
  unreconciled_invoices: number;
  open_complaints: number;
  why: string[];
  action: string;
  action_kind: "complaint" | "call" | "winback";
  money_note: string;
  discount_ok: boolean;
  profit_12m: number | null;
  margin_pct: number | null;
  worst_complaint: { complaint_id: string; severity: string; high: boolean } | null;
  explain: {
    rank: { headline: string; steps: string[]; versus: string | null };
    probability: { headline: string; steps: string[]; caveat: string };
    action_rule: { rule: string; because: string };
  };
};

export type ReconRow = {
  customer_id: string;
  days_silent: number;
  unreconciled_invoices: number;
};

export type HygieneRow = {
  complaint_id: string;
  customer_id: string;
  severity: string;
  days_open: number;
  high: boolean;
};

export type ActionsPayload = {
  as_of: string;
  actions: ActionRow[];
  let_go: ActionRow[];
  reconciliation: ReconRow[];
  complaints: HygieneRow[];
  suppressed: { customer_id: string; revenue_12m: number; p_churn: number; days_silent: number }[];
  summary: {
    pool: number;
    eligible: number;
    shown: number;
    risk_floor: number;
    ev_at_risk_total: number;
    recon_accounts: number;
    recon_invoices: number;
    complaints_open: number;
    complaints_high: number;
    let_go_count: number;
    cost_unknown_count: number;
  };
};

export function fetchActions(asOf?: string | null) {
  return get<ActionsPayload>(`/actions${asOf ? `?as_of=${asOf}` : ""}`);
}
