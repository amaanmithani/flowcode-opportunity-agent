// GET the current version number behind a share link, so an open customer page can refresh
// itself when the rep changes the plan.

import { headNumber, slugForToken } from "@/lib/plan/store";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const slug = await slugForToken(token);
  if (!slug) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ version: await headNumber(slug) }, { headers: { "Cache-Control": "no-store" } });
}
