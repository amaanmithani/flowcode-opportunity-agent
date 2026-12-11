// Compact year view: one thin line per item across the months it runs.
// Shared by the rep workspace and the customer page. No client state, so it renders on the server.

import { cn } from "cn";
import { addMonths, monthLabel } from "@/lib/plan/util";

export interface TimelineRow {
  id: string;
  title: string;
  start: string; // YYYY-MM
  end: string;
  basis: "announced" | "recurring";
  changed?: boolean;
}

export function YearTimeline({ rows, horizon }: { rows: TimelineRow[]; horizon: { start: string; end: string } }) {
  const months = Array.from({ length: 12 }, (_, i) => addMonths(horizon.start, i));
  const idx = (m: string) => {
    const i = months.indexOf(m);
    return i !== -1 ? i : m < months[0] ? 0 : 11;
  };
  const sorted = [...rows].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));

  return (
    <div className="rounded-xl border px-4 py-3">
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground sm:ml-[192px]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-3 rounded-full bg-foreground" /> Announced
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-3 rounded-full bg-foreground/25" /> Expected, from last year
        </span>
      </div>

      <div className="mt-2 grid grid-cols-12 text-[10px] text-muted-foreground sm:ml-[192px]">
        {months.map((m) => (
          <span key={m} className="text-center">{monthLabel(m, false).slice(0, 1)}</span>
        ))}
      </div>

      <ol className="mt-1">
        {sorted.map((r) => (
          <li key={r.id} className="py-1 sm:flex sm:items-center sm:gap-3 sm:py-[5px]">
            <a
              href={`#${r.id}`}
              className={cn(
                "mb-1 block truncate text-[11px] text-muted-foreground hover:text-foreground sm:mb-0 sm:w-[180px] sm:shrink-0",
                r.changed && "font-medium text-sky-700 dark:text-sky-400",
              )}
              title={r.title}
            >
              {r.title}
            </a>
            <a href={`#${r.id}`} title={r.title} className="relative block h-1.5 rounded-full bg-muted sm:flex-1">
              <span
                className={cn(
                  "absolute inset-y-0 rounded-full",
                  r.basis === "announced" ? "bg-foreground" : "bg-foreground/25",
                  r.changed && "ring-2 ring-sky-500 ring-offset-1 ring-offset-background",
                )}
                style={{ left: `${(idx(r.start) / 12) * 100}%`, width: `${((idx(r.end) - idx(r.start) + 1) / 12) * 100}%` }}
              />
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
