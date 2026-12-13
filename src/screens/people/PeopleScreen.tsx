import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { confirm } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Input } from "../../components/ui/input";
import { PEOPLE_QUERY_PARAM } from "../../components/sections";
import { GrantDialog } from "./GrantDialog";
import { ForbiddenGate } from "../Gate";
import { actionFailText } from "../../lib/actionFail";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { currentUser } from "../../lib/auth";
import { usePoll } from "../../lib/poll";
import { toast } from "../../lib/toast";
import { DAY, formatDate, formatDateTime, formatLastSeen, plural } from "../../lib/format";
import { cn } from "../../lib/utils";
import type { UserRecord } from "../../lib/types";

const REFRESH_MS = 30_000;
/** Параметр адреса со строкой поиска (имя — в sections.ts, его ставит палитра) и метка записи, сделанной набором (см. PeopleLive). */
const QUERY_PARAM = PEOPLE_QUERY_PARAM;
const TYPED = "peopleTyped";
const URL_WRITE_MS = 250;
const INACTIVE_DAYS = 30;

type Action = "admin" | "disabled" | "logout-all" | "ban-devices" | "delete";
type Filter = "all" | "admins" | "blocked" | "inactive";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "admins", label: "Админы" },
  { id: "blocked", label: "Заблокированные" },
  { id: "inactive", label: `Неактивные ${INACTIVE_DAYS}+ дней` },
];

/** «Неактивен»: не заходил ни разу или последний вход был больше 30 дней назад. */
function isInactive(u: UserRecord, now: number): boolean {
  return u.lastSeen === null || now - u.lastSeen > INACTIVE_DAYS * DAY;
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
          confirmWord: u.username || u.id,
        },
        request: { method: "DELETE", body: undefined as { on: boolean } | undefined },
        done: (_: { count?: number }) => `Аккаунт ${name} удалён`,
      };
  }
}

/**
 * Как и Shell: 403 (права сняли) заменяет экран на «нет доступа» вместе с его
 * опросом — PeopleLive размонтируется и опрос умирает. Вернуться можно только
 * через «Выйти» и новый вход: claim живёт в токене.
 */
export default function PeopleScreen() {
  const [forbidden, setForbidden] = useState(false);
  if (forbidden) return <ForbiddenGate />;
  return <PeopleLive onForbidden={() => setForbidden(true)} />;
}

function PeopleLive({ onForbidden }: { onForbidden: () => void }) {
  const selfId = currentUser()?.id;
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [loadError, setLoadError] = useState<{ status?: number; message: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Строка поиска адресуема: /people?q=<логин> (так сюда ведёт командная палитра). Набор меняет своё состояние,
  // а адрес — ЗАМЕНОЙ записи, не новой: иначе «назад» отматывало бы буквы. Запись, сделанную набором (замена, помеченная
  // в state адреса), не перечитываем (быстрый набор не откатится к отстающему адресу); любой другой
  // переход (палитра при уже открытом экране, «назад»/«вперёд») меняет параметр, а компонент не
  // перемонтируется, поэтому его надо заметить явно.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navType = useNavigationType();
  const [query, setQueryState] = useState(() => params.get(QUERY_PARAM) ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  // Адрес пишем с задержкой: браузеры ограничивают частоту replaceState (порядка сотни вызовов за 30 с), а на
  // каждую клавишу он не нужен. Поле при этом обновляется сразу.
  const writeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
  const setQuery = (v: string) => {
    setQueryState(v);
    clearTimeout(writeTimer.current);
    writeTimer.current = setTimeout(() => {
      const next = new URLSearchParams(paramsRef.current);
      if (v === "") next.delete(QUERY_PARAM); else next.set(QUERY_PARAM, v);
      setParamsRef.current(next, { replace: true, state: { [TYPED]: true } });
    }, URL_WRITE_MS);
  };
  // Уход с экрана: отложенная запись не должна переписать чужой адрес.
  useEffect(() => () => clearTimeout(writeTimer.current), []);
  const externalQuery = params.get(QUERY_PARAM) ?? "";
  // «Назад»/«вперёд» (POP) на запись, сделанную набором, — тоже внешний переход: она хранит чужую строку.
  const typed = navType === "REPLACE" && (location.state as Record<string, unknown> | null)?.[TYPED] === true;
  useEffect(() => {
    if (typed) return;
    clearTimeout(writeTimer.current); // внешний переход важнее недописанного адреса
    setQueryState(externalQuery);
    // Человек, к которому привела палитра, не должен прятаться за прежним фильтром («Админы» и т. п.).
    if (externalQuery !== "") setFilter("all");
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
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
      if (e instanceof ForbiddenError) return onForbidden();
      if (loaded.current) throw e;
      setLoadError({ status: e instanceof HttpError ? e.status : undefined, message: errorMessage(e) });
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
      return (u.username ?? "").toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q) || (u.id ?? "").toLowerCase().includes(q);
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
      // Сначала обновить список, потом сказать об успехе: иначе при упавшем
      // обновлении «готово» и «не удалось обновить» придут в обратном порядке.
      await refresh();
      toast("success", d.done(data ?? {}));
    } catch (e) {
      // run зовут без await (из обработчиков меню), так что бросать отсюда нельзя —
      // промис никто не поймает. Кончился вход — тот же путь, что у опроса: на SSO.
      const text = actionFailText(e, onForbidden);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    } finally {
      setBusyId(null);
    }
  }

  // run читает только свежие u и selfId, поэтому колонки не пересоздаются от него.
  const runRef = useRef(run);
  runRef.current = run;

  const columns = useMemo<DataColumn<UserRecord>[]>(
    () => [
      {
        id: "account",
        header: "Аккаунт",
        value: u => u.username ?? "",
        sort: "text",
        cell: u => (
          <div className="flex min-w-[10rem] max-w-[15rem] items-center gap-2.5">
            <span className="grid h-[26px] w-[26px] flex-none place-items-center rounded-lg bg-[color-mix(in_srgb,var(--flame-tip)_18%,transparent)] text-[11px] font-semibold text-accent-text" aria-hidden="true">
              {(u.username ?? "").charAt(0).toUpperCase() || "?"}
            </span>
            <div className="min-w-0">
              <div className="truncate" title={`${u.username ?? ""} · ID ${u.id}`}>{u.username ?? "—"}</div>
              <div className="truncate font-mono text-[11px] text-ink-dim" title={u.email ?? undefined}>{u.email ?? "—"}</div>
            </div>
          </div>
        ),
      },
      {
        id: "status",
        header: "Статус",
        value: u => (u.disabled ? 2 : u.admin ? 1 : 0),
        sort: "number",
        cell: u => (
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            {u.disabled ? <Badge variant="danger">заблокирован</Badge> : u.admin ? <Badge variant="admin">админ</Badge> : <Badge>обычный</Badge>}
            {u.disabled && u.admin && <Badge variant="admin">админ</Badge>}
            {u.id === selfId && <span className="text-[11.5px] text-ink-dim">· это вы</span>}
          </span>
        ),
      },
      {
        id: "createdAt",
        header: "Регистрация",
        value: u => u.createdAt ?? 0,
        sort: "number",
        cell: u => <span className="text-[12px] text-ink-dim">{formatDate(u.createdAt)}</span>,
      },
      {
        id: "lastSeen",
        header: "Последний вход",
        value: u => u.lastSeen ?? 0,
        sort: "number",
        cell: u => (
          <span className="text-[12px] text-ink-dim" title={u.lastSeen ? formatDateTime(u.lastSeen) : undefined}>
            {formatLastSeen(u.lastSeen, now)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "Действия",
        hideHeader: true,
        cell: u => {
          const self = u.id === selfId;
          const go = (a: Action) => () => void runRef.current(u, a);
          return (
            <div className="text-right">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" disabled={busyId === u.id} aria-label={`Действия: ${u.username ?? u.id}`}>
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
      },
    ],
    [selfId, busyId, now],
  );

  const summary = `${counts.total} ${plural(counts.total, "аккаунт", "аккаунта", "аккаунтов")} · ${counts.admins} ${plural(counts.admins, "админ", "админа", "админов")} · ${counts.blocked} ${plural(counts.blocked, "заблокирован", "заблокированы", "заблокировано")}`;
  const filtered = query.trim() !== "" || filter !== "all";

  let body;
  if (loadError !== null) {
    body = (
      <div className="p-6">
        {loadError.status === 501
          ? <EmptyState kind="unsupported" title="Управление людьми не настроено" text="В Админке не задан сервис входа (auth в SERVICES_JSON)." />
          : <EmptyState kind="error" text={loadError.message} action={{ label: "Повторить", onClick: () => void refresh() }} />}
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
          label="Аккаунты"
          columns={columns}
          rows={rows}
          getRowId={u => u.id}
          rowTint={u => (u.id === selfId ? "color-mix(in srgb, var(--flame-tip) 5%, transparent)" : undefined)}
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-3">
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
