// The customer page calls this once when it is opened in a browser (not by link previewers).

import { getHead, logView, slugForToken } from "@/lib/plan/store";
import { deviceOf, isBot } from "@/lib/plan/http";

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ua = request.headers.get("user-agent") ?? "";
  if (isBot(ua)) return new Response(null, { status: 204 });
  const slug = await slugForToken(token);
  if (!slug) return new Response(null, { status: 404 });
  const head = await getHead(slug);
  await logView(slug, { at: new Date().toISOString(), version: head?.version ?? 0, device: deviceOf(ua) });
  return new Response(null, { status: 204 });
}
