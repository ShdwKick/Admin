import type { ReactNode } from "react";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";

export type EmptyKind = "empty" | "loading" | "error" | "unsupported";

interface EmptyStateProps {
  kind: EmptyKind;
  /** Заголовок; без него — стандартный для вида. */
  title?: string;
  /** Пояснение под заголовком (причина ошибки, подсказка). */
  text?: ReactNode;
  /** Кнопка действия: «Повторить» у ошибки, «Сбросить фильтры» у пустого. */
  action?: { label: string; onClick: () => void };
  className?: string;
}

const DEFAULT_TITLE: Record<EmptyKind, string> = {
  empty: "Здесь пока пусто",
  loading: "Загружаю…",
  error: "Не получилось загрузить",
  unsupported: "У этого сервиса такого нет",
};

// Четыре вида различаются формой значка и обводкой, а не только цветом:
//   empty       — пустой лоток, сплошная нейтральная обводка;
//   loading     — вращающееся кольцо, без обводки;
//   error       — красный треугольник с «!», красная тонкая обводка;
//   unsupported — перечёркнутый круг, ПУНКТИРНАЯ обводка — «так задумано, это не сбой».
const ICON: Record<EmptyKind, ReactNode> = {
  empty: <path d="M3 13l2.2-6.5A2 2 0 0 1 7.1 5h9.8a2 2 0 0 1 1.9 1.5L21 13M3 13v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4M3 13h5l1.5 2.5h5L16 13h5" />,
  loading: <path d="M12 3a9 9 0 1 0 9 9" />,
  error: <path d="M12 4.2L21.2 20H2.8L12 4.2zM12 10v4.2M12 17.2v.01" />,
  unsupported: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8" />,
};

const FRAME: Record<EmptyKind, string> = {
  empty: "border border-card-border",
  loading: "border border-transparent",
  error: "border border-danger-solid",
  unsupported: "border border-dashed border-card-border",
};

const TONE: Record<EmptyKind, string> = {
  empty: "text-ink-dim",
  loading: "text-accent-text",
  error: "text-danger-text",
  unsupported: "text-ink-dim",
};

export function EmptyState({ kind, title, text, action, className }: EmptyStateProps) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      data-kind={kind}
      className={cn("mx-auto flex max-w-md flex-col items-center gap-2 rounded-2xl px-6 py-10 text-center", FRAME[kind], className)}
    >
      <svg
        width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        className={cn(TONE[kind], kind === "loading" && "animate-spin")}
      >
        {ICON[kind]}
      </svg>
      <p className={cn("m-0 text-sm font-medium", kind === "error" ? "text-danger-text" : "text-ink")}>{title ?? DEFAULT_TITLE[kind]}</p>
      {text && <p className="m-0 text-[13px] text-ink-dim">{text}</p>}
      {action && (
        <Button size="sm" className="mt-2" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
