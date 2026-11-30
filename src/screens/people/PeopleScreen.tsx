import { useMemo, useRef, useState } from "react";
import { DataTable, columnHelper } from "../../components/DataTable";
import { confirm } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Input } from "../../components/ui/input";
import { ForbiddenGate } from "../Gate";
import { AuthRequiredError, ForbiddenError, api, errorMessage } from "../../lib/api";
import { currentUser } from "../../lib/auth";
import { usePoll } from "../../lib/poll";
import { toast } from "../../lib/toast";
import { cn } from "../../lib/utils";
import type { UserRecord } from "../../lib/types";

const REFRESH_MS = 30_000;
const DAY = 86_400_000;
const INACTIVE_DAYS = 30;

type Action = "admin" | "disabled" | "logout-all" | "ban-devices" | "delete";
type Filter = "all" | "admins" | "blocked" | "inactive";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "admins", label: "Админы" },
  { id: "blocked", label: "Заблокированные" },
  { id: "inactive", label: `Неактивные ${INACTIVE_DAYS}+ дней` },
];

/** 1 аккаунт, 2 аккаунта, 5 аккаунтов. */
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «Неактивен»: не заходил ни разу или последний вход был больше 30 дней назад. */
function isInactive(u: UserRecord, now: number): boolean {
  return u.lastSeen === null || now - u.lastSeen > INACTIVE_DAYS * DAY;
}

function formatDate(ts: number | null): string {
  return ts ? new Date(ts).toLocaleDateString("ru-RU") : "—";
}

function formatLastSeen(ts: number | null, now: number): string {
  if (!ts) return "никогда";
  const diff = now - ts;
  if (diff < 5 * 60_000) return "сейчас";
  const d = new Date(ts);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (ts >= startOfToday) return `сегодня, ${time}`;
  if (ts >= startOfToday - DAY) return `вчера, ${time}`;
  const days = Math.floor((startOfToday - ts) / DAY) + 1;
  if (days < INACTIVE_DAYS) return `${days} ${plural(days, "день", "дня", "дней")} назад`;
  return d.toLocaleDateString("ru-RU");
}

/** Что спросить, что отправить и что сказать в тосте — по каждому действию. */
function describe(u: UserRecord, action: Action) {
  const name = `«${u.username}»`;
  switch (action) {
    case "admin": {
      const on = !u.admin;
      return {
        confirm: on
          ? { title: "Выдать доступ в Админку?", body: `${name} сможет входить в Админку и управлять сервисами.`, confirmLabel: "Выдать доступ" }
          : { title: "Забрать доступ в Админку?", body: `${name} больше не сможет входить в Админку.`, confirmLabel: "Забрать доступ", danger: true },
        request: { method: "POST", body: { on } as { on: boolean } | undefined },
        done: (_: { count?: number }) => (on ? `${name} теперь админ` : `У ${name} забран доступ в Админку`),
      };
    }
    case "disabled": {
      const on = !u.disabled;
      return {
        confirm: on
          ? { title: "Заблокировать вход?", body: `${name} не сможет войти, открытые сессии закроются.`, confirmLabel: "Заблокировать", danger: true }
          : { title: "Разблокировать вход?", body: `${name} снова сможет войти.`, confirmLabel: "Разблокировать" },
        request: { method: "POST", body: { on } as { on: boolean } | undefined },
        done: (_: { count?: number }) => (on ? `Вход ${name} заблокирован` : `Вход ${name} разблокирован`),
      };
    }
    case "logout-all":
      return {
        confirm: { title: "Разлогинить везде?", body: `Все сессии ${name} на всех устройствах закроются, войти придётся заново.`, confirmLabel: "Разлогинить" },
        request: { method: "POST", body: undefined as { on: boolean } | undefined },
        done: (_: { count?: number }) => `${name} разлогинен на всех устройствах`,
      };
    case "ban-devices":
      return {
        confirm: {
          title: "Забанить устройства?",
          body: `Забанятся ВСЕ устройства, с которых ${name} когда-либо входил (по cookie: очистка cookies это обходит, но поднимает планку для повторной загрузки под новым аккаунтом).`,
          confirmLabel: "Забанить",
          danger: true,
        },
        request: { method: "POST", body: undefined as { on: boolean } | undefined },
        done: (data: { count?: number }) => `Забанено устройств: ${data?.count ?? 0}`,
      };
    case "delete":
      return {
        confirm: {
          title: `Удалить аккаунт ${name}?`,
          // Удаление безвозвратно и задевает данные во всех сервисах сразу.
          body: "Аккаунт удалится безвозвратно: данные в Auth и привязку к остальным сервисам не восстановить.",
          confirmLabel: "Удалить",
          danger: true,
          confirmWord: u.username,
        },
        request: { method: "DELETE", body: undefined as { on: boolean } | undefined },
        done: (_: { count?: number }) => `Аккаунт ${name} удалён`,
      };
  }
}

const col = columnHelper<UserRecord>();

export default function PeopleScreen() {
  const selfId = currentUser()?.id;
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [grantOpen, setGrantOpen] = useState(false);
  const loaded = useRef(false);

  // Контракт ошибок — в poll.ts: пока списка ещё нет, сбой рисуем сами
  // (EmptyState) и не пробрасываем; когда он есть — бросаем, и тост покажет usePoll.
  const refresh = usePoll(async () => {
    try {
      const res = await api<{ users?: UserRecord[] }>("/api/users");
      setUsers(res.users ?? []);
      setLoadError(null);
      loaded.current = true;
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      if (e instanceof ForbiddenError) return setForbidden(true);
      if (loaded.current) throw e;
      setLoadError(errorMessage(e));
    }
  }, REFRESH_MS);

  const now = useMemo(() => Date.now(), [users]);
  const all = useMemo(() => users ?? [], [users]);
  const counts = useMemo(
    () => ({ total: all.length, admins: all.filter(u => u.admin).length, blocked: all.filter(u => u.disabled).length }),
    [all],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter(u => {
      if (filter === "admins" && !u.admin) return false;
      if (filter === "blocked" && !u.disabled) return false;
      if (filter === "inactive" && !isInactive(u, now)) return false;
      if (!q) return true;
      return u.username.toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q) || u.id.toLowerCase().includes(q);
    });
  }, [all, query, filter, now]);

  async function run(u: UserRecord, action: Action) {
    // Над собой — всё, кроме «Разлогинить везде» (как в старой админке; сервер тоже не даст).
    if (u.id === selfId && action !== "logout-all") return;
    const d = describe(u, action);
    if (!(await confirm(d.confirm))) return;
    setBusyId(u.id);
    try {
      const data = await api<{ count?: number }>(
        `/api/users/${encodeURIComponent(u.id)}${action === "delete" ? "" : `/${action}`}`,
        {
          method: d.request.method,
          ...(d.request.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(d.request.body) } : {}),
        },
      );
      toast("success", d.done(data ?? {}));
      await refresh();
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      toast("error", `Не получилось: ${errorMessage(e)}`);
    } finally {
      setBusyId(null);
    }
  }

  // run читает только свежие u и selfId, поэтому колонки не пересоздаются от него.
  const runRef = useRef(run);
  runRef.current = run;

  const columns = useMemo(
    () => [
      col.accessor("username", {
        id: "account",
        header: "Аккаунт",
        sortFn: "text",
        cell: ({ row }) => {
          const u = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <span className="grid h-[26px] w-[26px] flex-none place-items-center rounded-lg bg-[color-mix(in_srgb,var(--flame-tip)_18%,transparent)] text-[11px] font-semibold text-accent-text" aria-hidden="true">
                {u.username.charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <div title={`ID ${u.id}`}>{u.username}</div>
                <div className="font-mono text-[11px] text-ink-dim">{u.email ?? "—"}</div>
              </div>
            </div>
          );
        },
      }),
      col.accessor(u => (u.disabled ? 2 : u.admin ? 1 : 0), {
        id: "status",
        header: "Статус",
        cell: ({ row }) => {
          const u = row.original;
          return (
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              {u.disabled ? <Badge variant="danger">заблокирован</Badge> : u.admin ? <Badge variant="admin">админ</Badge> : <Badge>обычный</Badge>}
              {u.disabled && u.admin && <Badge variant="admin">админ</Badge>}
              {u.id === selfId && <span className="text-[11.5px] text-ink-dim">· это вы</span>}
            </span>
          );
        },
      }),
      col.accessor(u => u.createdAt ?? 0, {
        id: "createdAt",
        header: "Регистрация",
        cell: ({ row }) => <span className="text-[12px] text-ink-dim">{formatDate(row.original.createdAt)}</span>,
      }),
      col.accessor(u => u.lastSeen ?? 0, {
        id: "lastSeen",
        header: "Последний вход",
        cell: ({ row }) => (
          <span className="text-[12px] text-ink-dim" title={row.original.lastSeen ? new Date(row.original.lastSeen).toLocaleString("ru-RU") : undefined}>
            {formatLastSeen(row.original.lastSeen, now)}
          </span>
        ),
      }),
      col.display({
        id: "actions",
        header: () => <span className="sr-only">Действия</span>,
        cell: ({ row }) => {
          const u = row.original;
          const self = u.id === selfId;
          const go = (a: Action) => () => void runRef.current(u, a);
          return (
            <div className="text-right">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" disabled={busyId === u.id} aria-label={`Действия: ${u.username}`}>
                    <span aria-hidden="true" className="text-base leading-none">⋯</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {self && <DropdownMenuLabel>Это вы: блокировать, банить и удалять себя нельзя</DropdownMenuLabel>}
                  <DropdownMenuItem disabled={self} onSelect={go("admin")}>{u.admin ? "Забрать доступ" : "Сделать админом"}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={go("logout-all")}>Разлогинить везде</DropdownMenuItem>
                  <DropdownMenuItem disabled={self} onSelect={go("disabled")}>{u.disabled ? "Разблокировать вход" : "Заблокировать вход"}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem danger disabled={self} onSelect={go("ban-devices")}>Забанить устройства</DropdownMenuItem>
                  <DropdownMenuItem danger disabled={self} onSelect={go("delete")}>Удалить аккаунт…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      }),
    ],
    [selfId, busyId, now],
  );

  if (forbidden) return <ForbiddenGate />;

  const summary = `${counts.total} ${plural(counts.total, "аккаунт", "аккаунта", "аккаунтов")} · ${counts.admins} ${plural(counts.admins, "админ", "админа", "админов")} · ${counts.blocked} ${plural(counts.blocked, "заблокирован", "заблокированы", "заблокированы")}`;
  const filtered = query.trim() !== "" || filter !== "all";

  let body;
  if (loadError !== null) {
    body = (
      <div className="p-6">
        {loadError === "HTTP 501"
          ? <EmptyState kind="unsupported" title="Управление людьми не настроено" text="В Админке не задан сервис входа (auth в SERVICES_JSON)." />
          : <EmptyState kind="error" text={loadError} action={{ label: "Повторить", onClick: () => void refresh() }} />}
      </div>
    );
  } else if (users === null) {
    body = <div className="p-6"><EmptyState kind="loading" /></div>;
  } else {
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-2.5">
          <Input
            type="search"
            className="w-60"
            placeholder="Логин, почта или ID"
            aria-label="Поиск по логину, почте или ID"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Фильтр">
            {FILTERS.map(f => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "rounded-full border px-3 py-0.5 text-[11.5px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
                  filter === f.id
                    ? "border-flame-tip bg-[color-mix(in_srgb,var(--flame-tip)_16%,transparent)] text-ink"
                    : "border-card-border text-ink-dim hover:text-ink",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          {filtered && <span className="ml-auto text-[12px] text-ink-dim">Показано {rows.length} из {counts.total}</span>}
        </div>
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={u => u.id}
          rowClassName={u => (u.id === selfId ? "bg-[color-mix(in_srgb,var(--flame-tip)_5%,transparent)]" : undefined)}
          empty={
            counts.total === 0
              ? <EmptyState kind="empty" title="Аккаунтов нет" />
              : <EmptyState kind="empty" title="Никого не нашлось" text="Попробуйте другой запрос или фильтр." action={{ label: "Сбросить", onClick: () => { setQuery(""); setFilter("all"); } }} />
          }
        />
      </>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-card-border bg-card">
      <div className="flex items-center gap-3 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-3">
        <div>
          <h1 className="m-0 text-base font-semibold text-ink">Люди</h1>
          <div className="text-[11.5px] text-ink-dim">{users === null ? "…" : summary}</div>
        </div>
        <Button variant="primary" className="ml-auto" disabled={users === null} onClick={() => setGrantOpen(true)}>
          Выдать доступ
        </Button>
      </div>
      {body}
      <GrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        candidates={all.filter(u => !u.admin)}
        onPick={u => { setGrantOpen(false); void run(u, "admin"); }}
      />
    </div>
  );
}

/** «Выдать доступ»: выбор среди существующих аккаунтов без доступа; создания аккаунтов нет. */
function GrantDialog({ open, onOpenChange, candidates, onPick }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: UserRecord[];
  onPick: (u: UserRecord) => void;
}) {
  const [q, setQ] = useState("");
  const shown = candidates.filter(u => {
    const s = q.trim().toLowerCase();
    return !s || u.username.toLowerCase().includes(s) || (u.email ?? "").toLowerCase().includes(s) || u.id.toLowerCase().includes(s);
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
