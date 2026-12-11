"use client";

import { useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { cn } from "cn";
import type { Change, Plan, PlanItem } from "@/lib/plan/types";
import { CHANNEL_LABELS, FIELD_LABELS, windowLabel } from "@/lib/plan/util";
import { caseStudyById, productById } from "@/lib/plan/capabilities";

const CHECK_STYLE: Record<string, string> = {
  supported: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-900",
  partial: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-900",
  unsupported: "bg-red-50 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-200 dark:border-red-900",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[110px_1fr] sm:gap-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground sm:pt-0.5">{label}</dt>
      <dd className="text-sm leading-relaxed">{children}</dd>
    </div>
  );
}

function show(v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

function ScoreBadge({ item }: { item: PlanItem }) {
  const { confidence, size, timing, score, why } = item.internal;
  const rows: [string, number, string | undefined, string][] = [
    ["Confidence", confidence, why?.confidence, "How solid the evidence is"],
    ["Size", size, why?.size, "Reach of the touchpoint"],
    ["Timing", timing, why?.timing, "Is there still time to get on it"],
  ];
  return (
    <span className="group/score relative">
      <button type="button" className="rounded-full border px-2 py-0.5 tabular-nums hover:bg-muted focus-visible:bg-muted" aria-label={`Score ${score}, how it is calculated`}>
        score {score}
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute right-0 top-full z-20 mt-1.5 hidden w-72 rounded-lg border bg-popover p-3 text-left text-xs text-popover-foreground shadow-lg group-hover/score:block group-focus-within/score:block"
      >
        {rows.map(([label, n, reason, fallback]) => (
          <span key={label} className="mb-1.5 block">
            <span className="flex justify-between font-medium">
              <span>{label}</span>
              <span className="tabular-nums">{n} / 5</span>
            </span>
            <span className="block text-muted-foreground">{reason || fallback}</span>
          </span>
        ))}
        <span className="mt-2 block border-t pt-2 tabular-nums">
          {confidence} × {size} × {timing} = {confidence * size * timing} of 125 → <strong>{score}</strong>
        </span>
      </span>
    </span>
  );
}

export function ItemCard({ item, plan, change }: { item: PlanItem; plan: Plan; change?: Change }) {
  const [open, setOpen] = useState(false);
  const cs = caseStudyById(item.case_study_id);
  const sources = item.source_ids.map((id) => plan.sources[id]).filter(Boolean);
  const changed = !!change;

  return (
    <article id={item.id} className={cn("scroll-mt-4 rounded-xl border bg-card p-4 transition-shadow", changed && "ring-2 ring-sky-500/60")}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-foreground px-2 py-0.5 font-medium text-background">{windowLabel(item.window)}</span>
        <span className="text-muted-foreground">{CHANNEL_LABELS[item.channel] ?? item.channel}</span>
        <span className="text-muted-foreground">· {item.timing_basis === "announced" ? "announced" : "recurring"}</span>
        <span className="ml-auto flex items-center gap-1.5">
          {item.claim_check && (
            <span title={item.claim_check.note} className={cn("rounded-full border px-2 py-0.5", CHECK_STYLE[item.claim_check.status])}>
              claim {item.claim_check.status}
            </span>
          )}
          <ScoreBadge item={item} />
        </span>
      </div>

      <h3 className="mt-2 font-semibold leading-snug">
        {item.title}
        {changed && <span className="ml-2 align-middle text-xs font-medium text-sky-600 dark:text-sky-400">{change.op === "add" ? "added" : "changed"}</span>}
      </h3>

      {change && change.op === "update" && change.fields.length > 0 && (
        <div className="mt-2 space-y-1.5 rounded-lg bg-sky-50 p-2.5 text-sm dark:bg-sky-950/40">
          {change.fields.map((f) => (
            <div key={f.field}>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{FIELD_LABELS[f.field] ?? f.field}</span>
              <p className="text-muted-foreground line-through decoration-red-400/70">{show(f.before)}</p>
              <p>{show(f.after)}</p>
            </div>
          ))}
        </div>
      )}

      <dl className="mt-3 space-y-2">
        <Row label="What's coming">{item.whats_coming}</Row>
        <Row label="The idea">{item.idea}</Row>
        <Row label="Why Flowcode">{item.why_flowcode}</Row>
      </dl>

      <button type="button" onClick={() => setOpen(!open)} className="mt-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
        {open ? "Hide" : "Sources, timing and internal notes"} ({sources.length} source{sources.length === 1 ? "" : "s"})
      </button>

      {open && (
        <dl className="mt-3 space-y-2 border-t pt-3">
          <Row label="Why this date">{item.timing_note}</Row>
          <Row label="Products">{item.products.map((p) => productById(p)?.name ?? p).join(", ")}</Row>
          {cs && (
            <Row label="Case study">
              <a href={cs.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {cs.brand}
              </a>
              : {cs.metrics[0]}
            </Row>
          )}
          <Row label="First step">{item.internal.first_step}</Row>
          {item.internal.contact_roles.length > 0 && <Row label="Contacts">{item.internal.contact_roles.join(", ")}</Row>}
          {item.internal.rep_note && <Row label="Rep note">{item.internal.rep_note}</Row>}
          {item.claim_check && <Row label="Claim check">{item.claim_check.note}</Row>}
          <Row label="Sources">
            <ul className="space-y-2">
              {sources.map((s) => (
                <li key={s.id}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                    {s.publisher}
                    {s.published_date ? `, ${s.published_date}` : ""} <ArrowUpRight className="size-3" />
                  </a>
                  <p className="text-muted-foreground">&ldquo;{s.quote}&rdquo;</p>
                  <p className="text-xs text-muted-foreground">
                    Quote found on page ({s.match_score === 100 ? "exact" : `${s.match_score}% match`}
                    {s.verified_via === "tool_fetch_snapshot" ? ", via Claude's page read" : ""})
                  </p>
                </li>
              ))}
            </ul>
          </Row>
        </dl>
      )}
    </article>
  );
}
