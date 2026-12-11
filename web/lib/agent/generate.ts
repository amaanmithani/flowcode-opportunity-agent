// Build a plan for a company from scratch:
//   resolve -> 4 forward-looking research workers in parallel -> extract -> verify quotes in code
//   -> draft the plan (Opus) -> enforce rules in code + claim check -> save version 1.
// If the first project already researched this company, its verified facts join the evidence
// (they are re-checked on their pages too).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { call, callParsed, Meter, textOf, webTools } from "./llm";
import { ANGLES, extractEvidence, researchAngle, type Company, type Evidence } from "./research";
import { verifyEvidence, DROP_LABELS } from "./verify";
import { draftPlan, finalizeItems, type EvidenceCard } from "./planner";
import { horizonFrom, sortItems } from "../plan/util";
import { newShareToken } from "../plan/ids";
import { getHead, saveVersion } from "../plan/store";
import type { Plan, Source, Version } from "../plan/types";
import { MAX_ITEMS, TOPUP_ANGLES, TOPUP_BELOW, TOPUP_MAX_FIRST_PASS_MS } from "./config";

type Dropped = { reason: string; detail: string; url: string };

export type Progress = (e: { stage: string; message: string; detail?: unknown }) => void;

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\.(com|net|org|co|io)(\/.*)?$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

// ---------- seed from the first project's brief, if there is one ----------
interface BriefSignal {
  claim: string;
  url: string;
  quote: string;
  published_date: string | null;
  channel: string;
  verified: boolean;
}
interface Brief {
  resolution: { official_name: string; domain: string; newsroom_url: string | null; sub_brands: string[] };
  signals: BriefSignal[];
}

function loadBrief(slug: string): Brief | null {
  const file = path.join(process.cwd(), "data", "briefs", `${slug}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as Brief;
}

// ---------- resolve a company we have not seen ----------
const ResolveSchema = z.object({
  official_name: z.string(),
  domain: z.string(),
  newsroom_url: z.string().describe("empty if unknown"),
  sub_brands: z.array(z.string()),
});

async function resolveCompany(meter: Meter, input: string): Promise<Company> {
  const msg = await call(meter, {
    stage: "research",
    system: "You identify companies for a research pipeline. Be brief and factual.",
    messages: [
      {
        role: "user",
        content: `Identify the company "${input}": its official name, main website domain, newsroom or press page URL, and its 10 biggest consumer brands. Search once or twice if needed.`,
      },
    ],
    tools: webTools(2, 0),
    maxTokens: 3000,
  });
  const r = await callParsed(meter, { stage: "extract", system: "Extract the company details from the notes. Domain without https or www.", messages: [{ role: "user", content: textOf(msg.allContent) }], maxTokens: 2000 }, ResolveSchema);
  return { name: r.official_name, domain: r.domain.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""), newsroom: r.newsroom_url || null, sub_brands: r.sub_brands };
}

function whenOf(e: Evidence): string {
  if (!e.when_start) return "unknown";
  return e.when_end && e.when_end !== e.when_start ? `${e.when_start} to ${e.when_end}` : e.when_start;
}

async function research(meter: Meter, input: string, slug: string, brief: Brief | null, today: Date, progress: Progress) {
  progress({ stage: "resolve", message: brief ? `Using the company profile from the earlier brief` : `Identifying ${input}` });
  const company: Company = brief
    ? { name: brief.resolution.official_name, domain: brief.resolution.domain, newsroom: brief.resolution.newsroom_url, sub_brands: brief.resolution.sub_brands }
    : await resolveCompany(meter, input);

  progress({ stage: "research", message: `Researching the next 12 months: ${ANGLES.map((a) => a.label.toLowerCase()).join(", ")}` });
  const y = today.getUTCFullYear();
  const cards: EvidenceCard[] = [];
  const dropped: Dropped[] = [];
  const perAngle: Record<string, number> = Object.fromEntries(ANGLES.map((a) => [a.id, 0]));
  const seen = new Set<string>();

  // One research wave: run the workers, extract evidence, verify every quote, keep what passes.
  const wave = async (angles: typeof ANGLES, extra: string, withSeeds: boolean) => {
    const workers = await Promise.all(
      angles.map(async (a) => {
        const r = await researchAngle(meter, company, a.brief(company, y), a.id, today, undefined, undefined, extra);
        progress({ stage: "research", message: `${a.label}: done${r.error ? ` (error: ${r.error.slice(0, 60)})` : ""}` });
        return r;
      }),
    );

    progress({ stage: "extract", message: "Turning research notes into evidence" });
    const evidence = (await extractEvidence(meter, workers)).filter((e) => {
      const k = `${e.url}|${e.quote.slice(0, 60)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const seeds = withSeeds ? (brief?.signals ?? []).filter((s) => s.verified) : [];

    progress({ stage: "verify", message: `Checking ${evidence.length + seeds.length} quotes against their pages` });
    const snapshots = Object.assign({}, ...workers.map((w) => w.docs)) as Record<string, string>;
    const all = [
      ...evidence.map((e) => ({ url: e.url, quote: e.quote, published_date: e.published_date || null })),
      ...seeds.map((s) => ({ url: s.url, quote: s.quote, published_date: s.published_date })),
    ];
    const verified = await verifyEvidence(all, snapshots, today);

    verified.forEach((v, i) => {
      if (!v.ok) {
        dropped.push({ reason: DROP_LABELS[v.reason] ?? v.reason, detail: v.detail, url: v.url });
        return;
      }
      if (i < evidence.length) {
        const e = evidence[i];
        perAngle[e.angle] = (perAngle[e.angle] ?? 0) + 1;
        cards.push({ source: v.source, claim: e.claim, when: whenOf(e), timing_basis: e.timing_basis, timing_evidence: e.timing_evidence, channel: e.channel });
      } else {
        const s = seeds[i - evidence.length];
        cards.push({ source: v.source, claim: s.claim, when: "unknown", timing_basis: "current", timing_evidence: "Live now (from the earlier brief); counts as last-year evidence for the next run.", channel: s.channel });
      }
    });
  };

  const started = Date.now();
  await wave(ANGLES, "", true);
  progress({ stage: "verify", message: `${cards.length} sources verified, ${dropped.length} thrown out` });

  // A brand we have never researched can come back thin: aggregator pages that reword facts,
  // newswires that block our fetch. Give the weakest angles one more pass that knows what
  // failed, instead of lowering the bar on what counts as verified.
  // Skipped when the first pass ran long: the request has a hard 300s limit on Vercel and the
  // planning step still needs about a minute after research.
  if (!brief && cards.length < TOPUP_BELOW && Date.now() - started < TOPUP_MAX_FIRST_PASS_MS) {
    const weakest = [...ANGLES].sort((a, b) => perAngle[a.id] - perAngle[b.id]).slice(0, TOPUP_ANGLES);
    const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
    const blocked = [...new Set(dropped.filter((d) => d.reason === DROP_LABELS.fetch_failed).map((d) => host(d.url)))];
    const reworded = [...new Set(dropped.filter((d) => d.reason === DROP_LABELS.quote_not_found).map((d) => d.url))];
    const extra = [
      "This is a second pass. The first pass found too little that could be checked.",
      cards.length ? `Already verified (don't repeat):\n${cards.map((c) => `- ${c.claim}`).join("\n")}` : "",
      blocked.length ? `Our checker can't open these sites, so find the same news elsewhere: ${blocked.join(", ")}` : "",
      reworded.length ? `Quotes from these pages didn't match the page text. Don't use them:\n${reworded.map((u) => `- ${u}`).join("\n")}` : "",
      "Try different searches than the obvious ones: sub-brands, trade press and the brand's own newsroom.",
    ].filter(Boolean).join("\n\n");
    progress({ stage: "research", message: `Only ${cards.length} verified so far. Digging deeper: ${weakest.map((a) => a.label.toLowerCase()).join(", ")}` });
    const before = cards.length;
    await wave(weakest, extra, false);
    progress({ stage: "verify", message: `Second pass: ${cards.length - before} more verified (${cards.length} total)` });
  }
  return { company, cards, dropped };
}

// Local development only: keep the verified evidence so a retry of the planning step does not
// pay for research again. Never used on Vercel (read-only file system, and plans must be fresh).
const CACHE_DIR = path.join(process.cwd(), ".data", "research-cache");
type Cached = { company: Company; cards: EvidenceCard[]; dropped: { reason: string; detail: string; url: string }[]; metrics: unknown };

export async function generatePlan(
  input: string,
  progress: Progress,
  opts: { reuseResearch?: boolean } = {},
  today = new Date(),
): Promise<{ version: Version; dropped: { reason: string; detail: string; url: string }[] }> {
  const meter = new Meter();
  const slug = slugify(input);
  const brief = loadBrief(slug);
  const horizon = horizonFrom(today);

  const cacheFile = path.join(CACHE_DIR, `${slug}.json`);
  let company: Company;
  let cards: EvidenceCard[];
  let dropped: { reason: string; detail: string; url: string }[];
  if (opts.reuseResearch && !process.env.VERCEL && existsSync(cacheFile)) {
    const c = JSON.parse(readFileSync(cacheFile, "utf8")) as Cached;
    ({ company, cards, dropped } = c);
    progress({ stage: "research", message: `Reusing saved research: ${cards.length} verified sources (no research cost)` });
  } else {
    ({ company, cards, dropped } = await research(meter, input, slug, brief, today, progress));
    if (!process.env.VERCEL) {
      mkdirSync(CACHE_DIR, { recursive: true });
      writeFileSync(cacheFile, JSON.stringify({ company, cards, dropped, metrics: meter.done() } satisfies Cached, null, 2));
    }
  }
  if (!cards.length) throw new Error("No source passed the quote check, so there is nothing to plan from.");

  progress({ stage: "plan", message: "Drafting the plan" });
  const draft = await draftPlan(meter, company.name, horizon, today, cards);
  const sourceMap = new Map(cards.map((c) => [c.source.id, c.source]));

  progress({ stage: "check", message: `Checking ${draft.items.length} items against their sources` });
  const { kept, dropped: droppedItems } = await finalizeItems(meter, draft.items.slice(0, MAX_ITEMS + 2), sourceMap, horizon, company.domain);
  for (const d of droppedItems) dropped.push({ reason: `plan item removed: ${d.reason}`, detail: d.title, url: "" });

  // Keep the strongest by score, then show them in date order.
  const items = sortItems([...kept].sort((a, b) => b.internal.score - a.internal.score).slice(0, MAX_ITEMS));
  const used = new Set(items.flatMap((i) => i.source_ids));
  const sources: Record<string, Source> = {};
  for (const id of used) sources[id] = sourceMap.get(id)!;

  // Rebuilding an existing plan keeps its share link, so the customer's link keeps working.
  const existing = await getHead(slug);
  const evidence_bank = cards.filter((c) => !used.has(c.source.id));
  const plan: Plan = { slug, company: company.name, domain: company.domain, share_token: existing?.plan.share_token ?? newShareToken(), horizon, intro: draft.intro.trim(), items, sources, evidence_bank };
  const metrics = meter.done();
  const version = await saveVersion(slug, {
    parent: existing?.version ?? null,
    dropped,
    kind: "create",
    request: `Build a plan for ${input}`,
    summary: `Plan created: ${items.length} items from ${cards.length} verified sources`,
    changes: items.map((i) => ({ op: "add" as const, item_id: i.id, item_title: i.title, fields: [] })),
    metrics,
    plan,
  });
  progress({ stage: "done", message: `Saved version ${version.version}: ${items.length} items, ${(metrics.ms / 1000).toFixed(0)}s, $${metrics.cost_usd.toFixed(2)}`, detail: { slug } });
  return { version, dropped };
}
