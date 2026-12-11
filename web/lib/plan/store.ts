// Where plans live. Upstash Redis when its env vars are set (Vercel, or local with the same
// env), otherwise JSON files under web/.data (local only). Both expose the same functions.
//
// Layout: every version is stored whole, so undo is "copy version N forward" and the
// customer page always reads the head.

import { promises as fs } from "node:fs";
import path from "node:path";
import { Redis } from "@upstash/redis";
import type { Candidate, ChatMessage, Version, View } from "./types";
import hersheySeed from "@/data/seeds/hershey.json";

const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;

export const STORE_KIND = redis ? "redis" : "file";

const k = {
  head: (s: string) => `plan:${s}:head`,
  version: (s: string, n: number) => `plan:${s}:v:${n}`,
  chat: (s: string) => `plan:${s}:chat`,
  views: (s: string) => `plan:${s}:views`,
  lock: (s: string) => `plan:${s}:lock`,
  candidates: (s: string) => `plan:${s}:candidates`,
  token: (t: string) => `share:${t}`,
  plans: "plans",
  spend: (day: string) => `spend:${day}`,
};

// ---------- seed: a fresh Redis starts with the curated Hershey plan (version 1) ----------
// Only writes when the plan does not exist yet, so live edits are never overwritten.
const SEEDS = [hersheySeed as unknown as { slug: string; version: Version; candidates: Candidate[] }];
let seeded: Promise<void> | null = null;

function ensureSeeded(): Promise<void> {
  if (!redis) return Promise.resolve();
  seeded ??= (async () => {
    for (const seed of SEEDS) {
      if (await redis.exists(k.head(seed.slug))) continue;
      // Write the version first and the head last, so readers never see a head with no version.
      await redis.set(k.version(seed.slug, 1), seed.version, { nx: true });
      await redis.sadd(k.plans, seed.slug);
      await redis.set(k.token(seed.version.plan.share_token), seed.slug);
      if (seed.candidates.length) await redis.set(k.candidates(seed.slug), seed.candidates, { ex: 60 * 60 * 24 * 7 });
      await redis.set(k.head(seed.slug), 1, { nx: true });
    }
  })().catch((e) => {
    seeded = null;
    throw e;
  });
  return seeded;
}

// ---------- file backend (local dev without Redis) ----------
const DIR = path.join(process.cwd(), ".data");

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path.join(DIR, file), "utf8")) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(file: string, value: unknown) {
  const full = path.join(DIR, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, JSON.stringify(value, null, 2));
}

// ---------- versions ----------
export async function headNumber(slug: string): Promise<number> {
  if (redis) {
    await ensureSeeded();
    return Number((await redis.get<number>(k.head(slug))) ?? 0);
  }
  return readJson<number>(`${slug}/head.json`, 0);
}

export async function getVersion(slug: string, n: number): Promise<Version | null> {
  if (n < 1) return null;
  if (redis) return (await redis.get<Version>(k.version(slug, n))) ?? null;
  return readJson<Version | null>(`${slug}/v${n}.json`, null);
}

export async function getHead(slug: string): Promise<Version | null> {
  return getVersion(slug, await headNumber(slug));
}

export type VersionSummary = Omit<Version, "plan">;

export async function listVersions(slug: string): Promise<VersionSummary[]> {
  const head = await headNumber(slug);
  const nums = Array.from({ length: head }, (_, i) => head - i);
  let versions: (Version | null)[];
  if (redis && nums.length) versions = await redis.mget<(Version | null)[]>(...nums.map((n) => k.version(slug, n)));
  else versions = await Promise.all(nums.map((n) => getVersion(slug, n)));
  return versions.filter((v): v is Version => !!v).map(({ plan: _plan, ...rest }) => rest);
}

/** Append a version. The caller holds the plan lock, so numbers cannot collide. */
export async function saveVersion(slug: string, v: Omit<Version, "version" | "created_at">): Promise<Version> {
  const n = (await headNumber(slug)) + 1;
  const full: Version = { ...v, version: n, created_at: new Date().toISOString() };
  if (redis) {
    await redis.set(k.version(slug, n), full);
    await redis.set(k.head(slug), n);
    await redis.sadd(k.plans, slug);
    await redis.set(k.token(full.plan.share_token), slug);
  } else {
    await writeJson(`${slug}/v${n}.json`, full);
    await writeJson(`${slug}/head.json`, n);
    const tokens = await readJson<Record<string, string>>("tokens.json", {});
    tokens[full.plan.share_token] = slug;
    await writeJson("tokens.json", tokens);
  }
  return full;
}

export async function listPlanSlugs(): Promise<string[]> {
  if (redis) {
    await ensureSeeded();
    return (await redis.smembers(k.plans)).sort();
  }
  try {
    const entries = await fs.readdir(DIR, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

export async function slugForToken(t: string): Promise<string | null> {
  if (redis) {
    await ensureSeeded();
    return (await redis.get<string>(k.token(t))) ?? null;
  }
  return (await readJson<Record<string, string>>("tokens.json", {}))[t] ?? null;
}

// ---------- chat ----------
export async function getChat(slug: string): Promise<ChatMessage[]> {
  if (redis) return (await redis.lrange<ChatMessage>(k.chat(slug), 0, -1)) ?? [];
  return readJson<ChatMessage[]>(`${slug}/chat.json`, []);
}

export async function appendChat(slug: string, ...msgs: ChatMessage[]) {
  if (!msgs.length) return;
  if (redis) {
    await redis.rpush(k.chat(slug), ...msgs);
    return;
  }
  const chat = await getChat(slug);
  await writeJson(`${slug}/chat.json`, [...chat, ...msgs]);
}

export async function clearChat(slug: string) {
  if (redis) await redis.del(k.chat(slug));
  else await writeJson(`${slug}/chat.json`, []);
}

// ---------- researched candidates waiting for the rep's yes ----------
export async function getCandidates(slug: string): Promise<Candidate[]> {
  if (redis) return (await redis.get<Candidate[]>(k.candidates(slug))) ?? [];
  return readJson<Candidate[]>(`${slug}/candidates.json`, []);
}

export async function setCandidates(slug: string, list: Candidate[]) {
  if (redis) await redis.set(k.candidates(slug), list, { ex: 60 * 60 * 24 });
  else await writeJson(`${slug}/candidates.json`, list);
}

// ---------- link opens ----------
export async function logView(slug: string, view: View) {
  if (redis) {
    await redis.lpush(k.views(slug), view);
    await redis.ltrim(k.views(slug), 0, 499);
    return;
  }
  const views = await getViews(slug);
  await writeJson(`${slug}/views.json`, [view, ...views].slice(0, 500));
}

export async function getViews(slug: string): Promise<View[]> {
  if (redis) return (await redis.lrange<View>(k.views(slug), 0, -1)) ?? [];
  return readJson<View[]>(`${slug}/views.json`, []);
}

// ---------- one writer at a time per plan ----------
const localLocks = new Set<string>();

export async function acquireLock(slug: string, seconds = 300): Promise<boolean> {
  if (redis) return (await redis.set(k.lock(slug), "1", { nx: true, ex: seconds })) === "OK";
  if (localLocks.has(slug)) return false;
  localLocks.add(slug);
  return true;
}

export async function releaseLock(slug: string) {
  if (redis) await redis.del(k.lock(slug));
  else localLocks.delete(slug);
}

// ---------- daily spend guard (the site has no login, so cap what it can spend) ----------
const today = () => new Date().toISOString().slice(0, 10);

export async function spentToday(): Promise<number> {
  if (redis) return Number((await redis.get<number>(k.spend(today()))) ?? 0);
  return readJson<number>(`spend-${today()}.json`, 0);
}

export async function addSpend(usd: number) {
  if (!usd) return;
  if (redis) {
    await redis.incrbyfloat(k.spend(today()), usd);
    await redis.expire(k.spend(today()), 60 * 60 * 48);
    return;
  }
  await writeJson(`spend-${today()}.json`, (await spentToday()) + usd);
}
