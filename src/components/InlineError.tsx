import type { ReactNode } from "react";

/** Ошибка действия на месте результата (как у старой панели): красная рамка, role=alert. */
export function InlineError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 rounded-xl border border-danger-solid px-4 py-3 text-[13px] text-danger-text [overflow-wrap:anywhere]">
      {children}
    </p>
  );
}
