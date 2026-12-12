import type { ReactNode } from "react";

/** Заголовок инструмента и однострочное пояснение, что он делает. */
export function ToolHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="m-0 text-[15px] font-semibold text-ink">{title}</h2>
      {children && <p className="m-0 text-[13px] text-ink-dim">{children}</p>}
    </div>
  );
}
