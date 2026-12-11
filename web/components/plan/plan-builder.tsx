"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

export function PlanBuilder() {
  const router = useRouter();
  const [company, setCompany] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function build(e: React.FormEvent) {
    e.preventDefault();
    if (!company.trim() || busy) return;
    setBusy(true);
    setError(null);
    setLog([]);
    try {
      const res = await fetch("/api/plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ company }) });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "progress") setLog((l) => [...l, ev.message]);
          else if (ev.type === "error") throw new Error(ev.message);
          else if (ev.type === "done") router.push(`/plans/${ev.slug}`);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border p-4">
      <form onSubmit={build} className="flex flex-col gap-2 sm:flex-row">
        <input
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          placeholder="Brand name or website"
          disabled={busy}
          className="h-10 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <button type="submit" disabled={busy || !company.trim()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-medium text-background disabled:opacity-40">
          {busy && <Loader2 className="size-4 animate-spin" />} Build a plan
        </button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">About 2–3 minutes and about $1 per brand. Rebuilding an existing plan keeps its customer link.</p>
      {log.length > 0 && (
        <ol className="mt-3 space-y-1 text-sm text-muted-foreground">
          {log.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ol>
      )}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </div>
  );
}
