// Plain-code verification. No model. A source is kept only if its quote is on its page.
//
// Checks, in order: source allowed (not a social platform) -> page loads (our own fetch,
// else the page text Claude's web_fetch returned) -> quote found (normalized exact match,
// else approximate match >= threshold) -> not too old -> not a duplicate.

import { createHash } from "node:crypto";
import { parse } from "node-html-parser";
import { BLOCKED_SOURCE_DOMAINS, EVIDENCE_MAX_AGE_DAYS, MIN_QUOTE_WORDS, QUOTE_MATCH_THRESHOLD } from "./config";
import type { Source } from "../plan/types";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_src$)/;

export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const params = [...u.searchParams].filter(([k]) => !TRACKING.test(k));
    const query = new URLSearchParams(params).toString();
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const p = u.pathname.replace(/\/+$/, "") || "/";
    return `https://${host}${p}${query ? `?${query}` : ""}`;
  } catch {
    return raw.trim();
  }
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/ /g, " ")
    .replace(/…/g, "...")
    .replace(/[^a-z0-9$%' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sourceId(url: string, quote: string): string {
  return sha1(`${normalizeUrl(url)}|${normalizeText(quote)}`).slice(0, 10);
}

/** Smallest edit distance between the quote and any substring of the page (Sellers' algorithm). */
function substringDistance(q: string, p: string): number {
  const m = q.length;
  let prev = new Uint32Array(m + 1);
  let cur = new Uint32Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = m;
  for (let j = 1; j <= p.length; j++) {
    cur[0] = 0; // a match may start anywhere in the page
    const pc = p.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      let v = prev[i - 1] + (q.charCodeAt(i - 1) === pc ? 0 : 1);
      const del = prev[i] + 1;
      if (del < v) v = del;
      const ins = cur[i - 1] + 1;
      if (ins < v) v = ins;
      cur[i] = v;
    }
    if (cur[m] < best) best = cur[m];
    [prev, cur] = [cur, prev];
  }
  return best;
}

/** 0-100: 100 is an exact (normalized) match; 90 means about 1 character in 10 differs. */
export function quoteScore(quote: string, pageText: string): number {
  const q = normalizeText(quote);
  const p = normalizeText(pageText).slice(0, 400_000);
  if (!q || !p) return 0;
  if (p.includes(q)) return 100;
  return Math.max(0, Math.round((1 - substringDistance(q, p) / q.length) * 1000) / 10);
}

const DATE_PATTERNS = [
  /property=["'](?:article:published_time|og:published_time)["'][^>]*content=["']([^"']+)/i,
  /content=["']([^"']+)["'][^>]*property=["'](?:article:published_time|og:published_time)/i,
  /"datePublished"\s*:\s*"([^"]+)"/i,
  /name=["'](?:date|pubdate|publish-date|parsely-pub-date|sailthru\.date|dc\.date)["'][^>]*content=["']([^"']+)/i,
  /<time[^>]+datetime=["']([^"']+)/i,
];

export function parseDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function pageDate(html: string, url: string): string | null {
  for (const re of DATE_PATTERNS) {
    const m = html.match(re);
    const d = m && parseDate(m[1]);
    if (d) return d;
  }
  const m = url.match(/\/(20\d{2})\/(\d{1,2})\/(\d{1,2})\//);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}

function pageTitle(html: string): string | null {
  const m = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)/i) ?? html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return m ? m[1].trim().slice(0, 200) : null;
}

export function htmlToText(html: string): string {
  const root = parse(html);
  root.querySelectorAll("script, style, noscript, svg").forEach((n) => n.remove());
  return (root.querySelector("body") ?? root).textContent.replace(/\s+/g, " ").trim();
}

type Page = { ok: true; text: string; date: string | null; title: string | null } | { ok: false; reason: string };

async function fetchPage(url: string): Promise<Page> {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "en-US" },
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    if (r.status >= 400) return { ok: false, reason: `http_${r.status}` };
    const ctype = r.headers.get("content-type") ?? "";
    if (!ctype.includes("html") && !ctype.includes("text")) return { ok: false, reason: `non_html` };
    const html = await r.text();
    const text = htmlToText(html);
    if (text.length < 300) return { ok: false, reason: "empty_or_js_rendered" };
    return { ok: true, text, date: pageDate(html, r.url || url), title: pageTitle(html) };
  } catch (e) {
    return { ok: false, reason: `fetch_error:${(e as Error).name}` };
  }
}

export interface EvidenceIn {
  url: string;
  quote: string;
  published_date: string | null;
  title?: string | null;
}

export type Verified = { ok: true; source: Source } | { ok: false; url: string; quote: string; reason: string; detail: string };

export const DROP_LABELS: Record<string, string> = {
  blocked_domain: "social platform, can't be read",
  fetch_failed: "site blocked our fetch",
  quote_not_found: "quote not on the page",
  quote_too_short: "quote too short to check",
  stale: "too old to support a future date",
  duplicate: "duplicate",
};

/**
 * Verify every piece of evidence. `snapshots` maps url -> page text that Claude's web_fetch
 * returned during research (real page data), used when our own fetch is blocked.
 */
export async function verifyEvidence(items: EvidenceIn[], snapshots: Record<string, string>, today = new Date()): Promise<Verified[]> {
  const snap = new Map(Object.entries(snapshots).map(([u, t]) => [normalizeUrl(u), t]));
  const urls = [...new Set(items.map((i) => i.url))];
  const pages = new Map<string, Page>();
  // Fetch pages 6 at a time.
  for (let i = 0; i < urls.length; i += 6) {
    const batch = urls.slice(i, i + 6);
    const results = await Promise.all(
      batch.map((u) =>
        BLOCKED_SOURCE_DOMAINS.some((d) => domainOf(u) === d || domainOf(u).endsWith(`.${d}`))
          ? Promise.resolve<Page>({ ok: false, reason: "blocked_domain" })
          : fetchPage(u),
      ),
    );
    batch.forEach((u, j) => pages.set(u, results[j]));
  }

  const cutoff = new Date(today.getTime() - EVIDENCE_MAX_AGE_DAYS * 86400_000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const out: Verified[] = [];
  for (const e of items) {
    const fail = (reason: string, detail: string) => out.push({ ok: false, url: e.url, quote: e.quote, reason, detail });
    const page = pages.get(e.url)!;
    if (!page.ok && page.reason === "blocked_domain") {
      fail("blocked_domain", domainOf(e.url));
      continue;
    }
    if (normalizeText(e.quote).split(" ").length < MIN_QUOTE_WORDS) {
      fail("quote_too_short", e.quote);
      continue;
    }
    const snapshot = snap.get(normalizeUrl(e.url));
    let score = 0;
    let via: Source["verified_via"] | null = null;
    if (page.ok) {
      score = quoteScore(e.quote, page.text);
      via = "live_fetch";
    }
    // Live HTML can hide JS-rendered text; the tool snapshot is the rendered page.
    if (score < QUOTE_MATCH_THRESHOLD && snapshot) {
      const s2 = quoteScore(e.quote, snapshot);
      if (s2 > score) {
        score = s2;
        via = "tool_fetch_snapshot";
      }
    }
    if (!via) {
      fail("fetch_failed", page.ok ? "" : page.reason);
      continue;
    }
    if (score < QUOTE_MATCH_THRESHOLD) {
      fail("quote_not_found", `best match ${score}`);
      continue;
    }
    const date = (page.ok ? page.date : null) ?? parseDate(e.published_date);
    if (date && date < cutoff) {
      fail("stale", date);
      continue;
    }
    const id = sourceId(e.url, e.quote);
    if (seen.has(id)) {
      fail("duplicate", "");
      continue;
    }
    seen.add(id);
    out.push({
      ok: true,
      source: {
        id,
        url: e.url,
        publisher: domainOf(e.url),
        title: (page.ok ? page.title : null) ?? e.title ?? null,
        published_date: date,
        quote: e.quote,
        match_score: score,
        verified_via: via,
        checked_at: new Date().toISOString(),
      },
    });
  }
  return out;
}
