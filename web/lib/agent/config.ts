// One place for models, budgets and prices. Each stage's model is one setting.

export const MODELS = {
  research: "claude-sonnet-5-5", // web search + reading pages
  extract: "claude-sonnet-5-5", // notes -> typed evidence
  plan: "claude-opus-5-5", // the judgment step: turn evidence into a dated plan
  edit: "claude-sonnet-5-5", // the rep's chat: picks which tool to call
  draft: "claude-sonnet-5-5", // turns a researched idea into a plan item
  check: "claude-haiku-5-5", // light claim check: does the text follow from the quotes?
} as const;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const EFFORT: Record<keyof typeof MODELS, Effort> = {
  research: "low",
  extract: "low",
  plan: "high",
  edit: "medium",
  draft: "low",
  check: "low",
};

// USD per million tokens. Cache writes cost 1.25x input.
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  // Fallback models, in case a refusal routes there.
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
};
export const WEB_SEARCH_USD = 0.01;

// Server-side refusal fallback (Sonnet 5.5 and Opus 5.5).
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
export const FALLBACK_MODELS = new Set(["claude-sonnet-5-5", "claude-opus-5-5"]);

// Research budgets.
export const PLAN_WORKER_SEARCHES = 5;
export const PLAN_WORKER_FETCHES = 5;
// A brand with no earlier brief gets one extra research pass when the first pass verifies
// fewer sources than this (about half of verified sources become plan items once dates are
// checked). The pass covers the weakest angles only.
export const TOPUP_BELOW = 10;
export const TOPUP_ANGLES = 2;
export const TOPUP_MAX_FIRST_PASS_MS = 110_000;
export const IDEA_SEARCHES = 4;
export const IDEA_FETCHES = 3;
export const FETCH_MAX_CONTENT_TOKENS = 5000;

// Verification.
export const QUOTE_MATCH_THRESHOLD = 90;
export const MIN_QUOTE_WORDS = 6;
// Plan evidence may be older than the brief's 90 days: last year's campaign is how we know a
// recurring moment's timing. Anything older than this is not evidence of the next run.
export const EVIDENCE_MAX_AGE_DAYS = 550;
export const BLOCKED_SOURCE_DOMAINS = [
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "threads.net",
  "youtube.com",
];

// Plan shape.
export const HORIZON_MONTHS = 12;
export const MAX_ITEMS = 10;

// The site has no login, so cap what it can spend per day. Set DAILY_CAP_USD to change it.
export const DAILY_CAP_USD = Number(process.env.DAILY_CAP_USD ?? 25);
