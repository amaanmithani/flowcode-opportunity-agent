// The customer view. Built by whitelisting fields, so scores, rep notes, first steps,
// contact roles and claim checks can never reach the shared page, even if new internal
// fields are added later.

import { caseStudyById, productById } from "./capabilities";
import type { Plan } from "./types";
import { CHANNEL_LABELS, groupLabel, sortItems, windowLabel } from "./util";

export interface PublicSource {
  url: string;
  publisher: string;
  title: string | null;
  date: string | null;
}

export interface PublicItem {
  id: string;
  title: string;
  when: string; // "Feb 2027"
  start: string; // YYYY-MM
  end: string;
  quarter: string; // "Q1 2027"
  timing: "announced" | "recurring";
  channel: string;
  whats_coming: string;
  idea: string;
  why_flowcode: string;
  products: { name: string; url: string; benefit: string }[];
  proof: { brand: string; result: string; url: string } | null;
  sources: PublicSource[];
}

export interface PublicPlan {
  company: string;
  intro: string;
  horizon: string;
  horizon_months: { start: string; end: string };
  version: number;
  updated_at: string;
  items: PublicItem[];
}

// What each product means for the customer, in their words.
const BENEFITS: Record<string, string> = {
  flowcodes: "Codes people actually scan, wherever you show up",
  flowurls: "Trackable links in every post, email and ad",
  flowhubs: "A landing page you can change anytime, without reprinting",
  flowid: "Every scan becomes a contact you own",
  analytics: "See which places and channels drive scans",
};

export function toPublic(plan: Plan, version: number, updatedAt: string): PublicPlan {
  return {
    company: plan.company,
    intro: plan.intro,
    horizon: windowLabel(plan.horizon),
    horizon_months: plan.horizon,
    version,
    updated_at: updatedAt,
    // "Runs most of the year" items first, then by quarter.
    items: [...sortItems(plan.items).filter((i) => groupLabel(i.window) === "Runs most of the year"), ...sortItems(plan.items).filter((i) => groupLabel(i.window) !== "Runs most of the year")].map((i) => {
      const cs = caseStudyById(i.case_study_id);
      return {
        id: i.id,
        title: i.title,
        when: windowLabel(i.window),
        start: i.window.start,
        end: i.window.end,
        quarter: groupLabel(i.window),
        timing: i.timing_basis,
        channel: CHANNEL_LABELS[i.channel] ?? i.channel,
        whats_coming: i.whats_coming,
        idea: i.idea,
        why_flowcode: i.why_flowcode,
        products: i.products.map(productById).filter((p) => !!p).map((p) => ({ name: p.name, url: p.url, benefit: BENEFITS[p.id] ?? p.name })),
        proof: cs ? { brand: cs.brand, result: cs.metrics[0] ?? "", url: cs.url } : null,
        sources: i.source_ids
          .map((id) => plan.sources[id])
          .filter((s) => !!s)
          .map((s) => ({ url: s.url, publisher: s.publisher, title: s.title, date: s.published_date })),
      };
    }),
  };
}
