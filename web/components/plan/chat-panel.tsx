"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2 } from "lucide-react";
import { cn } from "cn";
import type { ChatMessage, CheckedSource, Metrics } from "@/lib/plan/types";

// Suggestions name this plan's own items, so a new brand never sees another brand's examples.
function suggestionsFor(titles: string[]) {
  const short = (t: string) => (t.length > 34 ? `${t.slice(0, 32).trimEnd()}…` : t);
  const seasonal = titles.find((t) => /hallow|ween|easter|holiday|valentine|summer|christmas/i.test(t)) ?? titles[0];
  const other = titles.find((t) => t !== seasonal);
  return {
    chips: [
      seasonal ? `Move "${short(seasonal)}" one month earlier` : null,
      "Research a sports sponsorship we could add",
      "Make the intro shorter and warmer",
      "Undo that",
    ].filter((c): c is string => !!c),
    placeholder: other ? `e.g. Push "${short(other)}" back a month and mention the retailer` : "e.g. Add a back-to-school item and mention the retailer",
  };
}

const STATUS: Record<CheckedSource["status"], { label: string; cls: string }> = {
  verified: { label: "verified", cls: "text-emerald-700 dark:text-emerald-400" },
  thrown_out: { label: "thrown out", cls: "text-red-700 dark:text-red-400" },
  searched: { label: "seen in search", cls: "text-muted-foreground" },
};

function SourcesChecked({ sources }: { sources: CheckedSource[] }) {
  const order = { verified: 0, thrown_out: 1, searched: 2 } as const;
  const list = [...sources].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <details className="mt-1.5 border-t border-foreground/10 pt-1.5 text-xs">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        Pages checked ({sources.filter((s) => s.status === "verified").length} verified, {sources.length} total)
      </summary>
      <ul className="mt-1.5 space-y-1.5">
        {list.map((c, i) => (
          <li key={i}>
            <a href={c.url} target="_blank" rel="noreferrer" className="font-medium underline-offset-2 hover:underline">
              {c.publisher}
            </a>{" "}
            <span className={STATUS[c.status].cls}>
              {STATUS[c.status].label}
              {c.status === "thrown_out" ? `: ${c.note}` : ""}
            </span>
            {c.status !== "thrown_out" && <p className="line-clamp-2 text-muted-foreground">{c.status === "verified" ? `“${c.note}”` : c.note}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export interface TurnResult {
  reply: string;
  version: { version: number; summary: string } | null;
  metrics: Metrics;
}

function fmtMetrics(m: Pick<Metrics, "ms" | "cost_usd" | "web_searches">) {
  return `${(m.ms / 1000).toFixed(1)}s · $${m.cost_usd.toFixed(3)}${m.web_searches ? ` · ${m.web_searches} searches` : ""}`;
}

export function ChatPanel({ slug, chat, itemTitles, onDone }: { slug: string; chat: ChatMessage[]; itemTitles: string[]; onDone: (r: TurnResult) => void }) {
  const { chips, placeholder } = suggestionsFor(itemTitles);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ text: string; activity: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [chat.length, pending?.activity.length]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setError(null);
    setInput("");
    setPending({ text: message, activity: [] });
    try {
      const res = await fetch(`/api/plans/${slug}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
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
          if (ev.type === "activity") setPending((p) => (p ? { ...p, activity: [...p.activity, ev.text] } : p));
          else if (ev.type === "error") throw new Error(ev.message);
          else if (ev.type === "done") {
            onDone(ev as TurnResult);
          }
        }
      }
    } catch (e) {
      setError((e as Error).message);
      setInput(message);
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {chat.length === 0 && !pending && (
          <p className="text-sm text-muted-foreground">
            Ask for a change in plain words. Only the part you ask about changes; every change is saved as a version you can undo. Ask for a new idea and the agent researches it and adds it only if it finds a real source.
          </p>
        )}
        {chat.map((m, i) => (
          <div key={i} className={cn("max-w-[92%] rounded-xl px-3 py-2 text-sm", m.role === "rep" ? "ml-auto bg-foreground text-background" : "bg-muted")}>
            <p className="whitespace-pre-wrap">{m.text}</p>
            {m.role === "agent" && m.activity && m.activity.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 border-t border-foreground/10 pt-1.5 text-xs text-muted-foreground">
                {m.activity.map((a, j) => (
                  <li key={j}>{a}</li>
                ))}
              </ul>
            )}
            {m.role === "agent" && m.sources && m.sources.length > 0 && <SourcesChecked sources={m.sources} />}
            {m.role === "agent" && (
              <p className="mt-1 text-xs text-muted-foreground">
                {m.version ? `Saved as version ${m.version}` : "No change saved"}
                {m.metrics ? ` · ${fmtMetrics(m.metrics)}` : ""}
              </p>
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className="ml-auto max-w-[92%] rounded-xl bg-foreground px-3 py-2 text-sm text-background">{pending.text}</div>
            <div className="max-w-[92%] rounded-xl bg-muted px-3 py-2 text-sm">
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Working…
              </p>
              {pending.activity.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                  {pending.activity.map((a, j) => (
                    <li key={j}>{a}</li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
        {error && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p>}
        <div ref={bottom} />
      </div>

      <div className="border-t p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {chips.map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => send(s)} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={2}
            placeholder={placeholder}
            className="min-h-[44px] flex-1 resize-none rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            disabled={busy}
          />
          <button type="submit" disabled={busy || !input.trim()} aria-label="Send" className="inline-flex size-10 items-center justify-center rounded-lg bg-foreground text-background disabled:opacity-40">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
          </button>
        </form>
      </div>
    </div>
  );
}
