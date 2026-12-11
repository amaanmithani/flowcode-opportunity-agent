// Light claim check: does what the plan says about the brand follow from the quoted sources?
// Code already proved each quote is on its page; this checks the sentence written around it.
// It checks brand facts and timing only. The Flowcode pitch is ours, not a claim about the brand.

import { z } from "zod";
import { callParsed, type Meter } from "./llm";
import type { ClaimCheck, PlanItem, Source } from "../plan/types";
import { windowLabel } from "../plan/util";

const SYSTEM = `You check a sales plan against its sources. You get one plan item and the verbatim quotes it cites (each quote is confirmed to be on its page).

Check two things:
1. Brand facts in the title and "what's coming": every product, partner, number, place and date must appear in, or follow directly from, the quotes.
2. Timing:
   - "announced by the brand": a quote must state the year, season, quarter or date. A window that matches the stated granularity is supported (a quote saying "in 2027" supports a Jan-Dec 2027 window; "Q1" supports Jan-Mar).
   - "based on last year's timing": a quote must show when it happened last year (a dated release counts: its date is the timing). Projecting that one year forward is the method, not a claim to check.

Verdict:
- "supported": both checks pass.
- "partial": the main point and timing hold, but a specific detail (a product, number, place or channel) is not in the quotes.
- "unsupported": the main claim or the timing has no support in the quotes.
Ignore the Flowcode idea and pitch; those are suggestions, not claims.
The note is one short sentence a sales rep can act on: name the unsupported detail, or say what supports the item.`;

const Result = z.object({
  status: z.enum(["supported", "partial", "unsupported"]),
  note: z.string(),
});

export async function checkClaim(meter: Meter, item: Pick<PlanItem, "title" | "whats_coming" | "window" | "timing_basis" | "timing_note">, sources: Source[]): Promise<ClaimCheck> {
  if (!sources.length) return { status: "unsupported", note: "No sources attached.", checked_at: new Date().toISOString() };
  const quotes = sources.map((s, i) => `[${i + 1}] ${s.publisher}${s.published_date ? `, ${s.published_date}` : ""}: "${s.quote}"`).join("\n");
  const user = `Plan item
Title: ${item.title}
What's coming: ${item.whats_coming}
When: ${windowLabel(item.window)} (${item.timing_basis === "announced" ? "announced by the brand" : "based on last year's timing"})
Why this date: ${item.timing_note}

Quotes
${quotes}`;
  try {
    const r = await callParsed(meter, { stage: "check", system: SYSTEM, messages: [{ role: "user", content: user }], maxTokens: 2000 }, Result);
    return { ...r, checked_at: new Date().toISOString() };
  } catch (e) {
    return { status: "partial", note: `Check did not run (${(e as Error).message.slice(0, 80)}).`, checked_at: new Date().toISOString() };
  }
}
