"use client";

// Two small jobs on the customer page:
// 1. Record that the link was opened (once per page load, by a real browser).
// 2. Keep the page in step with the plan: if the rep saves a change, refresh.

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export function ShareLive({ token, version, record }: { token: string; version: number; record: boolean }) {
  const router = useRouter();
  const sent = useRef(false);

  useEffect(() => {
    if (!record || sent.current) return;
    sent.current = true;
    fetch(`/api/views/${token}`, { method: "POST", keepalive: true }).catch(() => {});
  }, [token, record]);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/share/${token}`, { cache: "no-store" });
        const j = (await r.json()) as { version?: number };
        if (!stop && j.version && j.version !== version) router.refresh();
      } catch {
        /* offline: try again next tick */
      }
    };
    const id = setInterval(tick, 8000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [token, version, router]);

  return null;
}

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="print:hidden inline-flex h-9 items-center rounded-lg border px-3 text-sm font-medium hover:bg-muted"
    >
      Save as PDF
    </button>
  );
}
