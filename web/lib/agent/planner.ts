// Turn verified evidence into a dated plan. The model proposes; code enforces the rules:
// every item cites verified sources, sits inside the 12-month window, names real Flowcode
// products and case studies, and gets its score computed here, not by the model.

import { z } from "zod";
import { MAX_ITEMS } from "./config";
import { callParsed, type Meter } from "./llm";
import { checkClaim } from "./claimcheck";
import { CAPABILITIES_JSON, CASE_STUDY_IDS, PRODUCT_IDS } from "../plan/capabilities";
import type { EvidenceCard, PlanItem, Source } from "../plan/types";
export type { EvidenceCard };
import { CHANNELS, computeScore, isMonth, windowLabel } from "../plan/util";
import { newItemId } from "../plan/ids";

const ItemSchema = z.object({
  title: z.string().describe("At most 8 words, names the moment, e.g. 'Halloween limited-edition packs'"),
  window_start: z.string().describe("YYYY-MM"),
  window_end: z.string().describe("YYYY-MM, same as start for a single month"),
  timing_basis: z.enum(["announced", "recurring"]),
  timing_note: z.string().describe("One sentence for the rep: why this date, citing the evidence"),
  channel: z.enum(CHANNELS as [string, ...string[]]),
  whats_coming: z.string().describe("Customer-facing, at most 35 words: what the brand is doing, stated only as far as the sources support"),
  idea: z.string().describe("Customer-facing, at most 40 words: the concrete Flowcode activation"),
  why_flowcode: z.string().describe("Customer-facing, at most 30 words: why it works, citing the case study result"),
  product_ids: z.array(z.enum(PRODUCT_IDS as [string, ...string[]])),
  case_study_id: z.string().describe(`One of: ${CASE_STUDY_IDS.join(", ")}; or empty`),
  source_ids: z.array(z.string()),
  confidence: z.number().int(),
  confidence_why: z.string().describe("At most 10 words, e.g. 'Brand press release; close packaging case study'"),
  size: z.number().int(),
  size_why: z.string().describe("At most 10 words, e.g. 'National seasonal packaging on the flagship brand'"),
  timing: z.number().int(),
  timing_why: z.string().describe("At most 10 words, e.g. 'Next run not produced yet; artwork locks in spring'"),
  first_step: z.string().describe("Internal, at most 20 words: the rep's first move"),
  contact_roles: z.array(z.string()),
});
export type DraftItem = z.infer<typeof ItemSchema>;

const PlanSchema = z.object({
  intro: z.string().describe("Customer-facing, 2-3 sentences, written to the brand's marketing team"),
  items: z.array(ItemSchema),
});

export const WRITING_RULES = `Writing rules for customer-facing fields (title, whats_coming, idea, why_flowcode, intro):
- The reader is the brand's marketing team. Write to them plainly: "Your Halloween packs ship in August", not "<Brand>'s Halloween packs".
- Brand facts must come from the quotes: they are the only text the customer can check. The "Claim" lines are research notes and may include details that are not in the quote; leave those details out. Never invent numbers, partners, products or dates.
- For recurring items, say it is based on last year's timing (e.g. "Based on last year, the next run lands in October").
- No scores, no internal jargon, no sales-speak ("synergy", "leverage", "unlock"). Short sentences.
- The idea names a real Flowcode product and a concrete placement (on-pack code -> FlowHub with a sweepstakes, etc.).
- why_flowcode cites the case study's result in a few words (e.g. "LOVE CORN turned packs into 27k new customers").`;

const SYSTEM = [
  {
    type: "text" as const,
    text: `You write a 12-month campaign plan for a Flowcode sales rep to share with a brand. Each item is a dated moment in the brand's year where Flowcode fits, tied to verified sources.

Flowcode capabilities (products, case studies, plays, scoring rubric):
${CAPABILITIES_JSON}

How to build the plan:
- Pick the ${MAX_ITEMS - 4} to ${MAX_ITEMS} strongest moments. Spread them across the year and across channels when the evidence allows; do not pad with weak items.
- Every item must cite source_ids from the evidence list. Use only those ids.
- Timing: the window must fall inside the plan horizon. "announced" needs a source that states the future date or season. "recurring" needs a source showing last year's timing; project it forward one year. Current campaigns (already live) count only as recurring evidence for the next run.
- Score each item 1-5 on confidence, size and timing with the rubric (timing = is there still time for Flowcode to get on it). Confidence 5 needs the brand's own announcement or 2+ agreeing sources.
- Pick the closest case study and the products from the matching play.

${WRITING_RULES}`,
    cache_control: { type: "ephemeral" as const },
  },
];

function evidenceBlock(cards: EvidenceCard[]): string {
  return cards
    .map(
      (c) =>
        `[${c.source.id}] ${c.channel} | when: ${c.when} | basis: ${c.timing_basis}\nClaim: ${c.claim}\nTiming evidence: ${c.timing_evidence || "n/a"}\nSource: ${c.source.publisher}, ${c.source.published_date ?? "undated"}\nQuote: "${c.source.quote}"`,
    )
    .join("\n\n");
}

const IDEA_SYSTEM = [
  {
    type: "text" as const,
    text: `You turn verified research on one idea into plan items for a Flowcode sales rep's 12-month campaign plan.

Flowcode capabilities (products, case studies, plays, scoring rubric):
${CAPABILITIES_JSON}

Rules:
- Return 0 to 2 items, only for moments the evidence directly supports. If the evidence does not support the rep's idea, return no items.
- Every item cites source_ids from the evidence list. Use only those ids.
- The window must fall inside the plan horizon. "announced" needs a source stating the future date; "recurring" needs last year's timing, projected forward one year.
- Score confidence, size and timing 1-5 with the rubric.

${WRITING_RULES}`,
    cache_control: { type: "ephemeral" as const },
  },
];

export async function draftIdeaItems(meter: Meter, company: string, idea: string, horizon: { start: string; end: string }, today: Date, cards: EvidenceCard[]) {
  const user = `Brand: ${company}
Today: ${today.toISOString().slice(0, 10)}
Plan horizon: ${horizon.start} to ${horizon.end}
The rep's idea: "${idea}"

Verified evidence:
${evidenceBlock(cards)}`;
  return callParsed(meter, { stage: "draft", system: IDEA_SYSTEM, messages: [{ role: "user", content: user }], maxTokens: 8000 }, PlanSchema);
}

export async function draftPlan(meter: Meter, company: string, horizon: { start: string; end: string }, today: Date, cards: EvidenceCard[]) {
  const user = `Brand: ${company}
Today: ${today.toISOString().slice(0, 10)}
Plan horizon: ${horizon.start} to ${horizon.end} (${windowLabel(horizon)})

Verified evidence (every quote was found on its page):
${evidenceBlock(cards)}`;
  return callParsed(meter, { stage: "plan", system: SYSTEM, messages: [{ role: "user", content: user }], maxTokens: 16000 }, PlanSchema);
}

const OFFICIAL_PUBLISHERS = ["prnewswire.com", "businesswire.com", "globenewswire.com"];

/**
 * Enforce the rules in code. Returns a clean item, or a reason it was dropped.
 */
export function finalizeItem(
  d: DraftItem,
  sources: Map<string, Source>,
  horizon: { start: string; end: string },
  brandDomain: string,
): { ok: true; item: Omit<PlanItem, "id" | "claim_check"> } | { ok: false; reason: string } {
  const sourceIds = [...new Set(d.source_ids)].filter((id) => sources.has(id));
  if (!sourceIds.length) return { ok: false, reason: "no verified source" };
  let { window_start: start, window_end: end } = d;
  if (!isMonth(start)) return { ok: false, reason: `bad date ${start}` };
  if (!isMonth(end) || end < start) end = start;
  if (end < horizon.start) return { ok: false, reason: `before the plan window (${start})` };
  if (start > horizon.end) return { ok: false, reason: `after the plan window (${start})` };
  if (start < horizon.start) start = horizon.start;
  if (end > horizon.end) end = horizon.end;

  const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n || 1)));
  let confidence = clamp(d.confidence);
  const official = sourceIds.some((id) => {
    const p = sources.get(id)!.publisher;
    return p.endsWith(brandDomain) || OFFICIAL_PUBLISHERS.some((o) => p.endsWith(o));
  });
  if (confidence === 5 && !official && sourceIds.length < 2) confidence = 4;
  const size = clamp(d.size);
  const timing = clamp(d.timing);
  const products = d.product_ids.filter((p) => PRODUCT_IDS.includes(p));

  return {
    ok: true,
    item: {
      title: d.title.trim(),
      window: { start, end },
      timing_basis: d.timing_basis,
      timing_note: d.timing_note.trim(),
      channel: CHANNELS.includes(d.channel) ? d.channel : "company_wide",
      whats_coming: d.whats_coming.trim(),
      idea: d.idea.trim(),
      why_flowcode: d.why_flowcode.trim(),
      products: products.length ? products : ["flowcodes"],
      case_study_id: CASE_STUDY_IDS.includes(d.case_study_id) ? d.case_study_id : null,
      source_ids: sourceIds,
      internal: {
        confidence,
        size,
        timing,
        score: computeScore(confidence, size, timing),
        why: {
          confidence: confidence !== clamp(d.confidence) ? `${d.confidence_why.trim()} (capped at 4: needs the brand's own source or 2 sources)` : d.confidence_why.trim(),
          size: d.size_why.trim(),
          timing: d.timing_why.trim(),
        },
        first_step: d.first_step.trim(),
        contact_roles: d.contact_roles.slice(0, 4),
        rep_note: null,
        timing_adjusted_by_rep: false,
      },
    },
  };
}

/** Finalize and claim-check a batch of drafts (in parallel). */
export async function finalizeItems(meter: Meter, drafts: DraftItem[], sources: Map<string, Source>, horizon: { start: string; end: string }, brandDomain: string) {
  const kept: PlanItem[] = [];
  const dropped: { title: string; reason: string }[] = [];
  const finals = drafts.map((d) => ({ d, r: finalizeItem(d, sources, horizon, brandDomain) }));
  await Promise.all(
    finals.map(async ({ d, r }) => {
      if (!r.ok) {
        dropped.push({ title: d.title, reason: r.reason });
        return;
      }
      const check = await checkClaim(meter, r.item, r.item.source_ids.map((id) => sources.get(id)!));
      if (check.status === "unsupported") {
        dropped.push({ title: d.title, reason: `claim check: ${check.note}` });
        return;
      }
      kept.push({ ...r.item, id: newItemId(), claim_check: check });
    }),
  );
  return { kept, dropped };
}
