import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { CategorySelect } from "./CategorySelect";
import type { Category, SuggestMode } from "./puzzleApi";

const TEXT_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 6h16M4 12h10M4 18h7" />
  </svg>
);
const IMAGE_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="M21 15l-5-5L5 21" />
  </svg>
);

/** Подписи длинные, а рядом может быть узкая колонка (боковая панель): кнопка переносит текст, а не вылезает за карточку. */
export const WRAP = "h-auto min-h-8 max-w-full whitespace-normal py-1 text-left";

interface Props {
  count: number;
  categories: Category[];
  /** Идёт массовое действие — все кнопки выключены. */
  busy: boolean;
  onApplyCategory: (categoryId: string) => void;
  onSuggest: (mode: SuggestMode) => void;
  onDelete: () => void;
}

/**
 * Панель действий над отмеченными строками — СРАЗУ над всеми, без захода в каждую (отдельно от «Сохранить изменения»,
 * которое сохраняет правки, набранные в таблице). Появляется только когда отмечена хотя бы одна строка; пустое
 * выделение панель убирает совсем.
 */
export default function BulkBar({ count, categories, busy, onApplyCategory, onSuggest, onDelete }: Props) {
  const [categoryId, setCategoryId] = useState("");
  if (count === 0) return null;
  return (
    <div role="group" aria-label="Действия с отмеченными" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-card-border px-3 py-2.5">
      <span className="text-[13px] font-medium text-ink" role="status">Отмечено: {count}</span>
      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} ariaLabel="Категория для отмеченных" disabled={busy} className="w-44 max-w-full" />
        <Button className={WRAP} disabled={busy} onClick={() => onApplyCategory(categoryId)}>Применить категорию</Button>
      </span>
      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <Button className={WRAP} disabled={busy} onClick={() => onSuggest("text")}>{TEXT_ICON} По тексту (GigaChat)</Button>
        <Button className={WRAP} disabled={busy} onClick={() => onSuggest("image")}>{IMAGE_ICON} По фото (GigaChat)</Button>
        <Button className={WRAP} variant="danger" disabled={busy} onClick={onDelete}>Удалить отмеченные</Button>
      </span>
    </div>
  );
}

export { IMAGE_ICON, TEXT_ICON };
