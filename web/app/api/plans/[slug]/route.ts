// GET the rep's view of a plan: head version, history, chat and link opens.

import { getChat, getHead, getViews, listVersions, STORE_KIND } from "@/lib/plan/store";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const head = await getHead(slug);
  if (!head) return Response.json({ error: "No plan for this company yet." }, { status: 404 });
  const [versions, chat, views] = await Promise.all([listVersions(slug), getChat(slug), getViews(slug)]);
  return Response.json({ head, versions, chat, views, store: STORE_KIND }, { headers: { "Cache-Control": "no-store" } });
}
