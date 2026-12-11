// Shared helpers for the API routes: NDJSON streaming and the spend guard.

import { DAILY_CAP_USD } from "../agent/config";
import { spentToday } from "./store";

/** Stream NDJSON lines from an async job. The job gets a `send` function. */
export function ndjson(job: (send: (obj: unknown) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (obj: unknown) => {
        if (open) controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      };
      try {
        await job(send);
      } catch (e) {
        send({ type: "error", message: (e as Error).message });
      } finally {
        open = false;
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

/** Returns an error message if the site may not spend right now, else null. */
export async function spendBlocked(): Promise<string | null> {
  if (!process.env.ANTHROPIC_API_KEY) return "The Anthropic API key is not set on this deployment.";
  const spent = await spentToday();
  if (spent >= DAILY_CAP_USD) return `Today's spend cap ($${DAILY_CAP_USD}) is reached. Try again tomorrow.`;
  return null;
}

export const VALID_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,&'’\-:/]{1,79}$/u;

export function deviceOf(ua: string): string {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Linux/i.test(ua)) return "Linux";
  return "Browser";
}

// Link previewers (Slack, iMessage, email scanners) fetch the page without a person.
export const isBot = (ua: string) => /bot|crawler|spider|preview|slack|facebookexternalhit|whatsapp|telegram|discord|skype|linkedin|headless/i.test(ua);
