// POST { company } builds a plan and streams progress as NDJSON. GET lists plans.

import { generatePlan, slugify } from "@/lib/agent/generate";
import { acquireLock, addSpend, getHead, listPlanSlugs, releaseLock } from "@/lib/plan/store";
import { ndjson, spendBlocked, VALID_NAME } from "@/lib/plan/http";

export const maxDuration = 300;

export async function GET() {
  const slugs = await listPlanSlugs();
  const heads = await Promise.all(slugs.map((s) => getHead(s)));
  return Response.json(
    heads
      .filter((h) => !!h)
      .map((h) => ({ slug: h.plan.slug, company: h.plan.company, version: h.version, items: h.plan.items.length, updated_at: h.created_at })),
  );
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const company = String(body?.company ?? "").trim();
  if (!VALID_NAME.test(company)) return Response.json({ error: "Enter a brand name or website (2–80 characters)." }, { status: 400 });
  const blocked = await spendBlocked();
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  const slug = slugify(company);
  if (!slug) return Response.json({ error: "Enter a brand name." }, { status: 400 });
  if (!(await acquireLock(slug))) return Response.json({ error: "This plan is already being built or edited. Try again in a minute." }, { status: 429 });

  return ndjson(async (send) => {
    try {
      const { version } = await generatePlan(company, (e) => send({ type: "progress", ...e }), { reuseResearch: body?.reuse_research === true });
      await addSpend(version.metrics?.cost_usd ?? 0);
      send({ type: "done", slug: version.plan.slug, version: version.version, metrics: version.metrics });
    } finally {
      await releaseLock(slug);
    }
  });
}
