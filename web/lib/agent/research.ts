// Forward-looking research: what is coming for a brand in the next 12 months, with sources.
//
// Two kinds of timing evidence count:
//   announced - the brand (or press) states a date or season that is still ahead
//   recurring - the same campaign ran last year, so the next run is expected at the same time
//
// Research returns free-text notes; a structured call turns them into typed evidence;
// code then checks every quote on its page (verify.ts).

import { z } from "zod";
import { FETCH_MAX_CONTENT_TOKENS, IDEA_FETCHES, IDEA_SEARCHES, PLAN_WORKER_FETCHES, PLAN_WORKER_SEARCHES } from "./config";
import { call, callParsed, collectSources, textOf, webTools, type Meter } from "./llm";
import { CHANNELS } from "../plan/util";

export interface Company {
  name: string;
  domain: string;
  newsroom: string | null;
  sub_brands: string[];
}

// Identical for every worker and run, so it caches. Never put dates or brand names here.
const SYSTEM = [
  {
    type: "text" as const,
    text: `You are a market researcher for Flowcode, a platform that turns physical and broadcast touchpoints (packaging, retail, TV, events, sponsorships, out-of-home) into measurable mobile journeys with QR codes, links and first-party data capture.

Your job: find what a brand will be doing in the NEXT 12 MONTHS, with evidence a skeptical reader can check. Another system fetches every URL and looks for your quote, so a paraphrased quote gets thrown out.

Two kinds of timing evidence count:
- ANNOUNCED: a source states a future date, season or launch window (a press release, an earnings call, a sponsorship deal "through 2028", a confirmed event date).
- RECURRING: the same campaign, product line or event ran last year at a known time (for example, last October's Halloween packs, last year's Super Bowl ad), so the next run is expected at the same time.

Rules:
- Prefer primary sources: the brand's newsroom, investor relations, PR Newswire and Business Wire. Then trade press (Adweek, Ad Age, Marketing Dive, Food Dive, Packaging Dive, Retail Dive, Sports Business Journal, Candy Industry).
- Never use Instagram, TikTok, Facebook, X, LinkedIn or YouTube as sources.
- Read the 3-4 most promising pages in full with web_fetch and copy quotes only from pages you fetched. Search snippets are often cut or reworded and fail the check, so never quote a snippet.
- Recipe sites, listicles and aggregators (Parade, Delish, Yahoo roundups) often reword the facts. When one points to news, find and fetch the original: the brand's newsroom or a trade article.
- If web_fetch fails on a page, don't quote it. Look for the same news on another site.
- Each quote must be 12 to 40 words copied exactly from the page, and must contain the fact. A plan item is only kept if its date is backed by a source, so pick the sentence that states the date, season or year when there is one. A dated press release also counts: its publish date shows last year's timing.
- A partnership or sponsorship with no date anywhere is weak. Look for the season dates, the term of the deal ("through 2028") or the date it was announced.
- Do not pad. If you find nothing for your angle, write NO FINDINGS.

Output format, for each finding:
FINDING
Claim: <one sentence: what is coming>
When: <YYYY-MM or YYYY-MM to YYYY-MM for the NEXT occurrence, or unknown>
Timing basis: <announced|recurring>
Timing evidence: <one sentence: why that date, e.g. "The brand's Halloween line shipped in August 2026 and runs every year">
URL: <exact url>
Published: <YYYY-MM-DD or unknown>
Channel: <one of: ${CHANNELS.join(", ")}>
Quote: "<verbatim text copied from the page>"

Report 0 to 5 findings, best first.`,
    cache_control: { type: "ephemeral" as const },
  },
];

// Four angles that together cover a brand's year. Each is one worker.
export const ANGLES: { id: string; label: string; brief: (c: Company, y: number) => string }[] = [
  {
    id: "seasonal",
    label: "Seasonal moments & packaging",
    brief: (c, y) =>
      `Seasonal and limited-edition packaging and promotions: Valentine's, Easter, summer, back-to-school, Halloween, holiday. Find (a) anything already announced for ${y + 1}, and (b) what ${c.name} did for each season in ${y - 1}-${y}, with dates, so the next run can be predicted. Try "${c.name} Halloween ${y}", "${c.name} Easter ${y}", "${c.name} limited edition", "${c.name} holiday packaging ${y}".`,
  },
  {
    id: "launches",
    label: "Launches & product pipeline",
    brief: (c, y) =>
      `Product launches and innovation announced for the coming year: new products, brand relaunches, packaging redesigns, retailer exclusives. Check the latest earnings call or investor day for what management said is coming in ${y + 1}. Try "${c.name} ${y + 1} innovation", "${c.name} new product launch ${y + 1}", "${c.name} earnings call innovation pipeline", "${c.name} investor day".`,
  },
  {
    id: "sports_events",
    label: "Sports, events & sponsorships",
    brief: (c, y) =>
      `Sponsorships, partnerships and events with dates in the next 12 months: league and team deals, tournaments, music and festival partnerships, fan events, pop-ups, Super Bowl ${y + 1}. Note the season dates. Try "${c.name} sponsorship", "${c.name} official partner", "${c.name} Super Bowl ${y + 1}", "${c.name} partnership ${y + 1}".`,
  },
  {
    id: "marketing_retail",
    label: "Advertising & retail programs",
    brief: (c, y) =>
      `Upcoming advertising campaigns and retail programs: new campaigns announced, agency changes, recurring tentpole ads, retailer partnerships, in-store displays, loyalty or rewards programs, sweepstakes. Try "${c.name} new campaign", "${c.name} agency of record", "${c.name} retail partnership", "${c.name} sweepstakes ${y + 1}".`,
  },
];

function workerPrompt(c: Company, today: Date, brief: string, extra = ""): string {
  const y = today.getUTCFullYear();
  return `Today is ${today.toISOString().slice(0, 10)}. The plan covers the next 12 months.

Brand: ${c.name}
Domain: ${c.domain}
Newsroom: ${c.newsroom ?? "unknown"}
Sub-brands: ${c.sub_brands.slice(0, 10).join(", ") || "n/a"}

Your angle:
${brief}

Searching sub-brands as well as the parent is fine. Evidence from ${y - 1}-${y} counts when it shows a recurring timing.${extra ? `\n\n${extra}` : ""}`;
}

export interface WorkerResult {
  angle: string;
  notes: string;
  docs: Record<string, string>;
  hits: { url: string; title: string; page_age: string | null }[];
  error: string | null;
}

export async function researchAngle(meter: Meter, c: Company, angleBrief: string, angleId: string, today: Date, searches = PLAN_WORKER_SEARCHES, fetches = PLAN_WORKER_FETCHES, extra = ""): Promise<WorkerResult> {
  try {
    const msg = await call(meter, {
      stage: "research",
      system: SYSTEM,
      messages: [{ role: "user", content: workerPrompt(c, today, angleBrief, extra) }],
      tools: webTools(searches, fetches, FETCH_MAX_CONTENT_TOKENS),
      maxTokens: 8000,
    });
    return { angle: angleId, notes: textOf(msg.allContent), error: null, ...collectSources(msg.allContent) };
  } catch (e) {
    return { angle: angleId, notes: "", docs: {}, hits: [], error: (e as Error).message };
  }
}

/** Research for a rep's new idea. Same rules, one focused worker. */
export function researchIdea(meter: Meter, c: Company, idea: string, today: Date, context: string) {
  const brief = `The sales rep asked: "${idea}". Find evidence for this specific idea: is ${c.name} doing this (or something close) in the next 12 months, or did it run last year at a known time? Run at least 3 different searches (the parent brand, the most relevant sub-brands, and the trade press) and read the best pages in full before concluding. Only report findings that directly support the idea. If nothing supports it, write NO FINDINGS and one sentence on what you checked.`;
  return researchAngle(meter, c, brief, "idea", today, IDEA_SEARCHES, IDEA_FETCHES, context ? `The plan already covers (don't repeat these):\n${context}` : "");
}

// ---------- notes -> typed evidence ----------
export const EvidenceSchema = z.object({
  findings: z.array(
    z.object({
      claim: z.string(),
      when_start: z.string().describe("YYYY-MM of the next occurrence, or empty if unknown"),
      when_end: z.string().describe("YYYY-MM, or empty if unknown or the same as start"),
      timing_basis: z.enum(["announced", "recurring"]),
      timing_evidence: z.string(),
      url: z.string(),
      published_date: z.string().describe("YYYY-MM-DD or empty"),
      channel: z.enum(CHANNELS as [string, ...string[]]),
      quote: z.string(),
      angle: z.string(),
    }),
  ),
});
export type Evidence = z.infer<typeof EvidenceSchema>["findings"][number];

const EXTRACT_SYSTEM = `Convert research notes into structured findings. Copy URLs and quotes exactly, character for character; never shorten, merge or fix a quote. Skip any finding without a URL or a quote. Use empty strings for unknown values. Set angle to the worker id given in the notes header.`;

export async function extractEvidence(meter: Meter, workers: WorkerResult[]): Promise<Evidence[]> {
  const notes = workers
    .filter((w) => w.notes && !/^\s*NO FINDINGS/i.test(w.notes))
    .map((w) => `### worker: ${w.angle}\n${w.notes}`)
    .join("\n\n");
  if (!notes) return [];
  const out = await callParsed(meter, { stage: "extract", system: EXTRACT_SYSTEM, messages: [{ role: "user", content: notes }], maxTokens: 12000 }, EvidenceSchema);
  return out.findings.filter((f) => f.url.startsWith("http") && f.quote.trim());
}
