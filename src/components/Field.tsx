import { useId } from "react";
import { Input } from "./ui/input";
import { cn } from "../lib/utils";

/** Поле формы с видимой подписью над ним (подписи-placeholder исчезают при вводе и не читаются как подпись). */
export function Field({ label, hint, className, ...rest }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-xs text-ink-dim [overflow-wrap:anywhere]">{label}</label>
      <Input id={id} {...rest} />
      {hint && <span className="text-[11px] text-ink-dim">{hint}</span>}
    </div>
  );
}
