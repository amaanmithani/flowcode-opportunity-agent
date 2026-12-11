import type { Change, FieldChange, Plan, PlanItem } from "./types";

export const CHANNEL_LABELS: Record<string, string> = {
  packaging: "Packaging",
  tv_broadcast: "TV & streaming",
  social_digital: "Social & digital",
  email_loyalty: "Email & loyalty",
  events: "Events & sponsorships",
  retail: "Retail",
  ooh_print: "Out-of-home & print",
  company_wide: "Company-wide",
};
export const CHANNELS = Object.keys(CHANNEL_LABELS);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ym(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return ym(d);
}

/** The plan covers the next 12 months, starting next month. */
export function horizonFrom(today = new Date()): { start: string; end: string } {
  const start = addMonths(ym(today), 1);
  return { start, end: addMonths(start, 11) };
}

export const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export function monthLabel(month: string, withYear = true): string {
  const [y, m] = month.split("-").map(Number);
  return withYear ? `${MONTHS[m - 1]} ${y}` : MONTHS[m - 1];
}

export function windowLabel(w: { start: string; end: string }): string {
  if (w.start === w.end) return monthLabel(w.start);
  const [ys] = w.start.split("-");
  const [ye] = w.end.split("-");
  return ys === ye ? `${monthLabel(w.start, false)}–${monthLabel(w.end)}` : `${monthLabel(w.start)}–${monthLabel(w.end)}`;
}

export function quarterLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `Q${Math.ceil(m / 3)} ${y}`;
}

const monthsBetween = (a: string, b: string) => {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma) + 1;
};

/** Group label: items spanning 6+ months sit under "Runs most of the year", the rest under their quarter. */
export function groupLabel(w: { start: string; end: string }): string {
  return monthsBetween(w.start, w.end) >= 6 ? "Runs most of the year" : quarterLabel(w.start);
}

export const computeScore = (c: number, s: number, t: number) => Math.round(((c * s * t) / 125) * 100);

export function sortItems(items: PlanItem[]): PlanItem[] {
  return [...items].sort((a, b) => a.window.start.localeCompare(b.window.start) || b.internal.score - a.internal.score);
}

// ---------- diff between two plans ----------
const ITEM_FIELDS: [string, (i: PlanItem) => unknown][] = [
  ["title", (i) => i.title],
  ["window", (i) => windowLabel(i.window)],
  ["timing_basis", (i) => i.timing_basis],
  ["timing_note", (i) => i.timing_note],
  ["channel", (i) => i.channel],
  ["whats_coming", (i) => i.whats_coming],
  ["idea", (i) => i.idea],
  ["why_flowcode", (i) => i.why_flowcode],
  ["products", (i) => i.products.join(", ")],
  ["case_study_id", (i) => i.case_study_id],
  ["sources", (i) => i.source_ids.length],
  ["first_step", (i) => i.internal.first_step],
  ["rep_note", (i) => i.internal.rep_note],
];

export const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  window: "Timing",
  timing_basis: "Timing basis",
  timing_note: "Why this date",
  channel: "Channel",
  whats_coming: "What's coming",
  idea: "The idea",
  why_flowcode: "Why Flowcode",
  products: "Products",
  case_study_id: "Case study",
  sources: "Sources",
  first_step: "First step",
  rep_note: "Rep note",
  intro: "Intro",
};

export function diffPlans(before: Plan, after: Plan): Change[] {
  const changes: Change[] = [];
  if (before.intro !== after.intro) {
    changes.push({ op: "intro", item_id: null, item_title: "Intro", fields: [{ field: "intro", before: before.intro, after: after.intro }] });
  }
  const prev = new Map(before.items.map((i) => [i.id, i]));
  const next = new Map(after.items.map((i) => [i.id, i]));
  for (const item of after.items) {
    const old = prev.get(item.id);
    if (!old) {
      changes.push({ op: "add", item_id: item.id, item_title: item.title, fields: [] });
      continue;
    }
    const fields: FieldChange[] = [];
    for (const [name, get] of ITEM_FIELDS) {
      const a = get(old);
      const b = get(item);
      if (JSON.stringify(a) !== JSON.stringify(b)) fields.push({ field: name, before: a, after: b });
    }
    if (fields.length) changes.push({ op: "update", item_id: item.id, item_title: item.title, fields });
  }
  for (const item of before.items) {
    if (!next.has(item.id)) changes.push({ op: "remove", item_id: item.id, item_title: item.title, fields: [] });
  }
  return changes;
}

export function summarizeChanges(changes: Change[]): string {
  if (!changes.length) return "No changes";
  const parts = changes.map((c) => {
    if (c.op === "add") return `Added "${c.item_title}"`;
    if (c.op === "remove") return `Removed "${c.item_title}"`;
    if (c.op === "intro") return "Rewrote the intro";
    return `Edited "${c.item_title}" (${c.fields.map((f) => FIELD_LABELS[f.field] ?? f.field).join(", ").toLowerCase()})`;
  });
  return parts.join("; ");
}
