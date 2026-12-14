import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { ForbiddenGate } from "../Gate";
import { AuthRequiredError, ForbiddenError, HttpError, api, dataAt, errorMessage, freshInit } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import { cn } from "../../lib/utils";
import { QUEUE_TYPES, type ModerationFailure, type ModerationQueue, type ModerationResponse, type QueueType, type Stamped, type UserRecord } from "../../lib/types";
import { useRowActions } from "./actions";
import { useAsk } from "./AskDialog";
import { pill } from "../../components/pill";
import { PhotoDialog } from "./PhotoDialog";
import { QueueSection, type Scope } from "./QueueSection";
import { countUnreadable, findItem, toRows, type Row } from "./items";

const REFRESH_MS = 30_000;
/** Логины меняются редко: список аккаунтов перечитываем не чаще раза в минуту и только когда в очереди встретился неизвестный id. */
const USERS_RETRY_MS = 60_000;

const typeWords: Record<string, string> = { "room-uploads": "загрузки в комнату", photos: "заявки на публикацию", categories: "категории" };

/** Какие очереди (по типам) покрывает отказ; без поля types — все. */
const coversType = (f: ModerationFailure, t: QueueType) => !Array.isArray(f.types) || f.types.includes(t);

/**
 * Как «Люди» и «Логи»: 403 заменяет экран на «нет доступа» вместе с его опросом —
 * экран опрашивает свою ручку, поэтому гейт держит он сам, а не оболочка.
 */
export default function ModerationScreen() {
  const [forbidden, setForbidden] = useState(false);
  if (forbidden) return <ForbiddenGate />;
  return <ModerationView onForbidden={() => setForbidden(true)} />;
}

const NO_QUEUES: ModerationQueue[] = [];
const NO_FAILED: ModerationFailure[] = [];

type Loaded = Stamped<{ queues: ModerationQueue[]; failed: ModerationFailure[] }>;

/**
 * Сами очереди: опрос, фильтр, таблицы, диалоги. Без serviceId — сводный экран «Модерация». С serviceId —
 * очереди одного сервиса на его странице (screens/service/ModerationTool): тот же код и тот же запрос
 * /api/moderation (он отдаёт очереди всех сервисов разом и делит кэш со сводным экраном), сужение — фильтр на
 * клиенте; ряда выбора сервисов и заголовка нет (он у страницы сервиса), отказ чужих сервисов не показывается.
 * serviceId читается на каждом рендере (не только при монтировании), но страница сервиса и так пересоздаёт
 * экран целиком при смене сервиса (key), так что состояние (открытая строка, занятые действия) не переезжает.
 * onForbidden — 403 заменяет не экран, а то, что решит вызывающий (оболочку или экран «Модерация»).
 * onStatsChanged — страница сервиса перечитывает свою статистику после действия над очередью.
 */
export function ModerationView({ onForbidden, serviceId, onStatsChanged }: { onForbidden: () => void; serviceId?: string; onStatsChanged?: () => void }) {
  const { pulse, adjustPending, refreshAfterAction } = usePulse();
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<{ status?: number; message: string } | null>(null);
  const [users, setUsers] = useState<Map<string, UserRecord>>(() => new Map());
  const usersRef = useRef(users);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusyState] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);
  const dataRef = useRef<Loaded | null>(null); // свежие данные для removeRow: он должен ответить сразу, а не через setState
  const usersAt = useRef(0);
  const [ask, askDialog] = useAsk();
  const statsChangedRef = useRef(onStatsChanged);
  statsChangedRef.current = onStatsChanged;

  // Сколько раз действие меняло очереди (см. useRowActions: ушёл запрос, пришёл ответ). Список,
  // начатый до этого, показывает очередь ДО действия и вернул бы разобранную строку на место
  // (то же, что у оболочки со счётчиком): такой ответ отбрасываем, а после действия спрашиваем заново.
  const epoch = useRef(0);
  const listStale = useRef(false);

  // Единственный опрос — usePoll (контракт ошибок в poll.ts): пока данных нет, сбой рисуем
  // сами и не пробрасываем; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(async manual => {
    try {
      const started = epoch.current;
      const res = await api<ModerationResponse>("/api/moderation", freshInit(manual));
      if (!Array.isArray(res?.queues)) throw new Error("неожиданный ответ /api/moderation");
      const queues = res.queues
        .filter(q => q && QUEUE_TYPES.includes(q.type) && typeof q.serviceId === "string")
        .map(q => ({ ...q, items: Array.isArray(q.items) ? q.items : [] }));
      const failed = Array.isArray(res.failed) ? res.failed : [];
      await loadUsers(queues);
      if (epoch.current !== started) { listStale.current = true; return; }
      listStale.current = false;
      const fresh = { queues, failed, at: dataAt(res) };
      dataRef.current = fresh;
      setData(fresh);
      setLoadError(null);
      loaded.current = true;
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      if (e instanceof ForbiddenError) return onForbidden();
      if (loaded.current) throw e;
      setLoadError({ status: e instanceof HttpError ? e.status : undefined, message: errorMessage(e) });
    }
  }, REFRESH_MS);

  /**
   * Логины для «Загрузил»: один список на экран, а не запрос на каждое открытие фото — логин нужен и в
   * таблице, и в диалоге, а список аккаунтов мал и меняется редко. Не ответил (нет Auth, 5xx) — молча
   * остаются голые ID: имя не стоит того, чтобы ронять очередь. Вход и права — как везде.
   */
  async function loadUsers(queues: ModerationQueue[]) {
    const now = Date.now();
    if (now - usersAt.current < USERS_RETRY_MS) return;
    const unknownOwner = (m: Map<string, UserRecord>) =>
      queues.some(q => q.items.some(i => i && typeof i === "object" && [i.ownerUserId, i.createdBy].some(v => typeof v === "string" && v && !m.has(v))));
    if (usersAt.current !== 0 && !unknownOwner(usersRef.current)) return;
    usersAt.current = now;
    try {
      const res = await api<{ users?: UserRecord[] }>("/api/users");
      const map = new Map((Array.isArray(res?.users) ? res.users : []).map(u => [u.id, u] as const));
      usersRef.current = map;
      setUsers(map);
    } catch (e) {
      if (e instanceof AuthRequiredError || e instanceof ForbiddenError) throw e;
    }
  }

  /** Свежий список после действия; если refresh() присоединился к запросу, начатому до действия (его ответ отброшен), — ещё один. */
  const settle = useCallback(async () => {
    const ok = await refresh(false);
    if (ok && listStale.current) await refresh(false);
    await refreshAfterAction();
    statsChangedRef.current?.();
  }, [refresh, refreshAfterAction]);

  const setBusy = useCallback((key: string, on: boolean) => {
    setBusyState(prev => {
      const next = new Set(prev);
      if (on) next.add(key); else next.delete(key);
      return next;
    });
  }, []);
  const act = useRowActions({
    ask,
    onForbidden,
    setBusy,
    touch: () => { epoch.current += 1; },
    removeRow: row => {
      const cur = dataRef.current;
      const item = cur && findItem(cur.queues, row);
      if (!cur || !item) return false;
      const next = { ...cur, queues: cur.queues.map(q => (q.serviceId === row.serviceId && q.type === row.type ? { ...q, items: q.items.filter(i => i !== item) } : q)) };
      dataRef.current = next;
      setData(next);
      return true;
    },
    setNotForKids: (row, value) => {
      const cur = dataRef.current;
      const item = cur && findItem(cur.queues, row);
      if (!cur || !item) return;
      const next = { ...cur, queues: cur.queues.map(q => (q.serviceId === row.serviceId && q.type === row.type ? { ...q, items: q.items.map(i => (i === item ? { ...i, notForKids: value } : i)) } : q)) };
      dataRef.current = next;
      setData(next);
    },
    adjustPending,
    settle,
  });
  const onAct = useCallback((a: Parameters<typeof act>[0], r: Row) => void act(a, r), [act]);
  const opener = useRef<HTMLElement | null>(null);
  const onOpen = useCallback((r: Row) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenKey(r.key);
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(true); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  const nameOf = useCallback((id: string) => pulse.services.find(s => s.id === id)?.name ?? id, [pulse.services]);
  const baseUrlOf = useCallback((id: string) => pulse.services.find(s => s.id === id)?.baseUrl || undefined, [pulse.services]);

  const queues = data?.queues ?? NO_QUEUES;
  const failedAll = data?.failed ?? NO_FAILED;
  const failed = useMemo(() => (serviceId === undefined ? failedAll : failedAll.filter(f => f.serviceId === serviceId)), [failedAll, serviceId]);
  const allRows = useMemo(() => toRows(queues), [queues]);

  // Сервис попадает в фильтр, если у него есть хоть одна очередь или хоть одна не получена (тогда мы не знаем,
  // ведёт ли он её). Ответивший 404 по всем трём — нет ни там ни там, его в фильтре нет.
  const options = useMemo(() => {
    const ids = new Set<string>([...queues.map(q => q.serviceId), ...failed.map(f => f.serviceId)]);
    const known = pulse.services.map(s => s.id).filter(id => ids.has(id));
    return [...known, ...[...ids].filter(id => !known.includes(id))];
  }, [queues, failed, pulse.services]);
  // Выбранный, но пропавший сервис не должен тихо оставлять пустой экран без кнопки, которой его снять.
  const selected = serviceId ?? (selectedId !== null && options.includes(selectedId) ? selectedId : null);
  useEffect(() => { if (serviceId === undefined && data && selectedId !== null && !options.includes(selectedId)) setSelectedId(null); }, [serviceId, data, options, selectedId]);

  const rowsByType = (t: QueueType) => allRows.filter(r => r.type === t && (selected === null || r.serviceId === selected));
  const scopeOf = (t: QueueType): Scope => ({
    selected: selected === null ? null : { id: selected, name: nameOf(selected) },
    answered: queues.filter(q => q.type === t && (selected === null || q.serviceId === selected)).map(q => q.serviceId),
    failed: failed.filter(f => coversType(f, t) && (selected === null || f.serviceId === selected)).map(f => ({ name: nameOf(f.serviceId), error: f.error })),
  });

  const openRow = openKey === null ? null : allRows.find(r => r.key === openKey) ?? null;

  let body;
  if (loadError !== null) {
    body = <EmptyState kind="error" text={loadError.message} action={{ label: "Повторить", onClick: () => void refresh(true) }} />;
  } else if (data === null) {
    body = <EmptyState kind="loading" />;
  } else {
    body = (
      <>
        {failed.length > 0 && (
          <section role="status" aria-label="Очереди, которые не получены" className="rounded-xl border border-warn-solid px-4 py-2.5 text-[13px]">
            <p className="m-0 font-medium text-warn-text">
              <span aria-hidden="true" className="mr-1.5 text-[10px]">◆</span>
              Часть очередей не получена ({failed.length}): в списках их заявок нет, число в меню занижено.
            </p>
            <ul className="m-0 mt-1 list-none p-0">
              {failed.map((f, i) => (
                <li key={`${i}|${f.serviceId}`} className="flex flex-wrap items-baseline gap-x-2 py-0.5">
                  <span className="text-[15px]"><ServiceMarkSlot id={f.serviceId} /></span>
                  <span className="font-medium text-ink">{nameOf(f.serviceId)}</span>
                  <span className="text-xs text-ink-dim">
                    {Array.isArray(f.types) && f.types.length ? f.types.map(t => typeWords[t] ?? t).join(", ") : "все очереди"}
                  </span>
                  <span className="min-w-0 break-words text-xs text-ink-dim">— {f.error}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {serviceId === undefined && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Сервис">
          <button type="button" aria-pressed={selected === null} onClick={() => setSelectedId(null)} className={pill(selected === null)}>Все сервисы</button>
          {options.map(id => (
            <button key={id} type="button" aria-pressed={selected === id} onClick={() => setSelectedId(id)} className={cn(pill(selected === id), "inline-flex items-center gap-1.5")}>
              <span className="text-[13px]"><ServiceMarkSlot id={id} /></span>{nameOf(id)}
            </button>
          ))}
        </div>}

        {QUEUE_TYPES.map(t => (
          <QueueSection
            key={t}
            type={t}
            rows={rowsByType(t)}
            scope={scopeOf(t)}
            unreadable={countUnreadable(queues, t, selected)}
            nameOf={nameOf}
            baseUrlOf={baseUrlOf}
            users={users}
            busy={busy}
            onAct={onAct}
            onOpen={onOpen}
            serviceId={serviceId}
          />
        ))}
      </>
    );
  }

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {serviceId === undefined && (
          <>
            <h1 className="m-0 text-2xl font-semibold text-accent-text">Модерация</h1>
            <span className="text-xs text-ink-dim">очереди всех сервисов, по типам</span>
          </>
        )}
        {data && <span className="ml-auto text-xs text-ink-dim" title="Данные не новее этого времени: так давно взяты самые старые из ответов сервисов (ответ мог прийти из кэша Админки, он живёт 10 с)">Обновлено: {formatDateTime(data.at)}</span>}
        <Button size="sm" variant="ghost" className={data ? undefined : "ml-auto"} onClick={() => void onRefresh()} disabled={refreshing}>
          {refreshing ? "Обновляю…" : "Обновить"}
        </Button>
      </div>
      {body}
      <PhotoDialog
        row={openRow}
        baseUrl={openRow ? baseUrlOf(openRow.serviceId) : undefined}
        serviceName={openRow ? nameOf(openRow.serviceId) : ""}
        users={users}
        busy={openRow ? busy.has(openRow.key) : false}
        opener={opener}
        onClose={() => setOpenKey(null)}
        onAct={onAct}
      />
      {askDialog}
    </div>
  );
}
