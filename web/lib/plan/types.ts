// The campaign plan: what's coming for a brand over the next 12 months, and where Flowcode fits.
// One plan per company. Every change creates a new version, so history and undo are free.

export type TimingBasis = "announced" | "recurring";

// A source is a real web page, with a quote that code found on that page.
export interface Source {
  id: string; // stable hash of url + quote
  url: string;
  publisher: string; // domain, e.g. prnewswire.com
  title: string | null;
  published_date: string | null; // YYYY-MM-DD
  quote: string; // verbatim text found on the page
  match_score: number; // 0-100, how closely the quote matched the page text
  verified_via: "live_fetch" | "tool_fetch_snapshot" | "prior_run";
  checked_at: string; // ISO time the quote check ran
}

export interface ClaimCheck {
  status: "supported" | "partial" | "unsupported";
  note: string; // one line, for the rep
  checked_at: string;
}

export interface PlanItem {
  id: string; // stable across versions, e.g. "it_3f9a1c"
  title: string;
  window: { start: string; end: string }; // YYYY-MM, inclusive
  timing_basis: TimingBasis;
  timing_note: string; // why we believe the date, e.g. "Hershey's Halloween packs shipped in Aug 2026; the line runs every year"
  channel: string;
  whats_coming: string; // customer-facing: what the brand is doing
  idea: string; // customer-facing: the Flowcode activation
  why_flowcode: string; // customer-facing: why it works, ideally with proof
  products: string[]; // Flowcode product ids
  case_study_id: string | null;
  source_ids: string[];
  internal: {
    // Never shown to the customer.
    confidence: number;
    size: number;
    timing: number;
    score: number; // 0-100, computed in code
    why?: { confidence: string; size: string; timing: string }; // one line per score
    first_step: string;
    contact_roles: string[];
    rep_note: string | null;
    timing_adjusted_by_rep: boolean;
  };
  claim_check: ClaimCheck | null;
}

export interface Plan {
  slug: string;
  company: string; // official name
  domain: string;
  share_token: string;
  horizon: { start: string; end: string }; // YYYY-MM
  intro: string; // customer-facing summary
  items: PlanItem[];
  sources: Record<string, Source>;
  // Verified evidence the plan does not use yet. Internal: research_idea checks it first.
  evidence_bank?: EvidenceCard[];
}

/** A verified source plus what research said about its timing. */
export interface EvidenceCard {
  source: Source;
  claim: string;
  when: string; // "2027-02", "2027-08 to 2027-10" or "unknown"
  timing_basis: "announced" | "recurring" | "current";
  timing_evidence: string;
  channel: string;
}

export type FieldChange = { field: string; before: unknown; after: unknown };

export interface Change {
  op: "add" | "update" | "remove" | "intro" | "restore";
  item_id: string | null;
  item_title: string;
  fields: FieldChange[];
}

export interface Metrics {
  ms: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  web_searches: number;
  web_fetches: number;
  calls: number;
  by_stage?: Record<string, { cost_usd: number; ms: number; calls: number }>;
}

export interface Version {
  version: number;
  parent: number | null;
  created_at: string;
  kind: "create" | "edit" | "undo";
  request: string | null; // what the rep asked for
  summary: string; // one line
  changes: Change[];
  metrics: Metrics | null;
  // Sources and items that failed a check during this change, and why.
  dropped?: { reason: string; detail: string; url: string }[];
  plan: Plan;
}

export interface ChatMessage {
  role: "rep" | "agent";
  text: string;
  at: string;
  version: number | null; // version produced by this turn, if any
  // What the agent did, e.g. "Researched 'Reese's NFL deal': 2 sources verified".
  activity?: string[];
  metrics?: { ms: number; cost_usd: number; web_searches: number };
  // Pages the research in this turn looked at, and what happened to each.
  sources?: CheckedSource[];
}

export interface CheckedSource {
  url: string;
  publisher: string;
  title: string | null;
  status: "verified" | "thrown_out" | "searched";
  note: string; // the quote, the drop reason, or the search result title
}

export interface View {
  at: string;
  version: number;
  device: string; // "iPhone", "Android", "Mac", ...
}

// Research candidates live between a research call and add_item, so the agent can only add
// items built from sources that passed the quote check.
export interface Candidate {
  id: string;
  item: Omit<PlanItem, "id" | "claim_check">;
  sources: Source[];
  claim_check: ClaimCheck | null;
}
