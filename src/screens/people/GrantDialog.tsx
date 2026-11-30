import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import type { UserRecord } from "../../lib/types";

/** «Выдать доступ»: выбор среди существующих аккаунтов без доступа; создания аккаунтов нет. */
export function GrantDialog({ open, onOpenChange, candidates, onPick }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: UserRecord[];
  onPick: (u: UserRecord) => void;
}) {
  const [q, setQ] = useState("");
  const shown = candidates.filter(u => {
    const s = q.trim().toLowerCase();
    return !s || (u.username ?? "").toLowerCase().includes(s) || (u.email ?? "").toLowerCase().includes(s) || (u.id ?? "").toLowerCase().includes(s);
  });
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) setQ(""); onOpenChange(o); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Выдать доступ в Админку</DialogTitle>
          <DialogDescription>Выберите аккаунт, которому нужен доступ. Новые аккаунты здесь не создаются.</DialogDescription>
        </DialogHeader>
        <Input placeholder="Логин, почта или ID" aria-label="Найти аккаунт" value={q} onChange={e => setQ(e.target.value)} />
        <ul className="m-0 flex max-h-64 list-none flex-col gap-0.5 overflow-y-auto p-0">
          {shown.map(u => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => { setQ(""); onPick(u); }}
                className="flex w-full flex-col items-start rounded-lg px-3 py-1.5 text-left hover:bg-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip"
              >
                <span className="text-[13px]">{u.username}</span>
                <span className="font-mono text-[11px] text-ink-dim">{u.email ?? "—"}</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="px-3 py-4 text-center text-[13px] text-ink-dim">
              {candidates.length === 0 ? "Все аккаунты уже админы" : "Никого не нашлось"}
            </li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
