import { createContext, useContext, useMemo, useState } from "react";
import { DataTable, type DataColumn } from "../../../components/DataTable";
import { Button } from "../../../components/ui/button";
import type { Suggestion } from "./puzzleApi";

/** Результат одного запроса массовой подсказки: предложение либо причина, почему его нет. */
export interface SuggestResult {
  pid: string;
  oldTitle: string;
  /** Категория пазла на момент запроса: применение сохраняет название и категорию одним действием. */
  categoryId: string;
  suggestion: Suggestion | null;
  /** Почему предложения нет: ошибка запроса или пустой ответ GigaChat. */
  error: string | null;
}

interface Ctx {
  checked: ReadonlySet<string>;
  toggle: (pid: string, on: boolean) => void;
  disabled: boolean;
}
const ReviewContext = createContext<Ctx | null>(null);

function CheckCell({ r }: { r: SuggestResult }) {
  const c = useContext(ReviewContext)!;
  if (!r.suggestion) return null;
  return (
    <input
      type="checkbox"
      className="h-4 w-4 accent-[var(--flame-tip)]"
      aria-label={`Применить предложение для «${r.oldTitle}»`}
      checked={c.checked.has(r.pid)}
      disabled={c.disabled}
      onChange={e => c.toggle(r.pid, e.target.checked)}
    />
  );
}

/** Колонки — константа по той же причине, что у таблицы пазлов: ячейка не должна пересоздаваться на каждое нажатие. */
const COLUMNS: DataColumn<SuggestResult>[] = [
  { id: "check", header: "Применить", hideHeader: true, cell: r => <CheckCell r={r} /> },
  { id: "old", header: "Было", cell: r => <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{r.oldTitle}</span> },
  {
    id: "ru",
    header: "Стало (RU)",
    cell: r => r.suggestion
      ? <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{r.suggestion.title}</span>
      : <span className="block min-w-[10rem] text-danger-text [overflow-wrap:anywhere]">Ошибка: {r.error}</span>,
  },
  { id: "en", header: "Стало (EN)", cell: r => <span className="block min-w-[6rem] text-ink-dim [overflow-wrap:anywhere]">{r.suggestion ? r.suggestion.titleEn || "—" : ""}</span> },
];

interface Props {
  results: SuggestResult[];
  /** Идёт применение — чекбоксы и кнопки выключены. */
  applying: boolean;
  onApply: (picked: SuggestResult[]) => void;
  onCancel: () => void;
}

/**
 * Обзор массовой подсказки: что было и что предлагается, галочки (по умолчанию отмечены все, кроме упавших — у них
 * галочки нет) и одна кнопка «Применить отмеченные». Ничего не записывается, пока человек не нажал её.
 */
export default function GigaReview({ results, applying, onApply, onCancel }: Props) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(results.filter(r => r.suggestion).map(r => r.pid)));
  const ctx = useMemo<Ctx>(
    () => ({
      checked,
      disabled: applying,
      toggle: (pid, on) => setChecked(prev => {
        const next = new Set(prev);
        if (on) next.add(pid); else next.delete(pid);
        return next;
      }),
    }),
    [checked, applying],
  );
  const picked = results.filter(r => r.suggestion && checked.has(r.pid));
  const failed = results.filter(r => !r.suggestion).length;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-card-border p-3">
      <p className="m-0 text-[13px] text-ink-dim">
        Предложения GigaChat: {results.length - failed} из {results.length}{failed > 0 ? `, без предложения — ${failed}` : ""}. Ничего не записано, пока вы не нажмёте «Применить отмеченные».
      </p>
      <ReviewContext.Provider value={ctx}>
        <DataTable label="Предложения GigaChat" columns={COLUMNS} rows={results} getRowId={r => r.pid} />
      </ReviewContext.Provider>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={applying || picked.length === 0} onClick={() => onApply(picked)}>{applying ? "Применяю…" : `Применить отмеченные (${picked.length})`}</Button>
        <Button disabled={applying} onClick={onCancel}>Отмена</Button>
      </div>
    </div>
  );
}
