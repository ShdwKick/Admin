import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export interface ConfirmOptions {
  title: string;
  body: ReactNode;
  /** Опасное действие: кнопка подтверждения красная. */
  danger?: boolean;
  /** Слово, которое нужно набрать точь-в-точь (логин при удалении), иначе кнопка не включится. */
  confirmWord?: string;
  /** Текст кнопки подтверждения; по умолчанию «Подтвердить». */
  confirmLabel?: string;
}

interface Pending extends ConfirmOptions {
  /** Номер вызова: ключ для тела диалога, чтобы набранное слово не переезжало в следующий confirm(). */
  id: number;
  resolve: (ok: boolean) => void;
}

let pending: Pending | null = null;
let nextId = 1;
let setHost: ((p: Pending | null) => void) | null = null;

/**
 * Свой диалог подтверждения вместо window.confirm/prompt. Резолвится true —
 * подтвердили, false — отмена, Esc, клик мимо или другой confirm() поверх.
 * Без смонтированного <ConfirmHost /> (main.tsx) отвечает false: «не подтверждено»
 * безопаснее, чем молча выполнить.
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise(resolve => {
    pending?.resolve(false); // один диалог за раз
    if (!setHost) return resolve(false);
    pending = { ...options, id: nextId++, resolve };
    setHost(pending);
  });
}

/** Показывает диалог, который просит confirm(). Монтируется один раз (main.tsx). */
export function ConfirmHost() {
  const [current, setCurrent] = useState<Pending | null>(null);
  useEffect(() => {
    setHost = setCurrent;
    return () => { setHost = null; };
  }, []);

  const finish = (ok: boolean) => {
    if (!current) return;
    if (pending === current) pending = null;
    current.resolve(ok);
    setCurrent(null);
  };

  return (
    <Dialog open={current !== null} onOpenChange={open => { if (!open) finish(false); }}>
      {current && <ConfirmBody key={current.id} opts={current} onDone={finish} />}
    </Dialog>
  );
}

function ConfirmBody({ opts, onDone }: { opts: ConfirmOptions; onDone: (ok: boolean) => void }) {
  const [typed, setTyped] = useState("");
  const matches = opts.confirmWord === undefined || typed === opts.confirmWord;
  const submit = () => { if (matches) onDone(true); };

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{opts.title}</DialogTitle>
        <DialogDescription asChild>
          <div>{opts.body}</div>
        </DialogDescription>
      </DialogHeader>
      {opts.confirmWord !== undefined && (
        <label className="flex flex-col gap-1.5 text-[13px] text-ink-dim">
          <span>
            Чтобы подтвердить, наберите <b className="font-semibold text-ink">{opts.confirmWord}</b>
          </span>
          <Input
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={e => setTyped(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
            aria-label={`Наберите ${opts.confirmWord} для подтверждения`}
          />
        </label>
      )}
      <DialogFooter>
        <Button onClick={() => onDone(false)}>Отмена</Button>
        <Button variant={opts.danger ? "danger" : "primary"} disabled={!matches} onClick={submit}>
          {opts.confirmLabel ?? "Подтвердить"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
