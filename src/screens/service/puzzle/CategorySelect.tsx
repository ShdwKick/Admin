import { cn } from "../../../lib/utils";
import type { Category } from "./puzzleApi";

export const STATUS_SUFFIX: Record<string, string> = { pending: " (на модерации)", rejected: " (отклонена)" };

export const selectCls =
  "h-8 w-full min-w-0 rounded-lg border border-card-border bg-card px-2 text-[13px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip disabled:opacity-45";

interface Props {
  categories: Category[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Одна категория на пазл. Предлагаются только одобренные: pending и rejected видны в списке управления, привязать к ним
 * картинку отсюда нельзя. Исключение — категория, которая УЖЕ стоит у пазла: без своей строки select показал бы «без
 * категории», хотя на деле она есть, и строка вышла бы «изменённой» сама собой.
 */
export function CategorySelect({ categories, value, onChange, ariaLabel, id, disabled, className }: Props) {
  const approved = categories.filter(c => c.status === "approved");
  const current = value && !approved.some(c => c.id === value) ? categories.find(c => c.id === value) : undefined;
  if (!approved.length && !value) return <span className="text-[13px] text-ink-dim">Нет ни одной категории</span>;
  return (
    <select id={id} aria-label={ariaLabel} disabled={disabled} className={cn(selectCls, className)} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">— без категории —</option>
      {approved.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      {value && !approved.some(c => c.id === value) && (
        <option value={value}>{current ? `${current.name}${STATUS_SUFFIX[current.status] ?? ""}` : "категория не найдена"}</option>
      )}
    </select>
  );
}
