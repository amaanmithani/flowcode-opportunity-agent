// Thin wrapper over the Anthropic SDK: one place for refusal fallbacks, pause_turn handling,
// and cost/time metering. Every call is metered so each plan and edit reports real numbers.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { BetaContentBlock, BetaMessage, BetaMessageParam, BetaToolUnion } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { EFFORT, FALLBACK_BETA, FALLBACK_MODELS, MODELS, PRICES, WEB_SEARCH_USD } from "./config";
import type { Metrics } from "../plan/types";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  // Reads ANTHROPIC_API_KEY from the environment.
  client ??= new Anthropic({ maxRetries: 3 });
  return client;
}

export class Refused extends Error {}

export type Stage = keyof typeof MODELS;

export class Meter {
  private started = Date.now();
  m: Metrics = { ms: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0, web_searches: 0, web_fetches: 0, calls: 0, by_stage: {} };

  add(stage: string, msg: BetaMessage, ms: number) {
    const u = msg.usage;
    const price = PRICES[msg.model] ?? PRICES[MODELS.plan];
    const input = u.input_tokens ?? 0;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    const searches = u.server_tool_use?.web_search_requests ?? 0;
    const fetches = u.server_tool_use?.web_fetch_requests ?? 0;
    const cost =
      (input * price.input + cacheWrite * price.input * 1.25 + cacheRead * price.cacheRead + u.output_tokens * price.output) / 1e6 +
      searches * WEB_SEARCH_USD;
    this.m.cost_usd += cost;
    this.m.input_tokens += input + cacheRead + cacheWrite;
    this.m.output_tokens += u.output_tokens;
    this.m.web_searches += searches;
    this.m.web_fetches += fetches;
    this.m.calls += 1;
    const s = (this.m.by_stage![stage] ??= { cost_usd: 0, ms: 0, calls: 0 });
    s.cost_usd += cost;
    s.ms += ms;
    s.calls += 1;
  }

  /** Merge another meter (e.g. a research sub-run) into this one. */
  merge(other: Meter) {
    const o = other.m;
    for (const key of ["cost_usd", "input_tokens", "output_tokens", "web_searches", "web_fetches", "calls"] as const) this.m[key] += o[key];
    for (const [stage, v] of Object.entries(o.by_stage ?? {})) {
      const s = (this.m.by_stage![stage] ??= { cost_usd: 0, ms: 0, calls: 0 });
      s.cost_usd += v.cost_usd;
      s.ms += v.ms;
      s.calls += v.calls;
    }
  }

  done(): Metrics {
    const round = (x: number) => Math.round(x * 10000) / 10000;
    const by: Metrics["by_stage"] = {};
    for (const [k, v] of Object.entries(this.m.by_stage ?? {})) by[k] = { cost_usd: round(v.cost_usd), ms: v.ms, calls: v.calls };
    return { ...this.m, ms: Date.now() - this.started, cost_usd: round(this.m.cost_usd), by_stage: by };
  }
}

export interface CallArgs {
  stage: Stage;
  system: string | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }[];
  messages: BetaMessageParam[];
  tools?: BetaToolUnion[];
  maxTokens?: number;
}

/**
 * One model call, resumed through pause_turn so long server-tool turns finish.
 * Returns the final message with every content block from all resumed turns.
 */
export async function call(meter: Meter, a: CallArgs): Promise<BetaMessage & { allContent: BetaContentBlock[] }> {
  const model = MODELS[a.stage];
  const messages = [...a.messages];
  const allContent: BetaContentBlock[] = [];
  for (let turn = 0; turn < 6; turn++) {
    const t0 = Date.now();
    const msg = await anthropic().beta.messages.create({
      model,
      max_tokens: a.maxTokens ?? 16000,
      system: a.system,
      messages,
      ...(a.tools ? { tools: a.tools } : {}),
      output_config: { effort: EFFORT[a.stage] },
      ...(FALLBACK_MODELS.has(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    });
    meter.add(a.stage, msg, Date.now() - t0);
    allContent.push(...msg.content);
    if (msg.stop_reason === "refusal") throw new Refused(`${a.stage}: ${msg.stop_details?.explanation ?? "declined"}`);
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    return Object.assign(msg, { allContent });
  }
  throw new Error(`${a.stage}: too many paused turns`);
}

/**
 * A structured-output call: the response is parsed and validated against a zod schema.
 */
export async function callParsed<S extends z.ZodType>(meter: Meter, a: Omit<CallArgs, "tools">, schema: S): Promise<z.infer<S>> {
  const model = MODELS[a.stage];
  const t0 = Date.now();
  const msg = await anthropic().beta.messages.parse({
    model,
    max_tokens: a.maxTokens ?? 16000,
    system: a.system,
    messages: a.messages,
    output_config: { effort: EFFORT[a.stage], format: betaZodOutputFormat(schema) },
    ...(FALLBACK_MODELS.has(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
  });
  meter.add(a.stage, msg, Date.now() - t0);
  if (msg.stop_reason === "refusal") throw new Refused(`${a.stage}: ${msg.stop_details?.explanation ?? "declined"}`);
  if (msg.parsed_output == null) throw new Error(`${a.stage}: output did not match the schema (stop: ${msg.stop_reason})`);
  return msg.parsed_output as z.infer<S>;
}

export function webTools(searches: number, fetches: number, maxContentTokens = 5000): BetaToolUnion[] {
  // Basic web tools: the dynamic-filtering versions failed in our first project's runs.
  // The API rejects max_uses of 0, so a tool with no budget is left out entirely.
  const tools: BetaToolUnion[] = [];
  if (searches > 0) tools.push({ type: "web_search_20250305", name: "web_search", max_uses: searches });
  if (fetches > 0) tools.push({ type: "web_fetch_20250910", name: "web_fetch", max_uses: fetches, max_content_tokens: maxContentTokens });
  return tools;
}

export function textOf(content: BetaContentBlock[]): string {
  return content
    .filter((b): b is Extract<BetaContentBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/** What the server tools actually returned: real page data, not model output. */
export function collectSources(content: BetaContentBlock[]) {
  const hits: { url: string; title: string; page_age: string | null }[] = [];
  const docs: Record<string, string> = {};
  for (const b of content) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const r of b.content) if (r.type === "web_search_result") hits.push({ url: r.url, title: r.title, page_age: r.page_age ?? null });
    } else if (b.type === "web_fetch_tool_result" && b.content.type === "web_fetch_result") {
      const src = b.content.content.source;
      if (src.type === "text" && typeof src.data === "string") docs[b.content.url] = src.data;
    }
  }
  return { hits, docs };
}
