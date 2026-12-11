// The rep's conversation with the plan.
//
// The model never rewrites the plan. It can only call these tools, and code applies each one
// to a working copy:
//   update_item    change named fields of one item (sources are not editable)
//   remove_item    drop one item
//   update_intro   rewrite the customer-facing intro
//   research_idea  research a new idea; returns candidates built only from verified sources
//   add_item       add a researched candidate (the only way to add an item)
//   undo_last_change
// So "only the part they ask about changes" holds by construction: every other item, and
// every source, is carried over byte for byte. The result is saved as a new version with a
// field-level diff, which the rep can undo.

import { z } from "zod";
import type { BetaContentBlock, BetaMessageParam, BetaTool, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { call, Meter } from "./llm";
import { checkClaim } from "./claimcheck";
import { draftIdeaItems, finalizeItems, WRITING_RULES, type EvidenceCard } from "./planner";
import { extractEvidence, researchIdea } from "./research";
import { domainOf, DROP_LABELS, verifyEvidence } from "./verify";
import { CAPABILITIES_JSON, CASE_STUDY_IDS, PRODUCT_IDS } from "../plan/capabilities";
import { getCandidates, getHead, getVersion, saveVersion, setCandidates } from "../plan/store";
import type { Candidate, ChatMessage, CheckedSource, Metrics, Plan, PlanItem, Version } from "../plan/types";
import { CHANNELS, diffPlans, isMonth, sortItems, summarizeChanges, windowLabel } from "../plan/util";
import { newItemId } from "../plan/ids";

export type EditProgress = (e: { type: "activity"; text: string }) => void;

const SYSTEM = [
  {
    type: "text" as const,
    text: `You help a Flowcode sales rep refine a 12-month campaign plan for one brand. The plan is later shared with the brand as a web page.

You change the plan only through tools. Rules:
- Change only what the rep asked about. Do not touch other items, and do not "improve" text nobody asked about.
- A field you do not pass to update_item stays exactly as it is. Pass only the fields that must change.
- Sources cannot be edited. A new item can only come from research_idea, and is added with add_item.
- When the rep asks for a new idea (a new moment, partner, channel or campaign), call research_idea, unless a waiting candidate already covers it. If the rep asked you to add it, add the supported candidate; if they only asked whether it exists, describe it and offer to add it. If it returns no candidates, add nothing and tell the rep plainly that you found no source supporting it, and what was checked. Never add an item without a candidate.
- Talk to the rep in plain sales language. Never say "candidate", "waiting candidate", "tool" or "research_idea". Say "I already researched this earlier and found..." or "I found...", and give the source by publisher and link.
- If a request is ambiguous (which item?), ask one short question instead of guessing.
- Timing must stay inside the plan horizon. If the rep moves a date away from what the sources say, do it, and mention it in one short sentence.
- If a tool returns an error, do not retry the same call; explain the problem to the rep.
- "Undo" means undo_last_change.
- If the rep asks which pages or sources you checked, answer from the "Pages looked at" lists and the sources shown in the plan; give the URLs.
- Reply in 1-3 short sentences: what changed (or why nothing did). No lists of the whole plan.

Flowcode capabilities (for product and case study ids):
${CAPABILITIES_JSON}

${WRITING_RULES}`,
    cache_control: { type: "ephemeral" as const },
  },
];

const TOOLS: BetaTool[] = [
  {
    name: "update_item",
    description:
      "Change fields of one plan item. Pass only fields that must change; everything else, including sources, is kept. Brand-fact fields (title, whats_coming, window) are re-checked against the item's sources and rejected if unsupported.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        title: { type: "string" },
        window_start: { type: "string", description: "YYYY-MM" },
        window_end: { type: "string", description: "YYYY-MM" },
        whats_coming: { type: "string" },
        idea: { type: "string" },
        why_flowcode: { type: "string" },
        channel: { type: "string", enum: CHANNELS },
        product_ids: { type: "array", items: { type: "string", enum: PRODUCT_IDS } },
        case_study_id: { type: "string", enum: CASE_STUDY_IDS },
        first_step: { type: "string", description: "internal, never shown to the customer" },
        rep_note: { type: "string", description: "internal note, never shown to the customer" },
      },
      required: ["item_id"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_item",
    description: "Remove one item from the plan.",
    input_schema: { type: "object", properties: { item_id: { type: "string" }, reason: { type: "string" } }, required: ["item_id"], additionalProperties: false },
  },
  {
    name: "update_intro",
    description: "Rewrite the customer-facing intro (2-3 sentences).",
    input_schema: { type: "object", properties: { intro: { type: "string" } }, required: ["intro"], additionalProperties: false },
  },
  {
    name: "research_idea",
    description:
      "Research a new idea on the web (30-60 seconds). Every quote is checked on its page. Returns candidate items built only from verified sources, or none with what was checked.",
    input_schema: { type: "object", properties: { idea: { type: "string", description: "What to look for, in the rep's terms" } }, required: ["idea"], additionalProperties: false },
  },
  {
    name: "add_item",
    description: "Add a candidate returned by research_idea. Optional fields override the candidate's text.",
    input_schema: {
      type: "object",
      properties: {
        candidate_id: { type: "string" },
        title: { type: "string" },
        idea: { type: "string" },
        why_flowcode: { type: "string" },
      },
      required: ["candidate_id"],
      additionalProperties: false,
    },
  },
  {
    name: "undo_last_change",
    description: "Restore the plan to how it was before the most recent change.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const UpdateInput = z.object({
  item_id: z.string(),
  title: z.string().optional(),
  window_start: z.string().optional(),
  window_end: z.string().optional(),
  whats_coming: z.string().optional(),
  idea: z.string().optional(),
  why_flowcode: z.string().optional(),
  channel: z.string().optional(),
  product_ids: z.array(z.string()).optional(),
  case_study_id: z.string().optional(),
  first_step: z.string().optional(),
  rep_note: z.string().optional(),
});

function describePlan(plan: Plan): string {
  const lines = sortItems(plan.items).map((i) => {
    const srcs = i.source_ids
      .map((id) => plan.sources[id])
      .filter(Boolean)
      .map((s) => `    - [${s.id}] ${s.publisher} ${s.published_date ?? "undated"}: "${s.quote}"`)
      .join("\n");
    return `[${i.id}] ${i.title} | ${windowLabel(i.window)} (${i.window.start}..${i.window.end}) | ${i.channel} | ${i.timing_basis} | score ${i.internal.score}
  whats_coming: ${i.whats_coming}
  idea: ${i.idea}
  why_flowcode: ${i.why_flowcode}
  products: ${i.products.join(", ")} | case study: ${i.case_study_id ?? "none"}
  timing_note: ${i.timing_note}
  first_step: ${i.internal.first_step}${i.internal.rep_note ? ` | rep_note: ${i.internal.rep_note}` : ""}
  sources:
${srcs}`;
  });
  return `Brand: ${plan.company}\nHorizon: ${plan.horizon.start}..${plan.horizon.end}\nIntro: ${plan.intro}\n\nItems (${plan.items.length}):\n${lines.join("\n\n")}`;
}

export interface EditResult {
  reply: string;
  version: Version | null;
  activity: string[];
  metrics: Metrics;
  sources: CheckedSource[];
}

export async function runEdit(slug: string, request: string, history: ChatMessage[], progress: EditProgress, today = new Date()): Promise<EditResult> {
  const meter = new Meter();
  const head = await getHead(slug);
  if (!head) throw new Error("No plan to edit.");
  let work: Plan = structuredClone(head.plan);
  let kind = "edit" as Version["kind"];
  let parent = head.version;
  // Candidates from earlier research stay available for a day, so "yes, add it" costs nothing.
  const candidates = new Map<string, Candidate>((await getCandidates(slug)).map((c) => [c.id, c]));
  const activity: string[] = [];
  const checked: CheckedSource[] = [];
  const dropped: NonNullable<Version["dropped"]> = [];
  const note = (text: string) => {
    activity.push(text);
    progress({ type: "activity", text });
  };

  const recent = history
    .slice(-8)
    .map((m) => {
      const src = m.sources?.length
        ? `\n  (sources checked that turn: ${m.sources.map((c) => `${c.url} [${c.status}${c.status === "thrown_out" ? `: ${c.note}` : ""}]`).join("; ")})`
        : "";
      return `${m.role === "rep" ? "Rep" : "You"}: ${m.text}${src}`;
    })
    .join("\n");
  const messages: BetaMessageParam[] = [
    {
      role: "user",
      content: `Today: ${today.toISOString().slice(0, 10)}

Current plan (version ${head.version}):
${describePlan(work)}
${recent ? `\nRecent conversation:\n${recent}\n` : ""}${candidates.size ? `\nResearched candidates waiting for the rep (add with add_item, no new research needed):\n${[...candidates.values()].map((c) => `${c.id}: "${c.item.title}" | ${windowLabel(c.item.window)} | ${c.item.timing_basis}\n  sources: ${c.sources.map((x) => `${x.url} "${x.quote}"`).join(" | ")}`).join("\n")}\n` : ""}
The rep says: ${request}`,
    },
  ];

  const company = { name: work.company, domain: work.domain, newsroom: null, sub_brands: [] as string[] };

  async function runTool(name: string, raw: unknown): Promise<string> {
    if (name === "update_item") {
      const p = UpdateInput.safeParse(raw);
      if (!p.success) return `ERROR invalid input: ${p.error.message}`;
      const u = p.data;
      const idx = work.items.findIndex((i) => i.id === u.item_id);
      if (idx < 0) return `ERROR no item ${u.item_id}`;
      const before = work.items[idx];
      const next: PlanItem = structuredClone(before);
      if (u.title !== undefined) next.title = u.title.trim();
      if (u.whats_coming !== undefined) next.whats_coming = u.whats_coming.trim();
      if (u.idea !== undefined) next.idea = u.idea.trim();
      if (u.why_flowcode !== undefined) next.why_flowcode = u.why_flowcode.trim();
      if (u.channel !== undefined) {
        if (!CHANNELS.includes(u.channel)) return `ERROR unknown channel ${u.channel}`;
        next.channel = u.channel;
      }
      if (u.product_ids !== undefined) {
        const ok = u.product_ids.filter((x) => PRODUCT_IDS.includes(x));
        if (!ok.length) return "ERROR no valid product ids";
        next.products = ok;
      }
      if (u.case_study_id !== undefined) {
        if (!CASE_STUDY_IDS.includes(u.case_study_id)) return `ERROR unknown case study ${u.case_study_id}`;
        next.case_study_id = u.case_study_id;
      }
      if (u.first_step !== undefined) next.internal.first_step = u.first_step.trim();
      if (u.rep_note !== undefined) next.internal.rep_note = u.rep_note.trim() || null;
      if (u.window_start !== undefined || u.window_end !== undefined) {
        const start = u.window_start ?? before.window.start;
        const end = u.window_end ?? (u.window_start && u.window_start > before.window.end ? u.window_start : before.window.end);
        if (!isMonth(start) || !isMonth(end) || end < start) return `ERROR bad window ${start}..${end}`;
        if (start < work.horizon.start || end > work.horizon.end) return `ERROR window must be inside the plan horizon ${work.horizon.start}..${work.horizon.end}`;
        next.window = { start, end };
        next.internal.timing_adjusted_by_rep = true;
        next.internal.rep_note = next.internal.rep_note ?? `Rep moved timing from ${windowLabel(before.window)}.`;
      }
      // Brand facts changed: re-check them against this item's sources before applying.
      const factsChanged = next.title !== before.title || next.whats_coming !== before.whats_coming;
      if (factsChanged) {
        const check = await checkClaim(meter, next, next.source_ids.map((id) => work.sources[id]).filter(Boolean));
        next.claim_check = check;
        if (check.status === "unsupported") {
          note(`Rejected an edit to "${before.title}": the sources don't support it`);
          return `ERROR claim check failed, edit NOT applied: ${check.note}`;
        }
        note(`Claim check on "${next.title}": ${check.status}`);
      }
      work = { ...work, items: work.items.map((i, j) => (j === idx ? next : i)) };
      note(`Edited "${next.title}"`);
      return `OK updated ${u.item_id}${next.claim_check && factsChanged ? ` (claim check: ${next.claim_check.status}: ${next.claim_check.note})` : ""}`;
    }

    if (name === "remove_item") {
      const id = (raw as { item_id?: string }).item_id;
      const item = work.items.find((i) => i.id === id);
      if (!item) return `ERROR no item ${id}`;
      const items = work.items.filter((i) => i.id !== id);
      const stillUsed = new Set(items.flatMap((i) => i.source_ids));
      const sources = Object.fromEntries(Object.entries(work.sources).filter(([sid]) => stillUsed.has(sid)));
      work = { ...work, items, sources };
      note(`Removed "${item.title}"`);
      return `OK removed ${id}`;
    }

    if (name === "update_intro") {
      const intro = String((raw as { intro?: string }).intro ?? "").trim();
      if (!intro) return "ERROR empty intro";
      work = { ...work, intro };
      note("Rewrote the intro");
      return "OK intro updated";
    }

    if (name === "research_idea") {
      const idea = String((raw as { idea?: string }).idea ?? "").trim();
      if (!idea) return "ERROR empty idea";
      note(`Researching "${idea}"`);
      const context = work.items.map((i) => `- ${i.title} (${windowLabel(i.window)})`).join("\n");
      const worker = await researchIdea(meter, company, idea, today, context);
      if (worker.error) return `ERROR research failed: ${worker.error}`;
      const evidence = await extractEvidence(meter, [worker]);
      // Search results the researcher saw but did not quote, so the rep can see what was looked at.
      const quoted = new Set(evidence.map((e) => e.url));
      for (const h of worker.hits.filter((h) => !quoted.has(h.url)).slice(0, 6)) {
        checked.push({ url: h.url, publisher: domainOf(h.url), title: h.title, status: "searched", note: h.title });
      }
      const checkedText = () =>
        checked.length ? `\nPages looked at:\n${checked.map((c) => `- ${c.url} [${c.status}${c.status === "thrown_out" ? `: ${c.note}` : ""}]`).join("\n")}` : "";
      // Sources the plan builder already verified but did not use are also fair game.
      const inPlan = new Set(Object.keys(work.sources));
      const bank = (work.evidence_bank ?? []).filter((c) => !inPlan.has(c.source.id));
      if (!evidence.length && !bank.length) {
        note(`No sources found for "${idea}"`);
        return `NO_SUPPORT: research found no source for this idea. Researcher's notes: ${worker.notes.slice(0, 600)}${checkedText()}`;
      }
      if (evidence.length) note(`Checking ${evidence.length} new quote${evidence.length === 1 ? "" : "s"} against their pages`);
      const verified = evidence.length
        ? await verifyEvidence(
            evidence.map((e) => ({ url: e.url, quote: e.quote, published_date: e.published_date || null })),
            worker.docs,
            today,
          )
        : [];
      const cards: EvidenceCard[] = [];
      const failed: string[] = [];
      verified.forEach((v, i) => {
        if (v.ok) checked.push({ url: v.source.url, publisher: v.source.publisher, title: v.source.title, status: "verified", note: v.source.quote });
        else checked.push({ url: v.url, publisher: domainOf(v.url), title: null, status: "thrown_out", note: DROP_LABELS[v.reason] ?? v.reason });
        if (v.ok) {
          const e = evidence[i];
          cards.push({
            source: v.source,
            claim: e.claim,
            when: e.when_start ? (e.when_end && e.when_end !== e.when_start ? `${e.when_start} to ${e.when_end}` : e.when_start) : "unknown",
            timing_basis: e.timing_basis,
            timing_evidence: e.timing_evidence,
            channel: e.channel,
          });
        } else {
          const label = DROP_LABELS[v.reason] ?? v.reason;
          failed.push(`${new URL(v.url).hostname}: ${label}`);
          dropped.push({ reason: label, detail: v.detail, url: v.url });
        }
      });
      if (evidence.length) note(`${cards.length} new source${cards.length === 1 ? "" : "s"} verified, ${failed.length} thrown out`);
      if (!cards.length && !bank.length) return `NO_SUPPORT: ${evidence.length} possible sources found, but none passed the quote check (${failed.join("; ")}). Nothing can be added.${checkedText()}`;
      const pool = [...cards, ...bank.filter((b) => !cards.some((c) => c.source.id === b.source.id))];

      const draft = await draftIdeaItems(meter, work.company, idea, work.horizon, today, pool);
      const sourceMap = new Map(pool.map((c) => [c.source.id, c.source]));
      const { kept, dropped: droppedItems } = await finalizeItems(meter, draft.items.slice(0, 2), sourceMap, work.horizon, work.domain);
      for (const d of droppedItems) dropped.push({ reason: `candidate removed: ${d.reason}`, detail: d.title, url: "" });
      if (!kept.length) {
        note(`No source supports a dated item for "${idea}"`);
        return `NO_SUPPORT: no verified source supports a dated plan item for this idea${droppedItems.length ? ` (${droppedItems.map((d) => d.reason).join("; ")})` : ""}. ${cards.length} new sources and ${bank.length} saved sources were checked. Researcher's notes: ${worker.notes.slice(0, 400)}${checkedText()}`;
      }
      const lines = kept.map((item) => {
        const cid = `cand_${newItemId().slice(3)}`;
        const { id: _id, claim_check, ...rest } = item;
        candidates.set(cid, { id: cid, item: rest, sources: item.source_ids.map((s) => sourceMap.get(s)!), claim_check });
        return `${cid}: "${item.title}" | ${windowLabel(item.window)} | ${item.timing_basis} | claim check ${claim_check?.status}\n  whats_coming: ${item.whats_coming}\n  idea: ${item.idea}\n  sources: ${item.source_ids.map((s) => `${sourceMap.get(s)!.url} "${sourceMap.get(s)!.quote}"`).join(" | ")}`;
      });
      note(`Found ${kept.length} supported idea${kept.length === 1 ? "" : "s"}`);
      return `CANDIDATES (add with add_item if they fit the rep's request):\n${lines.join("\n")}${checkedText()}`;
    }

    if (name === "add_item") {
      const a = raw as { candidate_id?: string; title?: string; idea?: string; why_flowcode?: string };
      const cand = a.candidate_id ? candidates.get(a.candidate_id) : undefined;
      if (!cand) return `ERROR unknown candidate ${a.candidate_id}. Only candidates from research_idea in this turn can be added.`;
      const item: PlanItem = { ...structuredClone(cand.item), id: newItemId(), claim_check: cand.claim_check };
      if (a.idea) item.idea = a.idea.trim();
      if (a.why_flowcode) item.why_flowcode = a.why_flowcode.trim();
      if (a.title && a.title.trim() !== item.title) {
        item.title = a.title.trim();
        const check = await checkClaim(meter, item, cand.sources);
        if (check.status === "unsupported") return `ERROR the new title is not supported by the sources: ${check.note}`;
        item.claim_check = check;
      }
      const sources = { ...work.sources };
      for (const s of cand.sources) sources[s.id] = s;
      work = { ...work, items: [...work.items, item], sources };
      candidates.delete(cand.id);
      note(`Added "${item.title}" (${windowLabel(item.window)})`);
      return `OK added as ${item.id}`;
    }

    if (name === "undo_last_change") {
      if (!head!.parent) return "ERROR nothing to undo: this is the first version";
      const prev = await getVersion(slug, head!.parent);
      if (!prev) return "ERROR previous version not found";
      work = { ...structuredClone(prev.plan), share_token: head!.plan.share_token };
      kind = "undo";
      parent = head!.version;
      note(`Restored version ${prev.version}`);
      return `OK restored version ${prev.version} (${prev.summary})`;
    }
    return `ERROR unknown tool ${name}`;
  }

  let reply = "";
  for (let turn = 0; turn < 8; turn++) {
    const msg = await call(meter, { stage: "edit", system: SYSTEM, messages, tools: TOOLS, maxTokens: 8000 });
    const uses = msg.content.filter((b): b is Extract<BetaContentBlock, { type: "tool_use" }> => b.type === "tool_use");
    const text = msg.content
      .filter((b): b is Extract<BetaContentBlock, { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (!uses.length || msg.stop_reason !== "tool_use") {
      reply = text;
      break;
    }
    messages.push({ role: "assistant", content: msg.content });
    const results: BetaToolResultBlockParam[] = [];
    for (const u of uses) {
      let out: string;
      try {
        out = await runTool(u.name, u.input);
      } catch (e) {
        out = `ERROR ${(e as Error).message}`;
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: out, ...(out.startsWith("ERROR") ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
  }

  await setCandidates(slug, [...candidates.values()]);
  const changes = diffPlans(head.plan, work);
  let version: Version | null = null;
  if (changes.length) {
    work = { ...work, items: sortItems(work.items) };
    version = await saveVersion(slug, {
      parent,
      kind,
      request,
      summary: kind === "undo" ? `Undid version ${head.version}: ${head.summary}` : summarizeChanges(changes),
      changes,
      metrics: meter.done(),
      dropped,
      plan: work,
    });
  }
  return { reply: reply || (version ? version.summary : "No changes."), version, activity, metrics: version?.metrics ?? meter.done(), sources: checked };
}

/** Undo from the UI (no model call): copy the version before `fromVersion` forward. */
export async function undoVersion(slug: string, toVersion?: number): Promise<Version> {
  const head = await getHead(slug);
  if (!head) throw new Error("No plan.");
  const target = toVersion ?? head.parent;
  if (!target) throw new Error("Nothing to undo.");
  const prev = await getVersion(slug, target);
  if (!prev) throw new Error(`Version ${target} not found.`);
  const plan: Plan = { ...structuredClone(prev.plan), share_token: head.plan.share_token };
  const changes = diffPlans(head.plan, plan);
  return saveVersion(slug, {
    parent: head.version,
    kind: "undo",
    request: null,
    summary: toVersion ? `Restored version ${target}` : `Undid version ${head.version}: ${head.summary}`,
    changes,
    metrics: null,
    plan,
  });
}
