import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "../lib/utils";

/** neutral — обычное число; ok — всё хорошо (цвет тот же: зелёный на белой карточке нечитаем); warn — внимание; danger — неисправность. */
export type StatTone = "neutral" | "ok" | "warn" | "danger";

interface StatTileProps {
  /** Что считаем: «Сервисы отвечают». */
  label: string;
  /** Само число или слово; «—», если значения нет (не «null» и не выдуманный 0). */
  value: ReactNode;
  /** Одна строка под числом: пояснение или оговорка («число занижено…»). Смысл — словами, а не только цветом. */
  hint?: ReactNode;
  tone?: StatTone;
  /** Если задан, вся плитка — ссылка на подробности. */
  to?: string;
}

const VALUE_TONE: Record<StatTone, string> = {
  neutral: "text-ink",
  ok: "text-ink",
  warn: "text-warn-text",
  danger: "text-danger-text",
};

const FRAME_TONE: Record<StatTone, string> = {
  neutral: "border-card-border",
  ok: "border-card-border",
  warn: "border-warn-solid",
  danger: "border-danger-solid",
};

/** Плитка с одним числом: подпись, крупное значение, строка пояснения. Ничего не знает о Пульсе — её берут и другие экраны. */
export function StatTile({ label, value, hint, tone = "neutral", to }: StatTileProps) {
  const cls = cn(
    "flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-4 py-3 text-ink no-underline",
    FRAME_TONE[tone],
    to && "transition-colors hover:bg-[color-mix(in_srgb,var(--flame-tip)_8%,var(--card-bg))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flame-tip",
  );
  const body = (
    <>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-dim [overflow-wrap:anywhere]">{label}</span>
      <span className={cn("text-[28px] font-semibold leading-none tabular-nums", VALUE_TONE[tone])}>{value}</span>
      {hint && <span className="text-xs text-ink-dim">{hint}</span>}
    </>
  );
  return to ? (
    <Link to={to} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
