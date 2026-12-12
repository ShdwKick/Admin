import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/** Строка «подпись — значение» в карточке со списком показателей. */
export function Row({ label, value, tone }: { label: string; value: ReactNode; tone?: "warn" }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] py-1.5 text-[13px] last:border-b-0">
      <dt className={cn("min-w-0 [overflow-wrap:anywhere]", tone === "warn" ? "text-warn-text" : "text-ink-dim")}>{label}</dt>
      <dd className={cn("m-0 min-w-0 font-medium tabular-nums [overflow-wrap:anywhere]", tone === "warn" ? "text-warn-text" : "text-ink")}>{value}</dd>
    </div>
  );
}

/** Карточка-список показателей. */
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("m-0 rounded-xl border border-card-border bg-card px-4 py-1", className)}>{children}</dl>;
}
