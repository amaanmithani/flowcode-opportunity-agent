// POST {} undoes the latest change; POST { to_version } restores an earlier version.
// Either way a new version is written, so history is never lost.

import { undoVersion } from "@/lib/agent/editor";
import { acquireLock, appendChat, releaseLock } from "@/lib/plan/store";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => ({}));
  const to = body?.to_version ? Number(body.to_version) : undefined;
  if (!(await acquireLock(slug, 30))) return Response.json({ error: "Another change is in progress." }, { status: 429 });
  try {
    const v = await undoVersion(slug, to);
    await appendChat(slug, { role: "agent", text: v.summary, at: v.created_at, version: v.version, activity: ["Undo (no model call)"] });
    return Response.json({ version: v.version, summary: v.summary });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  } finally {
    await releaseLock(slug);
  }
}
