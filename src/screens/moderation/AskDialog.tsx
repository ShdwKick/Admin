import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";

export interface AskOptions {
  title: string;
  body: ReactNode;
  /** Подпись поля ввода. */
  label: string;
  /** Что уже написано в поле (алиас категории). */
  initial?: string;
  confirmLabel: string;
  /** Опасное действие: кнопка красная. */
  danger?: boolean;
}

/** Строка из поля (может быть пустой — поле необязательное) или null, если отменили. */
export type Ask = (options: AskOptions) => Promise<string | null>;

interface Pending extends AskOptions {
  id: number;
  resolve: (value: string | null) => void;
}

/**
 * Вопрос с одним необязательным полем — на месте старого prompt() (причина отказа,
 * алиас категории). confirm() из ConfirmDialog полей ввода не умеет: у него только
 * «наберите слово». Диалог рисуется самим экраном (возвращаемый узел вставить в
 * разметку); другой вопрос поверх прежнего отменяет его (null), как и у confirm().
 */
export function useAsk(): [Ask, ReactNode] {
  const [current, setCurrent] = useState<Pending | null>(null);
  const ref = useRef<Pending | null>(null);
  const nextId = useRef(1);
  // Кто был в фокусе, когда спросили (кнопка строки): сюда фокус вернётся при закрытии — у Radix-диалога без Trigger сам он уходит на body.
  const opener = useRef<HTMLElement | null>(null);

  const finish = useCallback((p: Pending, value: string | null) => {
    if (ref.current === p) { ref.current = null; setCurrent(null); }
    p.resolve(value);
  }, []);

  const ask = useCallback<Ask>(options => new Promise(resolve => {
    ref.current?.resolve(null);
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const p: Pending = { ...options, id: nextId.current++, resolve };
    ref.current = p;
    setCurrent(p);
  }), []);

  // Экран закрыли, пока вопрос открыт: отмена, а не вечно висящий промис.
  useEffect(() => () => { ref.current?.resolve(null); ref.current = null; }, []);

  const node = (
    <Dialog open={current !== null} onOpenChange={open => { if (!open && current) finish(current, null); }}>
      {current && <AskBody key={current.id} opts={current} opener={opener} onDone={v => finish(current, v)} />}
    </Dialog>
  );
  return [ask, node];
}

function AskBody({ opts, opener, onDone }: { opts: AskOptions; opener: RefObject<HTMLElement | null>; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? "");
  return (
    <DialogContent onCloseAutoFocus={e => { e.preventDefault(); if (opener.current?.isConnected) opener.current.focus(); }}>
      <DialogHeader>
        <DialogTitle>{opts.title}</DialogTitle>
        <DialogDescription asChild>
          <div>{opts.body}</div>
        </DialogDescription>
      </DialogHeader>
      <label className="flex flex-col gap-1.5 text-[13px] text-ink-dim">
        <span>{opts.label}</span>
        <Input
          autoComplete="off"
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); onDone(value); } }}
        />
      </label>
      <DialogFooter>
        <Button onClick={() => onDone(null)}>Отмена</Button>
        <Button variant={opts.danger ? "danger" : "primary"} onClick={() => onDone(value)}>{opts.confirmLabel}</Button>
      </DialogFooter>
    </DialogContent>
  );
}
