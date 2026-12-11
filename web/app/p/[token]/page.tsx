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

// "55% click-through rate" -> { value: "55%", label: "click-through rate" }
function splitMetric(m: string) {
  const match = m.match(/^([$]?[\d.,]+\s?[%kKMx]?\+?)\s+(.*)$/);
  return match ? { value: match[1], label: match[2] } : { value: m, label: "" };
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
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Your moment</dt>
          <dd className="mt-0.5">{item.whats_coming}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What we&apos;d do</dt>
          <dd className="mt-0.5">{item.idea}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Proof it works</dt>
          {item.proof?.result && (
            <dd className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tracking-tight">{splitMetric(item.proof.result).value}</span>
              <span className="text-sm text-muted-foreground">
                {splitMetric(item.proof.result).label} · {item.proof.brand}
              </span>
            </dd>
          )}
          <dd className="mt-1">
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
        <div className="mt-4 rounded-xl bg-muted/50 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What you get</p>
          <ul className="mt-1.5 space-y-1 text-sm">
            {item.products.map((p) => (
              <li key={p.name} className="flex gap-2">
                <span aria-hidden className="text-muted-foreground">→</span>
                <span>
                  {p.benefit}{" "}
                  <a href={p.url} target="_blank" rel="noreferrer" className="text-muted-foreground underline-offset-4 hover:underline">
                    ({p.name})
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {item.sources.length > 0 && (
        <div className="mt-4 border-t pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sources</p>
          <ul className="mt-1 space-y-2">
            {item.sources.map((s) => (
              <li key={s.url} className="text-sm">
                <a href={s.url} target="_blank" rel="noreferrer" className="group block">
                  <span className="line-clamp-2 underline-offset-4 group-hover:underline">{s.title && s.title.length >= 15 ? s.title : "Read the source"}</span>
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

  // Real results from the case studies this plan cites, one per brand.
  const proofs = [...new Map(p.items.filter((i) => i.proof?.result).map((i) => [i.proof!.brand, i.proof!])).values()].slice(0, 3);

  // The next few moments with a specific window, soonest first.
  const upNext = p.items
    .filter((i) => i.quarter !== "Runs most of the year")
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
    .slice(0, 3);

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

      {proofs.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">What brands achieved with these plays</h2>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {proofs.map((pr) => (
              <a key={pr.brand} href={pr.url} target="_blank" rel="noreferrer" className="rounded-xl border p-3 hover:bg-muted/50">
                <p className="text-xl font-semibold tracking-tight sm:text-2xl">{splitMetric(pr.result).value}</p>
                <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{splitMetric(pr.result).label}</p>
                <p className="mt-1 text-xs font-medium">{pr.brand}</p>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="mt-8">
        <YearTimeline rows={p.items.map((i) => ({ id: i.id, title: i.title, start: i.start, end: i.end, basis: i.timing }))} horizon={p.horizon_months} />
      </div>

      {upNext.length > 0 && (
        <section className="mt-8 rounded-2xl border p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Coming up first</h2>
          <ol className="mt-3 space-y-2.5">
            {upNext.map((i) => (
              <li key={i.id}>
                <a href={`#${i.id}`} className="flex items-baseline gap-3 hover:underline underline-offset-4">
                  <span className="w-24 shrink-0 text-sm text-muted-foreground">{i.when}</span>
                  <span className="font-medium">{i.title}</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}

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

      <section className="mt-12 rounded-2xl bg-foreground p-6 text-background">
        <h2 className="text-lg font-semibold">Next step</h2>
        <p className="mt-2 text-[15px] leading-relaxed opacity-80">
          Pick the two or three moments that matter most to you. Your Flowcode team will draft the first activation: the codes, the landing page and how
          you&apos;ll measure it.
        </p>
      </section>

      <footer className="mt-8 border-t pt-5 text-sm text-muted-foreground">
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
