// The page the rep shares with the customer. Reads the latest version on every request,
// shows only customer-facing fields (see lib/plan/public.ts), and works on a phone.

import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowUpRight } from "lucide-react";
import { getHead, slugForToken } from "@/lib/plan/store";
import { toPublic, type PublicItem } from "@/lib/plan/public";
import { PrintButton, ShareLive } from "@/components/share-live";
import { YearTimeline } from "@/components/plan/year-timeline";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string }> };

export const metadata: Metadata = {
  title: "Campaign plan",
  robots: { index: false, follow: false },
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtSourceDate(d: string | null) {
  if (!d) return null;
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

function Item({ item }: { item: PublicItem }) {
  return (
    <article id={item.id} className="scroll-mt-4 break-inside-avoid rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-foreground px-2.5 py-0.5 font-medium text-background">{item.when}</span>
        <span className="text-muted-foreground">{item.channel}</span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">{item.timing === "announced" ? "Announced" : "Based on last year's timing"}</span>
      </div>
      <h3 className="mt-3 text-lg font-semibold leading-snug">{item.title}</h3>

      <dl className="mt-3 space-y-3 text-[15px] leading-relaxed">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What&apos;s coming</dt>
          <dd className="mt-0.5">{item.whats_coming}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">The idea</dt>
          <dd className="mt-0.5">{item.idea}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why it works</dt>
          <dd className="mt-0.5">
            {item.why_flowcode}
            {item.proof && (
              <>
                {" "}
                <a href={item.proof.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-4">
                  {item.proof.brand} case study <ArrowUpRight className="size-3" />
                </a>
              </>
            )}
          </dd>
        </div>
      </dl>

      {item.products.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {item.products.map((p) => (
            <a key={p.name} href={p.url} target="_blank" rel="noreferrer" className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted">
              {p.name}
            </a>
          ))}
        </div>
      )}

      {item.sources.length > 0 && (
        <div className="mt-4 border-t pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sources</p>
          <ul className="mt-1 space-y-2">
            {item.sources.map((s) => (
              <li key={s.url} className="text-sm">
                <a href={s.url} target="_blank" rel="noreferrer" className="group block">
                  <span className="line-clamp-2 underline-offset-4 group-hover:underline">{s.title ?? s.publisher}</span>
                  <span className="block text-xs text-muted-foreground">
                    {s.publisher}
                    {fmtSourceDate(s.date) ? ` · ${fmtSourceDate(s.date)}` : ""}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

async function SharedPlan({ params, searchParams }: Props) {
  await connection(); // always read the latest version
  const { token } = await params;
  const { preview } = await searchParams;
  const slug = await slugForToken(token);
  if (!slug) notFound();
  const head = await getHead(slug);
  if (!head) notFound();
  const p = toPublic(head.plan, head.version, head.created_at);

  const quarters: { label: string; items: PublicItem[] }[] = [];
  for (const item of p.items) {
    const last = quarters.at(-1);
    if (last?.label === item.quarter) last.items.push(item);
    else quarters.push({ label: item.quarter, items: [item] });
  }

  return (
    <>
      <ShareLive token={token} version={p.version} record={preview !== "1"} />
      <header>
        <p className="text-sm font-medium text-muted-foreground">Prepared by Flowcode for {p.company}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Your next 12 months, and where Flowcode fits</h1>
        <p className="mt-4 text-[17px] leading-relaxed">{p.intro}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span>{p.horizon}</span>
          <span>{p.items.length} moments</span>
          <span>Updated {fmtDate(p.updated_at)}</span>
          <PrintButton />
        </div>
      </header>

      <div className="mt-8">
        <YearTimeline rows={p.items.map((i) => ({ id: i.id, title: i.title, start: i.start, end: i.end, basis: i.timing }))} horizon={p.horizon_months} />
      </div>

      <div className="mt-10 space-y-10">
        {quarters.map((q) => (
          <section key={q.label}>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{q.label}</h2>
            <div className="space-y-4">
              {q.items.map((item) => (
                <Item key={item.id} item={item} />
              ))}
            </div>
          </section>
        ))}
      </div>

      <footer className="mt-12 border-t pt-5 text-sm text-muted-foreground">
        Every fact on this page links to the public source it came from. This page always shows the latest version of the plan.
      </footer>
    </>
  );
}

export default function SharePage(props: Props) {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl border bg-muted/40" />}>
        <SharedPlan {...props} />
      </Suspense>
    </main>
  );
}
