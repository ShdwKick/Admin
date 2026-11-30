import type { ReactNode } from "react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { cn } from "../lib/utils";

// Набор возможностей один на все таблицы Админки: сортировка по клику на
// заголовок. Поиск и фильтры — снаружи (экран сам решает, какие строки
// передать), поэтому ни filtering, ни pagination здесь нет.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text, basic: sortFn_basic },
});

/** Описание колонки: см. columnHelper<T>(). */
export type DataColumn<T extends RowData> = ColumnDef<typeof features, T, any>;

/**
 * Помощник для описания колонок: `const col = columnHelper<User>()`, затем
 * `col.accessor("id", {...})` / `col.display({...})`. Колонки держать вне
 * компонента или в useMemo — новый массив на каждый рендер сбрасывает таблицу.
 */
export function columnHelper<T extends RowData>() {
  return createColumnHelper<typeof features, T>();
}

interface DataTableProps<T extends RowData> {
  columns: DataColumn<T>[];
  /** Строки уже после поиска и фильтров экрана. Держать стабильными (useMemo). */
  rows: T[];
  /** Устойчивый ключ строки (id): по индексу открытые меню «⋯» слетали бы при каждом обновлении. */
  getRowId: (row: T) => string;
  /** Сортировка при первом показе. */
  initialSort?: { id: string; desc?: boolean };
  /** Что показать, когда строк нет (обычно <EmptyState />). */
  empty?: ReactNode;
  /** Доп. класс строки, например подсветка «это вы». */
  rowClassName?: (row: T) => string | undefined;
}

/**
 * Плотная таблица: заголовки-кнопки с сортировкой (aria-sort), строки с hover.
 * Поле поиска и фильтры в таблицу НЕ входят — это дело экрана. Ячейки колонки
 * без accessor (меню «⋯») не сортируются.
 */
export function DataTable<T extends RowData>({ columns, rows, getRowId, initialSort, empty, rowClassName }: DataTableProps<T>) {
  const initialSorting: SortingState = initialSort ? [{ id: initialSort.id, desc: !!initialSort.desc }] : [];
  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId,
    initialState: { sorting: initialSorting },
    enableSortingRemoval: true,
  });

  const bodyRows = table.getRowModel().rows;

  return (
    <>
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map(group => (
            <tr key={group.id}>
              {group.headers.map(header => {
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                return (
                  <TableHead
                    key={header.id}
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : canSort ? "none" : undefined}
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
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
            <TableRow key={row.id} className={rowClassName?.(row.original)}>
              {row.getAllCells().map(cell => (
                <TableCell key={cell.id}>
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
