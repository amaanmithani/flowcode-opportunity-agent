// POST { message }: the rep asks for a change. Streams what the agent is doing, then the result.

import { runEdit } from "@/lib/agent/editor";
import { acquireLock, addSpend, appendChat, getChat, getHead, releaseLock } from "@/lib/plan/store";
import { ndjson, spendBlocked } from "@/lib/plan/http";

export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => null);
  const message = String(body?.message ?? "").trim().slice(0, 2000);
  if (!message) return Response.json({ error: "Type a request." }, { status: 400 });
  if (!(await getHead(slug))) return Response.json({ error: "No plan for this company yet." }, { status: 404 });
  const blocked = await spendBlocked();
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  if (!(await acquireLock(slug))) return Response.json({ error: "Another change is in progress. Try again in a moment." }, { status: 429 });

  return ndjson(async (send) => {
    try {
      const history = await getChat(slug);
      const at = new Date().toISOString();
      const result = await runEdit(slug, message, history, (e) => send(e));
      await addSpend(result.metrics.cost_usd);
      await appendChat(
        slug,
        { role: "rep", text: message, at, version: null },
        { role: "agent", text: result.reply, at: new Date().toISOString(), version: result.version?.version ?? null, activity: result.activity, metrics: { ms: result.metrics.ms, cost_usd: result.metrics.cost_usd, web_searches: result.metrics.web_searches }, sources: result.sources },
      );
      send({
        type: "done",
        reply: result.reply,
        version: result.version ? { version: result.version.version, summary: result.version.summary, changes: result.version.changes } : null,
        metrics: result.metrics,
      });
    } finally {
      await releaseLock(slug);
    }
  });
}
