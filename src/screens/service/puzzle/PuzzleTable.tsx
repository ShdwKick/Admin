import { createContext, useContext, type ReactNode } from "react";
import type { DataColumn } from "../../../components/DataTable";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { formatDate, formatDateTime } from "../../../lib/format";
import { ServiceImage } from "../../moderation/Photo";
import { imageSrc } from "../../moderation/items";
import { CategorySelect } from "./CategorySelect";
import { rowState, type Category, type Draft, type Puzzle, type Suggestion } from "./puzzleApi";

/**
 * Всё, что нужно ячейкам строки. Ячейки читают это из контекста, а не из замыкания колонок: колонки DataTable обязаны
 * быть неизменными между рендерами, иначе TanStack на каждое нажатие клавиши строит их заново, функция-ячейка получает
 * новую «личность», React размонтирует поле ввода — и фокус пропадает после каждой буквы.
 */
export interface PuzzleRowsApi {
  baseUrl: string;
  categories: Category[];
  drafts: Record<string, Draft>;
  selected: ReadonlySet<string>;
  /** Идёт запрос по этой строке (сохранение/подсказка): её кнопки на это время выключены. */
  busy: ReadonlySet<string>;
  suggesting: ReadonlySet<string>;
  /** Идёт массовое действие: чекбоксы и кнопки строк выключены, чтобы не менять набор из-под него. */
  locked: boolean;
  setTitle: (id: string, v: string) => void;
  setCategory: (id: string, v: string) => void;
  toggle: (id: string, on: boolean) => void;
  open: (p: Puzzle) => void;
  save: (p: Puzzle) => void;
  suggest: (p: Puzzle) => void;
  remove: (p: Puzzle) => void;
}

export const PuzzleRowsContext = createContext<PuzzleRowsApi | null>(null);

function useRows(): PuzzleRowsApi {
  const v = useContext(PuzzleRowsContext);
  if (!v) throw new Error("PuzzleRowsContext не подключён");
  return v;
}

function SelectCell({ p }: { p: Puzzle }) {
  const r = useRows();
  return (
    <input
      type="checkbox"
      className="h-4 w-4 accent-[var(--flame-tip)]"
      aria-label={`Отметить «${p.title}»`}
      checked={r.selected.has(p.id)}
      disabled={r.locked}
      onChange={e => r.toggle(p.id, e.target.checked)}
    />
  );
}

function ThumbCell({ p }: { p: Puzzle }) {
  const r = useRows();
  return (
    <button
      type="button"
      onClick={() => r.open(p)}
      aria-label={`Открыть «${p.title}»: картинка и правка`}
      title="Открыть картинку целиком"
      className="block w-12 min-w-[3rem] rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip"
    >
      <ServiceImage src={imageSrc(r.baseUrl, p.imageUrl)} alt="" className="block h-9 w-12 max-w-none rounded object-cover" placeholderClass="h-9 w-12 min-w-[3rem]" />
    </button>
  );
}

function TitleCell({ p }: { p: Puzzle }) {
  const r = useRows();
  const s = rowState(p, r.drafts[p.id]);
  const empty = s.trimmed === "";
  return (
    <div className="flex min-w-[10rem] flex-col gap-1">
      <Input
        id={`puzzle-title-${p.id}`}
        aria-label={`Название: ${p.title}`}
        aria-invalid={empty || undefined}
        value={s.title}
        onChange={e => r.setTitle(p.id, e.target.value)}
      />
      {s.changed && (
        <span className={empty ? "text-[11px] text-danger-text" : "text-[11px] text-warn-text"}>
          {empty ? "название пустое — не сохранится" : "не сохранено"}
        </span>
      )}
    </div>
  );
}

function CategoryCell({ p }: { p: Puzzle }) {
  const r = useRows();
  const s = rowState(p, r.drafts[p.id]);
  return (
    <div className="min-w-[9rem]">
      <CategorySelect categories={r.categories} value={s.categoryId} onChange={v => r.setCategory(p.id, v)} ariaLabel={`Категория: ${p.title}`} />
    </div>
  );
}

const SUGGEST_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </svg>
);
const TRASH_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
  </svg>
);

function ActionsCell({ p }: { p: Puzzle }) {
  const r = useRows();
  const s = rowState(p, r.drafts[p.id]);
  const busy = r.busy.has(p.id) || r.locked;
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Button size="icon" variant="outline" aria-label={`Предложить название через GigaChat: ${p.title}`} title="Предложить название через GigaChat" disabled={busy || r.suggesting.has(p.id)} onClick={() => r.suggest(p)}>
        {r.suggesting.has(p.id) ? "…" : SUGGEST_ICON}
      </Button>
      <Button size="sm" disabled={busy || !s.changed} onClick={() => r.save(p)} aria-label={`Сохранить: ${p.title}`}>Сохранить</Button>
      <Button size="icon" variant="danger" aria-label={`Удалить: ${p.title}`} title="Удалить из библиотеки" disabled={busy} onClick={() => r.remove(p)}>
        {TRASH_ICON}
      </Button>
    </div>
  );
}

/** Колонки — одна неизменная константа (см. PuzzleRowsApi). Ничего из экрана в замыкания не попадает. */
export const PUZZLE_COLUMNS: DataColumn<Puzzle>[] = [
  { id: "select", header: "Отметить", hideHeader: true, cell: p => <SelectCell p={p} /> },
  { id: "thumb", header: "Картинка", hideHeader: true, cell: p => <ThumbCell p={p} /> },
  { id: "title", header: "Название", value: p => p.title, cell: p => <TitleCell p={p} /> },
  { id: "category", header: "Категория", cell: p => <CategoryCell p={p} /> },
  { id: "variants", header: "Вариантов", value: p => p.variants, sort: "number", cell: p => <span className="tabular-nums">{p.variants}</span> },
  {
    id: "created",
    header: "Добавлено",
    value: p => p.createdAt ?? 0,
    sort: "number",
    cell: p => <span className="whitespace-nowrap" title={p.createdAt ? formatDateTime(p.createdAt) : undefined}>{formatDate(p.createdAt)}</span>,
  },
  { id: "actions", header: "Действия", hideHeader: true, stickyRight: true, cell: p => <ActionsCell p={p} /> },
];

/** Превью предложения GigaChat под строкой: применить или отклонить. Держится у левого края при прокрутке таблицы вбок. */
export function SuggestionPreview({ s, busy, onApply, onDismiss }: { s: Suggestion; busy: boolean; onApply: () => void; onDismiss: () => void }): ReactNode {
  return (
    <div className="sticky left-0 flex w-[min(100%,30rem)] flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label="Предложение GigaChat">
      <span className="text-xs text-ink-dim">Предложено GigaChat:</span>
      <b className="min-w-0 text-[13px] text-ink [overflow-wrap:anywhere]">{s.title}</b>
      {s.titleEn && <span className="min-w-0 text-[13px] text-ink-dim [overflow-wrap:anywhere]">EN: {s.titleEn}</span>}
      <span className="flex gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={onApply}>Применить</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDismiss}>Отмена</Button>
      </span>
    </div>
  );
}
