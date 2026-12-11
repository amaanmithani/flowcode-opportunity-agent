"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, History, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { cn } from "cn";
import type { Change, Version } from "@/lib/plan/types";
import { groupLabel, windowLabel } from "@/lib/plan/util";
import { ChatPanel } from "./chat-panel";
import { ItemCard } from "./item-card";
import { SharePanel } from "./share-panel";
import { YearTimeline } from "./year-timeline";
import type { WorkspaceData } from "./types";

function fmtMetrics(m: Version["metrics"]) {
  if (!m) return "no model call";
  return `${(m.ms / 1000).toFixed(1)}s · $${m.cost_usd.toFixed(3)}`;
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function Workspace({ slug }: { slug: string }) {
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/plans/${slug}`, { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) setError(j.error ?? "Could not load the plan.");
    else setData(j as WorkspaceData);
  }, [slug]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // Pick up link opens (and changes from another tab) without a reload.
    const id = setInterval(load, 10000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  async function undo(to?: number) {
    setUndoing(true);
    try {
      const r = await fetch(`/api/plans/${slug}/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(to ? { to_version: to } : {}),
      });
      const j = await r.json();
      if (!r.ok) setError(j.error);
      await load();
    } finally {
      setUndoing(false);
    }
  }

  const head = data?.head;
  const changesById = useMemo(() => {
    const m = new Map<string, Change>();
    if (head && head.kind !== "create") for (const c of head.changes) if (c.item_id) m.set(c.item_id, c);
    return m;
  }, [head]);

  if (error && !data) return <p className="p-6 text-sm text-muted-foreground">{error}</p>;
  if (!data || !head) return <div className="m-6 h-96 animate-pulse rounded-2xl border bg-muted/40" />;

  const plan = head.plan;
  const removed = head.kind !== "create" ? head.changes.filter((c) => c.op === "remove") : [];
  const introChange = head.kind !== "create" ? head.changes.find((c) => c.op === "intro") : undefined;
  const quarters: { label: string; items: typeof plan.items }[] = [];
  const ordered = [...plan.items.filter((i) => groupLabel(i.window) === "Runs most of the year"), ...plan.items.filter((i) => groupLabel(i.window) !== "Runs most of the year")];
  for (const item of ordered) {
    const q = groupLabel(item.window);
    const last = quarters.at(-1);
    if (last?.label === q) last.items.push(item);
    else quarters.push({ label: q, items: [item] });
  }

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="border-b px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Home
          </Link>
          <h1 className="text-lg font-semibold">{plan.company} · campaign plan</h1>
          <span className="text-sm text-muted-foreground">
            {windowLabel(plan.horizon)} · {plan.items.length} items · version {head.version}
          </span>
          {data.store === "file" && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">local store</span>}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_420px]">
        {/* Plan */}
        <main className="min-h-0 overflow-y-auto px-4 py-5">
          <div className="mx-auto max-w-3xl space-y-6">
            <section className="rounded-xl border p-4">
              <SharePanel token={plan.share_token} views={data.views} />
            </section>

            {/* Latest change */}
            <section className="rounded-xl border p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Latest change · version {head.version} · {fmtTime(head.created_at)}
                  </p>
                  <p className="mt-1 text-sm">{head.summary}</p>
                  {head.request && <p className="mt-1 text-sm text-muted-foreground">Asked: &ldquo;{head.request}&rdquo;</p>}
                  <p className="mt-1 text-xs text-muted-foreground">{fmtMetrics(head.metrics)}</p>
                </div>
                <div className="flex gap-2">
                  {head.parent && (
                    <button type="button" disabled={undoing} onClick={() => undo()} className="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-sm hover:bg-muted disabled:opacity-50">
                      {undoing ? <Loader2 className="size-4 animate-spin" /> : <Undo2 className="size-4" />} Undo
                    </button>
                  )}
                  <button type="button" onClick={() => setShowHistory(!showHistory)} className={cn("inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-sm hover:bg-muted", showHistory && "bg-muted")}>
                    <History className="size-4" /> History ({data.versions.length})
                  </button>
                </div>
              </div>
              {removed.length > 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Removed: {removed.map((r) => `"${r.item_title}"`).join(", ")}
                </p>
              )}
              {showHistory && (
                <ol className="mt-3 divide-y border-t">
                  {data.versions.map((v) => (
                    <li key={v.version} className="flex items-start gap-3 py-2 text-sm">
                      <span className="w-8 shrink-0 font-medium tabular-nums">v{v.version}</span>
                      <div className="min-w-0 flex-1">
                        <p>{v.summary}</p>
                        <p className="text-xs text-muted-foreground">
                          {v.kind} · {fmtTime(v.created_at)} · {fmtMetrics(v.metrics)}
                        </p>
                      </div>
                      {v.version !== head.version && (
                        <button type="button" disabled={undoing} onClick={() => undo(v.version)} className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">
                          <RotateCcw className="size-3" /> Restore
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {/* Intro */}
            <section className={cn("rounded-xl border p-4", introChange && "ring-2 ring-sky-500/60")}>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Intro (customer-facing)</p>
              {introChange && <p className="mt-1 text-sm text-muted-foreground line-through decoration-red-400/70">{String(introChange.fields[0]?.before ?? "")}</p>}
              <p className="mt-1 text-sm leading-relaxed">{plan.intro}</p>
            </section>

            <YearTimeline
              rows={plan.items.map((i) => ({ id: i.id, title: i.title, start: i.window.start, end: i.window.end, basis: i.timing_basis, changed: changesById.has(i.id) }))}
              horizon={plan.horizon}
            />

            {quarters.map((q) => (
              <section key={q.label}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{q.label}</h2>
                <div className="space-y-3">
                  {q.items.map((item) => (
                    <ItemCard key={item.id} item={item} plan={plan} change={changesById.get(item.id)} />
                  ))}
                </div>
              </section>
            ))}

            {head.dropped && head.dropped.length > 0 && (
              <section className="rounded-xl border p-4 text-sm">
                <p className="font-medium">Thrown out in the latest change ({head.dropped.length})</p>
                <ul className="mt-2 space-y-1 text-muted-foreground">
                  {head.dropped.map((d, i) => (
                    <li key={i} className="truncate">
                      {d.reason}
                      {d.url ? ` · ${(() => { try { return new URL(d.url).hostname.replace(/^www\./, ""); } catch { return d.url; } })()}` : ""}
                      {d.detail ? ` · ${d.detail}` : ""}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </main>

        {/* Chat */}
        <aside className="flex min-h-[70dvh] flex-col border-t lg:min-h-0 lg:border-t-0 lg:border-l">
          <div className="border-b px-4 py-3">
            <p className="font-medium">Ask the agent</p>
            <p className="text-xs text-muted-foreground">Edits apply only to what you ask about. Sources stay attached.</p>
          </div>
          <div className="min-h-0 flex-1">
            <ChatPanel slug={slug} chat={data.chat} itemTitles={plan.items.map((i) => i.title)} onDone={() => load()} />
          </div>
        </aside>
      </div>
    </div>
  );
}
