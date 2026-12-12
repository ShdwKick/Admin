import { cn } from "../lib/utils";

/**
 * Класс кнопки-«таблетки» переключателя (фильтры, период): включённая — с рамкой и заливкой цвета
 * акцента, выключенная — спокойная. Вызывать на каждую кнопку: `className={pill(выбрано)}`; добавки —
 * через cn(pill(x), "…"). Состояние смыслом дублируется атрибутом aria-pressed, а не только цветом.
 */
export const pill = (on: boolean) =>
  cn(
    "rounded-full border px-3 py-0.5 text-[11.5px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
    on ? "border-flame-tip bg-[color-mix(in_srgb,var(--flame-tip)_16%,transparent)] text-ink" : "border-card-border text-ink-dim hover:text-ink",
  );
