import type { CSSProperties, ReactNode } from "react";
import { useEffect, useMemo, useRef } from "react";
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";
import { ROW_TINT, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { cn } from "../lib/utils";

// Набор возможностей один на все таблицы Админки: сортировка по клику на
// заголовок. Поиск и фильтры — снаружи (экран сам решает, какие строки
// передать), поэтому ни filtering, ни pagination здесь нет.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text, basic: sortFn_basic },
});

/**
 * Колонка таблицы — наш собственный вид описания: экраны не знают, что внутри
 * TanStack, и смена версии библиотеки правится только в этом файле.
 */
export interface DataColumn<T> {
  /** Устойчивый идентификатор (его же принимает initialSort). */
  id: string;
  /** Видимый заголовок; он же имя кнопки сортировки для скринридера. */
  header: string;
  /** Скрыть заголовок визуально, оставив для скринридера (колонка с меню «⋯»). */
  hideHeader?: boolean;
  /** Что нарисовать в ячейке. */
  cell: (row: T) => ReactNode;
  /**
   * Прижать колонку к правому краю карточки при горизонтальной прокрутке: действия не должны
   * уезжать из виду на узком окне. Колонка получает непрозрачный фон, подсветку строки поверх него
   * (цвет из rowTint, см. ROW_TINT) и тень слева — только пока справа есть скрытое содержимое.
   */
  stickyRight?: boolean;
  /** Значение для сортировки. Без него колонка не сортируется. */
  value?: (row: T) => string | number;
  /** Как сравнивать value: «text» — по алфавиту без учёта регистра, «number» — по величине. */
  sort?: "text" | "number";
}

const STICKY = "sticky right-0 z-[1] bg-card group-data-[overflow=true]/tbl:shadow-[-10px_0_8px_-8px_rgba(0,0,0,0.3)]";
const STICKY_CELL = `${STICKY} ${ROW_TINT}`;

/** Цвет подсветки → инлайновая переменная строки; без цвета стиль не ставим. */
function rowTintStyle(tint: string | undefined): CSSProperties | undefined {
  return tint ? ({ "--row-tint": tint } as CSSProperties) : undefined;
}

const SORT_FN = { text: "text", number: "basic" } as const;

interface DataTableProps<T extends RowData> {
  columns: DataColumn<T>[];
  /** Строки уже после поиска и фильтров экрана. Держать стабильными (useMemo). */
  rows: T[];
  /** Устойчивый ключ строки (id): по индексу открытые меню «⋯» слетали бы при каждом обновлении. */
  getRowId: (row: T) => string;
  /** Доступное имя таблицы (aria-label): скринридер называет таблицу по нему. */
  label: string;
  /** Сортировка при первом показе. */
  initialSort?: { id: string; desc?: boolean };
  /** Что показать, когда строк нет (обычно <EmptyState />). */
  empty?: ReactNode;
  /**
   * Подсветка строки (например «это вы»): возвращает ЦВЕТ CSS, не класс. Пример:
   * `color-mix(in srgb, var(--flame-tip) 5%, transparent)`; undefined — без подсветки. Это значение стиля,
   * не имя класса: пробелы обычные, а не `_` (подчёркивание-вместо-пробела понимает только Tailwind
   * в именах классов; в инлайновом стиле такой цвет не сработает). Цвет кладётся в
   * переменную --row-tint строки и рисуется слоем поверх фона, поэтому доходит и до липкой ячейки
   * (stickyRight); bg-* там был бы потерян молча. В dev значение, не прошедшее CSS.supports("color", …), даёт console.error.
   */
  rowTint?: (row: T) => string | undefined;
}

/**
 * Плотная таблица: заголовки-кнопки с сортировкой (aria-sort), строки с hover.
 * Поле поиска и фильтры в таблицу НЕ входят — это дело экрана. Колонка без
 * value (меню «⋯») не сортируется.
 */
export function DataTable<T extends RowData>({ columns, rows, getRowId, label, initialSort, empty, rowTint }: DataTableProps<T>) {
  // Перевод наших колонок в колонки библиотеки — единственное место, знающее её имена.
  const tableColumns = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>();
    return columns.map((c): ColumnDef<typeof features, T, any> => {
      const header = c.hideHeader ? () => <span className="sr-only">{c.header}</span> : c.header;
      const cell = ({ row }: { row: { original: T } }) => c.cell(row.original);
      return c.value
        ? helper.accessor(c.value, { id: c.id, header, cell, sortFn: SORT_FN[c.sort ?? "text"] })
        : helper.display({ id: c.id, header, cell });
    });
  }, [columns]);

  const initialSorting: SortingState = initialSort ? [{ id: initialSort.id, desc: !!initialSort.desc }] : [];
  const table = useTable({
    features,
    columns: tableColumns,
    data: rows,
    getRowId,
    initialState: { sorting: initialSorting },
    enableSortingRemoval: true,
  });

  const bodyRows = table.getRowModel().rows;

  // Исполнение контракта rowTint, которого не даёт тип (класс и цвет — оба string). Проверка одна:
  // CSS.supports("color", t) верно для любого цвета (#fff, rgb(0 0 0 / 8%), var(--x), color-mix(…))
  // и неверно для имени класса и для записи с «_» вместо пробелов. Жалоба один раз за жизнь таблицы,
  // не на строку и не на каждый рендер; строки могут приехать позже монтирования, поэтому смотрим,
  // пока не пожаловались. В продакшен-сборке блок вырезается.
  const warned = useRef(false);
  useEffect(() => {
    if (!import.meta.env.DEV || !rowTint || warned.current) return;
    const bad = rows.map(r => rowTint(r)).find(t => t !== undefined && !CSS.supports("color", t));
    if (bad === undefined) return;
    warned.current = true;
    console.error(`DataTable: rowTint вернул «${bad}» — это не цвет CSS (похоже на класс Tailwind или на запись с «_» вместо пробелов). Нужен цвет с обычными пробелами, например "color-mix(in srgb, var(--danger-solid) 8%, transparent)". Значение кладётся в переменную --row-tint: сама переменная примет любую строку, но background-image при вычислении станет невалидным, и подсветки не будет.`);
  }, [rows, rowTint]);

  const byId = useMemo(() => new Map(columns.map(c => [c.id, c])), [columns]);

  return (
    <>
      <Table aria-label={label}>
        <TableHeader>
          {table.getHeaderGroups().map(group => (
            <tr key={group.id}>
              {group.headers.map(header => {
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                return (
                  <TableHead
                    key={header.id}
                    className={byId.get(header.column.id)?.stickyRight ? STICKY : undefined}
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : canSort ? "none" : undefined}
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        aria-label={`Сортировать по: ${byId.get(header.column.id)?.header ?? header.column.id}`}
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn(
                          "inline-flex items-center gap-1 rounded uppercase tracking-[0.07em] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
                          sorted && "text-ink",
                        )}
                      >
                        <table.FlexRender header={header} />
                        <span aria-hidden="true" className={cn("text-[9px]", !sorted && "opacity-0")}>
                          {sorted === "desc" ? "▼" : "▲"}
                        </span>
                      </button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </tr>
          ))}
        </TableHeader>
        <TableBody>
          {bodyRows.map(row => (
            <TableRow key={row.id} style={rowTintStyle(rowTint?.(row.original))}>
              {row.getAllCells().map(cell => (
                <TableCell key={cell.id} className={byId.get(cell.column.id)?.stickyRight ? STICKY_CELL : undefined}>
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {bodyRows.length === 0 && empty ? <div className="px-4 py-8">{empty}</div> : null}
    </>
  );
}
