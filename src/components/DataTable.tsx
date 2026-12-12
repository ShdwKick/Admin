import type { CSSProperties, ReactNode } from "react";
import { Fragment, useEffect, useMemo, useRef } from "react";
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
/**
 * Закрепление только от ширины окна (stickyRightFrom): ниже порога колонка обычная и достаётся прокруткой внутри
 * таблицы. Классы записаны литералами по одному на порог — Tailwind не генерирует утилиты из собранных строк.
 */
const STICKY_FROM = {
  900: "min-[900px]:sticky min-[900px]:right-0 min-[900px]:z-[1] min-[900px]:bg-card min-[900px]:group-data-[overflow=true]/tbl:shadow-[-10px_0_8px_-8px_rgba(0,0,0,0.3)]",
} as const;
type StickyFrom = keyof typeof STICKY_FROM;
const stickyClass = (from: StickyFrom | undefined) => (from ? STICKY_FROM[from] : STICKY);
const STICKY_CELL = ROW_TINT;

/** Цвет подсветки → инлайновая переменная строки; пустая строка и пробелы — то же, что без цвета. */
function rowTintStyle(tint: string | undefined): CSSProperties | undefined {
  const color = tint?.trim();
  return color ? ({ "--row-tint": color } as CSSProperties) : undefined;
}

/**
 * Проходят CSS.supports("color", …), но подсветкой не являются: currentColor залил бы строку
 * цветом её текста, остальные подхватили бы значение переменной откуда-то выше.
 */
const NOT_A_TINT = new Set(["currentcolor", "inherit", "initial", "unset", "revert", "revert-layer"]);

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
   * `color-mix(in srgb, var(--flame-tip) 5%, transparent)`; undefined и пустая строка — без подсветки. Это значение стиля,
   * не имя класса: пробелы обычные, а не `_` (подчёркивание-вместо-пробела понимает только Tailwind
   * в именах классов; в инлайновом стиле такой цвет не сработает). Цвет кладётся в
   * переменную --row-tint строки и рисуется слоем поверх фона, поэтому доходит и до липкой ячейки
   * (stickyRight); bg-* там был бы потерян молча. В dev первое значение, не прошедшее
   * CSS.supports("color", …) или попавшее в NOT_A_TINT (currentColor, inherit…), даёт один
   * console.error на таблицу.
   */
  rowTint?: (row: T) => string | undefined;
  /**
   * Клик по строке (открыть подробности) — путь для мыши. Путь для клавиатуры экран даёт сам: кнопкой
   * внутри строки БЕЗ своего обработчика — Enter на кнопке даёт click, он всплывает сюда один раз.
   * ЛОВУШКА: кнопка или ссылка внутри строки СО своим обработчиком («Одобрить», «⋯») тоже всплывает
   * в onRowClick — обязана звать e.stopPropagation(), иначе действие откроет заодно и подробности.
   * Курсор-палец и подсказка rowClickTitle ставятся только на строки, для которых rowClickable вернул
   * true (по умолчанию — на все); строка с false не кликабельна совсем (onRowClick на неё не зовётся).
   */
  onRowClick?: (row: T) => void;
  /** Какие строки кликабельны; без него — все. */
  rowClickable?: (row: T) => boolean;
  /** Подсказка (title) на кликабельной строке, например «Открыть подробности комнаты». */
  rowClickTitle?: string;
  /**
   * Строка-врезка сразу под строкой (превью предложения, подробности на месте): вернуть содержимое — под
   * строкой появится ещё одна, на всю ширину таблицы; null или undefined — без неё. Врезка не участвует в
   * сортировке и не кликабельна (onRowClick её не касается); содержимое, которое должно оставаться видимым
   * при горизонтальной прокрутке, экран сам делает `sticky left-0`.
   */
  rowDetail?: (row: T) => ReactNode;
  /**
   * Закреплять колонки с stickyRight только от этой ширины окна (px); ниже — обычные. Нужно, когда рядом
   * боковая панель и закреплённая колонка действий съедала бы почти всю видимую часть таблицы. Без опции
   * закрепление всегда (как у остальных таблиц).
   */
  stickyRightFrom?: StickyFrom;
}

/**
 * Плотная таблица: заголовки-кнопки с сортировкой (aria-sort), строки с hover.
 * Поле поиска и фильтры в таблицу НЕ входят — это дело экрана. Колонка без
 * value (меню «⋯») не сортируется.
 */
export function DataTable<T extends RowData>({ columns, rows, getRowId, label, initialSort, empty, rowTint, onRowClick, rowClickable, rowClickTitle, rowDetail, stickyRightFrom }: DataTableProps<T>) {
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
  // CSS.supports("color", …) верно для значения, которое браузер понимает как цвет (#fff,
  // rgb(0 0 0 / 8%), var(--x), color-mix(…)), и неверно для имени класса и для записи с «_»
  // вместо пробелов. Пустая строка и пробелы ошибкой НЕ считаются: rowTintStyle трактует их как
  // «без подсветки», ровно как undefined. Ключевые слова из NOT_A_TINT проверку проходят, но
  // подсветкой не являются, поэтому отвергаются отдельно. Жалоба одна за жизнь таблицы и
  // называет первое плохое значение — не на строку и не на каждый рендер; строки могут приехать
  // позже монтирования, поэтому смотрим, пока не пожаловались. В проде блок вырезается.
  const warned = useRef(false);
  useEffect(() => {
    if (!import.meta.env.DEV || !rowTint || warned.current || typeof CSS === "undefined") return;
    const bad = rows
      .map(r => rowTint(r)?.trim())
      .find(t => !!t && (NOT_A_TINT.has(t.toLowerCase()) || !CSS.supports("color", t)));
    if (!bad) return;
    warned.current = true;
    const cause = NOT_A_TINT.has(bad.toLowerCase())
      ? "это ключевое слово CSS, а не цвет: currentColor залил бы строку цветом её текста, inherit и подобные подхватили бы значение откуда-то выше"
      : "это не цвет CSS — похоже на класс Tailwind или на запись с «_» вместо пробелов (подчёркивание-вместо-пробела понимает только Tailwind в именах классов)";
    console.error(`DataTable: rowTint вернул «${bad}» — ${cause}. Нужен цвет, например "color-mix(in srgb, var(--danger-solid) 8%, transparent)"; undefined или пустая строка означают «без подсветки». Значение кладётся в переменную --row-tint: сама переменная примет любую строку, но background-image при вычислении станет невалидным, и подсветки не будет.`);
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
                    className={byId.get(header.column.id)?.stickyRight ? stickyClass(stickyRightFrom) : undefined}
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
          {bodyRows.map(row => {
            const detail = rowDetail?.(row.original);
            // Пустая строка, null, undefined и false — «врезки нет».
            const hasDetail = detail !== null && detail !== undefined && detail !== false && detail !== "";
            const cells = row.getAllCells();
            const clickable = !!onRowClick && (rowClickable?.(row.original) ?? true);
            return (
              <Fragment key={row.id}>
                <TableRow
                  style={rowTintStyle(rowTint?.(row.original))}
                  // Врезка продолжает свою строку: разделитель между ними убираем, остаётся только под врезкой.
                  className={cn(clickable && "cursor-pointer", hasDetail && "border-b-0")}
                  {...(clickable ? { title: rowClickTitle, onClick: () => onRowClick(row.original) } : {})}
                >
                  {cells.map(cell => (
                    <TableCell key={cell.id} className={byId.get(cell.column.id)?.stickyRight ? cn(stickyClass(stickyRightFrom), STICKY_CELL) : undefined}>
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
                {hasDetail && (
                  <TableRow>
                    <TableCell colSpan={cells.length} className="py-2">{detail}</TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {bodyRows.length === 0 && empty ? <div className="px-4 py-8">{empty}</div> : null}
    </>
  );
}
