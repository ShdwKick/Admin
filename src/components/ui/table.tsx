import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * Подсветка строки — не bg-*, а переменная --row-tint (hover, окраска по уровню, «это вы»): так её же
 * можно положить поверх непрозрачного фона липкой ячейки (DataTable, stickyRight). Класс bg-* на строке
 * в липкой ячейке был бы молча потерян. Строка с rowClassName обязана задавать цвет переменной --row-tint.
 */
export const ROW_TINT = "[background-image:linear-gradient(var(--row-tint,transparent),var(--row-tint,transparent))]";

const Table = React.forwardRef<HTMLTableElement, React.HTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => {
    // data-overflow — справа есть то, что не видно: тень липкой колонки рисуется только тогда (иначе это шов,
    // обещающий скрытое содержимое там, где его нет). Без таймеров: ResizeObserver и scroll.
    const wrap = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
      const el = wrap.current;
      if (!el) return;
      const update = () => el.setAttribute("data-overflow", String(el.scrollWidth - el.clientWidth - el.scrollLeft > 1));
      update();
      el.addEventListener("scroll", update, { passive: true });
      const ro = new ResizeObserver(update);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
      return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
    }, []);
    return (
      // relative — не украшение: sr-only (position: absolute) без опорного предка внутри прокручиваемой
      // таблицы уезжает за край окна и даёт странице горизонтальную прокрутку. Здесь он обрезается.
      <div ref={wrap} className="group/tbl relative w-full overflow-x-auto">
        <table ref={ref} className={cn("w-full border-collapse text-[13px]", className)} {...props} />
      </div>
    );
  },
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => <thead ref={ref} className={className} {...props} />,
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => <tbody ref={ref} className={className} {...props} />,
);
TableBody.displayName = "TableBody";

const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr
      ref={ref}
      className={cn(
        "border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] last:border-b-0 hover:[--row-tint:color-mix(in_srgb,var(--flame-tip)_6%,transparent)]",
        ROW_TINT,
        className,
      )}
      {...props}
    />
  ),
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <th
      ref={ref}
      className={cn(
        "whitespace-nowrap border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-3.5 py-2 text-left text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-dim",
        className,
      )}
      {...props}
    />
  ),
);
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => <td ref={ref} className={cn("px-3.5 py-2.5 align-middle", className)} {...props} />,
);
TableCell.displayName = "TableCell";

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell };
