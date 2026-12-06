import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { ForbiddenGate } from "../Gate";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { DAY, formatDateTime, plural } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import { cn } from "../../lib/utils";
import type { LogEntry, LogsResponse } from "../../lib/types";

const LIMIT = 200;
const HOUR = 3_600_000;

type Level = "all" | "warn" | "error";
const LEVELS: { id: Level; label: string; param?: string }[] = [
  { id: "all", label: "Все уровни" },
  { id: "warn", label: "Предупреждения и ошибки", param: "warn,error" },
  { id: "error", label: "Только ошибки", param: "error" },
];

/** Период — «сколько назад от сейчас»; окно скользит вместе с обновлением. */
const PERIODS: { id: string; label: string; ms: number | null }[] = [
  { id: "all", label: "Весь период", ms: null },
  { id: "1h", label: "Час", ms: HOUR },
  { id: "6h", label: "6 часов", ms: 6 * HOUR },
  { id: "24h", label: "Сутки", ms: DAY },
  { id: "7d", label: "7 дней", ms: 7 * DAY },
];

// Те же варианты, что у старого экрана, без пятисекундного: чаще 10 с не опрашиваем.
const INTERVALS = [
  { ms: 10_000, label: "10 с" },
  { ms: 30_000, label: "30 с" },
  { ms: 60_000, label: "60 с" },
];

const LEVEL_VIEW: Record<string, { word: string; cls: string; row?: string }> = {
  error: { word: "ошибка", cls: "border-danger-solid text-danger-text", row: "bg-[color-mix(in_srgb,var(--danger-solid)_8%,transparent)]" },
  warn: { word: "предупреждение", cls: "border-warn-solid text-warn-text", row: "bg-[color-mix(in_srgb,var(--warn-solid)_7%,transparent)]" },
  info: { word: "инфо", cls: "border-card-border text-ink-dim" },
};

const pill = (on: boolean) =>
  cn(
    "rounded-full border px-3 py-0.5 text-[11.5px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
    on ? "border-flame-tip bg-[color-mix(in_srgb,var(--flame-tip)_16%,transparent)] text-ink" : "border-card-border text-ink-dim hover:text-ink",
  );

const selectCls =
  "h-7 rounded-lg border border-card-border bg-card px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip disabled:opacity-45";

/** meta как в старом экране: JSON одной строкой; пустая запись (null) — ничего. */
// Автообновление переживает уход с экрана и возврат (в пределах вкладки): человек включил
// его, чтобы следить, а не чтобы включать заново после каждого захода в «Пульс».
const AUTO_KEY = "admin.logs.auto";
const INTERVAL_KEY = "admin.logs.intervalMs";
function readAuto(): { auto: boolean; ms: number } {
  try {
    const ms = Number(sessionStorage.getItem(INTERVAL_KEY));
    return { auto: sessionStorage.getItem(AUTO_KEY) === "1", ms: INTERVALS.some(i => i.ms === ms) ? ms : INTERVALS[0].ms };
  } catch { return { auto: false, ms: INTERVALS[0].ms }; }
}
function saveAuto(auto: boolean, ms: number) {
  try { sessionStorage.setItem(AUTO_KEY, auto ? "1" : "0"); sessionStorage.setItem(INTERVAL_KEY, String(ms)); } catch { /* хранилище закрыто — не страшно */ }
}

function metaText(meta: unknown): string {
  if (meta === null || meta === undefined) return "";
  try { return JSON.stringify(meta); } catch { return String(meta); }
}

interface Row extends LogEntry { rowId: string }

/** Стабильный ключ строки: ts|сервис|сообщение и номер повтора — не зависит от того, что пришло новее. */
function withIds(entries: LogEntry[]): Row[] {
  const seen = new Map<string, number>();
  return entries.map(e => {
    const base = `${e.ts}|${e.serviceId}|${e.message}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...e, rowId: `${base}|${n}` };
  });
}

/**
 * Как «Люди»: 403 заменяет экран на «нет доступа» вместе с его опросом — экран
 * опрашивает свою ручку, поэтому гейт держит он сам, а не оболочка.
 */
export default function LogsScreen() {
  const [forbidden, setForbidden] = useState(false);
  if (forbidden) return <ForbiddenGate />;
  return <LogsLive onForbidden={() => setForbidden(true)} />;
}

interface Loaded { entries: LogEntry[]; failed: LogsResponse["failed"]; key: string; at: number }

function LogsLive({ onForbidden }: { onForbidden: () => void }) {
  const { pulse } = usePulse();
  const [level, setLevel] = useState<Level>("all");
  const [period, setPeriod] = useState("all");
  const [picked, setPicked] = useState<string[]>([]); // пусто — все сервисы
  const [{ auto, ms: intervalMs }, setAutoState] = useState(readAuto);
  const setAuto = (a: boolean) => { saveAuto(a, intervalMs); setAutoState({ auto: a, ms: intervalMs }); };
  const setIntervalMs = (ms: number) => { saveAuto(auto, ms); setAutoState({ auto, ms }); };
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [switching, setSwitching] = useState(false); // идёт запрос под новые фильтры
  const loaded = useRef(false);

  // id «admin» всегда означает собственный лог Админки. Если сервис с таким id есть в конфиге
  // (коллизия), его логи сервер не отдаёт, и подписывать записи его именем было бы неправдой.
  const services = useMemo(() => {
    const list = pulse.services.filter(s => s.id !== "admin").map(s => ({ id: s.id, name: s.name }));
    list.push({ id: "admin", name: "Админка" });
    return list;
  }, [pulse.services]);
  const nameOf = (id: string) => services.find(s => s.id === id)?.name ?? id;
  // В плашке отказа имя берём из конфига: отказ относится к сервису, а не к логу Админки.
  const failedName = (id: string) => pulse.services.find(s => s.id === id)?.name ?? nameOf(id);

  const key = `${level}|${[...picked].sort().join(",")}|${period}`;
  const keyRef = useRef(key);
  keyRef.current = key;
  const queryRef = useRef({ level, period, picked });
  queryRef.current = { level, period, picked };

  // Единственный опрос — usePoll (контракт ошибок в poll.ts). Пока данных нет, сбой
  // рисуем сами и не пробрасываем; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(
    async () => {
      try {
        let res: LogsResponse;
        let k: string;
        // Фильтры могли смениться, пока запрос летел: ответ на прежние фильтры не показываем, а спрашиваем заново.
        do {
          k = keyRef.current;
          const q = queryRef.current;
          const params = new URLSearchParams({ limit: String(LIMIT) });
          const lv = LEVELS.find(l => l.id === q.level)?.param;
          if (lv) params.set("level", lv);
          if (q.picked.length) params.set("services", q.picked.join(","));
          const ms = PERIODS.find(p => p.id === q.period)?.ms;
          if (ms) params.set("since", String(Date.now() - ms));
          res = await api<LogsResponse>(`/api/logs?${params}`);
        } while (k !== keyRef.current);
        if (!Array.isArray(res?.entries)) throw new Error("неожиданный ответ /api/logs");
        setData({ entries: res.entries, failed: Array.isArray(res.failed) ? res.failed : [], key: k, at: Date.now() });
        setLoadError(null);
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setLoadError(e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e));
      }
    },
    intervalMs,
    { immediate: false, auto },
  );

  // Первая загрузка и каждая смена фильтров. refresh() присоединяется к летящему запросу,
  // а fn выше сама перезапросит, если фильтры за это время сменились.
  useEffect(() => {
    setSwitching(true);
    void refresh().finally(() => setSwitching(false));
  }, [key, refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  const rows = useMemo(() => withIds(data?.entries ?? []), [data]);
  const columns = useMemo<DataColumn<Row>[]>(
    () => [
      {
        id: "ts",
        header: "Время",
        cell: r => (
          <time className="whitespace-nowrap font-mono text-[11.5px] text-ink-dim" dateTime={r.ts > 0 ? new Date(r.ts).toISOString() : undefined}>
            {r.ts > 0 ? formatDateTime(r.ts) : "время не указано"}
          </time>
        ),
      },
      {
        id: "level",
        header: "Уровень",
        cell: r => {
          const v = LEVEL_VIEW[r.level.toLowerCase()] ?? { word: r.level, cls: LEVEL_VIEW.info.cls };
          return <span className={cn("inline-block min-w-[6.5rem] whitespace-nowrap rounded border px-1.5 text-center text-[11px] leading-[18px]", v.cls)}>{v.word}</span>;
        },
      },
      {
        id: "service",
        header: "Сервис",
        cell: r => (
          <span className="flex items-center gap-2 whitespace-nowrap text-[12.5px]">
            <span className="text-[15px]"><ServiceMarkSlot id={r.serviceId} /></span>
            {nameOf(r.serviceId)}
          </span>
        ),
      },
      {
        id: "message",
        header: "Сообщение",
        cell: r => {
          const meta = metaText(r.meta);
          return (
            <div className="min-w-0 break-words text-ink">
              {r.message}
              {meta && <div className="mt-0.5 line-clamp-3 break-all font-mono text-[11px] text-ink-dim" title={meta}>{meta}</div>}
            </div>
          );
        },
      },
    ],
    [services],
  );

  const stale = data !== null && data.key !== key && !switching;
  const failed = data?.failed ?? [];
  const n = rows.length;
  const filtered = level !== "all" || period !== "all" || picked.length > 0;

  let body;
  if (loadError !== null) {
    body = <div className="p-6"><EmptyState kind="error" text={loadError} action={{ label: "Повторить", onClick: () => void refresh() }} /></div>;
  } else if (data === null) {
    body = <div className="p-6"><EmptyState kind="loading" /></div>;
  } else {
    body = (
      <div aria-busy={switching} className={cn(switching && "opacity-60")}>
        {stale && <p role="status" className="m-0 border-b border-card-border px-4 py-2 text-xs text-warn-text">◆ Не удалось обновить: список показан для прежних фильтров.</p>}
        <DataTable
          label="Сводный лог"
          columns={columns}
          rows={rows}
          getRowId={r => r.rowId}
          rowClassName={r => LEVEL_VIEW[r.level.toLowerCase()]?.row}
          empty={
            failed.length > 0 && !filtered
              ? <EmptyState kind="error" title="Записей нет" text="Часть сервисов не ответила (см. выше), в полученных логах записей нет." />
              : <EmptyState kind="empty" title="Записей нет" text={filtered ? "Под эти фильтры ничего не попало. Записи могли выйти за окно в 1000 последних у сервиса." : "Логи пусты."}
                  action={filtered ? { label: "Сбросить фильтры", onClick: () => { setLevel("all"); setPeriod("all"); setPicked([]); } } : undefined} />
          }
        />
      </div>
    );
  }

  const toggle = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h1 className="m-0 text-2xl font-semibold text-accent-text">Логи</h1>
        <span className="text-xs text-ink-dim">все сервисы и Админка в одном списке, новые сверху</span>
        {data && <span className="ml-auto text-xs text-ink-dim" title="Когда список получен в последний раз">Обновлено: {formatDateTime(data.at)}</span>}
      </div>

      {failed.length > 0 && (
        <section role="alert" aria-label="Сервисы без логов" className="rounded-xl border border-warn-solid px-4 py-2.5 text-[13px]">
          <p className="m-0 font-medium text-warn-text">
            <span aria-hidden="true" className="mr-1.5 text-[10px]">◆</span>
            Записей {failed.length === 1 ? "этого источника" : "этих источников"} в списке нет — логи не получены ({failed.length}):
          </p>
          <ul className="m-0 mt-1 list-none p-0">
            {failed.map((f, i) => (
              <li key={`${i}|${f.serviceId}`} className="flex items-baseline gap-2 py-0.5">
                <span className="text-[15px]"><ServiceMarkSlot id={f.serviceId} /></span>
                <span className="font-medium text-ink">{failedName(f.serviceId)}</span>
                <span className="min-w-0 break-words text-xs text-ink-dim">{f.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-hidden rounded-2xl border border-card-border bg-card">
        <div className="flex flex-col gap-2 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Уровень">
              {LEVELS.map(l => (
                <button key={l.id} type="button" aria-pressed={level === l.id} onClick={() => setLevel(l.id)} className={pill(level === l.id)}>{l.label}</button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-ink-dim">
              Период
              <select className={selectCls} value={period} onChange={e => setPeriod(e.target.value)}>
                {PERIODS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <div className="ml-auto flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-ink-dim">
                <input type="checkbox" className="accent-[var(--flame-tip)]" checked={auto} onChange={e => setAuto(e.target.checked)} />
                Автообновление
              </label>
              <select className={selectCls} aria-label="Интервал автообновления" value={intervalMs} disabled={!auto} onChange={e => setIntervalMs(Number(e.target.value))}>
                {INTERVALS.map(i => <option key={i.ms} value={i.ms}>{i.label}</option>)}
              </select>
              <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Сервисы">
            <button type="button" aria-pressed={picked.length === 0} onClick={() => setPicked([])} className={pill(picked.length === 0)}>Все сервисы</button>
            {services.map(s => (
              <button key={s.id} type="button" aria-pressed={picked.includes(s.id)} onClick={() => toggle(s.id)} className={cn(pill(picked.includes(s.id)), "inline-flex items-center gap-1.5")}>
                <span className="text-[13px]"><ServiceMarkSlot id={s.id} /></span>{s.name}
              </button>
            ))}
          </div>
          <p className="m-0 text-[11.5px] text-ink-dim">
            {data ? `${n} ${plural(n, "запись", "записи", "записей")}${n >= LIMIT ? ` (показаны последние ${LIMIT})` : ""}. ` : ""}
            Это не полная история: каждый сервис хранит только последние 1000 записей и не отбирает их по уровню, поэтому за долгий период и при фильтре по уровню старые записи могли уже выпасть.
          </p>
        </div>
        {body}
      </div>
    </div>
  );
}
