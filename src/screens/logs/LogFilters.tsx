import { useCallback, useEffect, useState, type ReactNode } from "react";
import { pill } from "../../components/pill";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { Button } from "../../components/ui/button";
import { DAY } from "../../lib/format";
import { cn } from "../../lib/utils";

const HOUR = 3_600_000;

export type Level = "all" | "warn" | "error";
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

/** Что выбрано в фильтрах. Пустой picked — все сервисы. */
export interface LogQuery {
  level: Level;
  period: string;
  picked: string[];
}
const EMPTY: LogQuery = { level: "all", period: "all", picked: [] };

/** Одинаковый ключ — одинаковый запрос: по нему экран узнаёт, что фильтры сменились. */
export const queryKey = (q: LogQuery) => `${q.level}|${[...q.picked].sort().join(",")}|${q.period}`;
/**
 * Сужен ли список. only — сервис, на котором экран сидит по умолчанию (лог страницы сервиса): выбор
 * ровно этого сервиса — не фильтр, а само место, и «Сбросить» к нему не относится.
 */
export const isFiltered = (q: LogQuery, only?: string) =>
  q.level !== "all" || q.period !== "all" || (only ? q.picked.length !== 1 || q.picked[0] !== only : q.picked.length > 0);

/** Параметры /api/logs. since считается от «сейчас» на каждом запросе. */
export function logParams(q: LogQuery, limit: number): URLSearchParams {
  const params = new URLSearchParams({ limit: String(limit) });
  const lv = LEVELS.find(l => l.id === q.level)?.param;
  if (lv) params.set("level", lv);
  if (q.picked.length) params.set("services", q.picked.join(","));
  const ms = PERIODS.find(p => p.id === q.period)?.ms;
  if (ms) params.set("since", String(Date.now() - ms));
  return params;
}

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

/**
 * Состояние панели: фильтры и автообновление. Данные не грузит — это дело экрана.
 * only — лог одного сервиса (страница сервиса): запрос с самого начала несёт его id, и reset() возвращает
 * к нему же, а не к «всем сервисам». Значение читается один раз, при монтировании: экран на другой
 * сервис пересоздают целиком (key).
 */
export function useLogFilters(only?: string) {
  const [base] = useState<LogQuery>(() => (only ? { ...EMPTY, picked: [only] } : EMPTY));
  const [query, setQuery] = useState<LogQuery>(base);
  const [{ auto, ms: intervalMs }, setAutoState] = useState(readAuto);
  // Запись в хранилище — следствие состояния, а не часть обновления: пара всегда свежая.
  useEffect(() => saveAuto(auto, intervalMs), [auto, intervalMs]);
  /** Убрать из выбора сервисы, которых больше нет в списке (пропали из конфига). Пустой список — не данные, а «ещё не знаем»: выбор не трогаем. */
  const keepServices = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setQuery(q => (q.picked.every(id => ids.includes(id)) ? q : { ...q, picked: q.picked.filter(id => ids.includes(id)) }));
  }, []);
  return {
    query,
    auto,
    intervalMs,
    setLevel: (level: Level) => setQuery(q => ({ ...q, level })),
    setPeriod: (period: string) => setQuery(q => ({ ...q, period })),
    setPicked: (picked: string[]) => setQuery(q => ({ ...q, picked })),
    toggleService: (id: string) => setQuery(q => ({ ...q, picked: q.picked.includes(id) ? q.picked.filter(x => x !== id) : [...q.picked, id] })),
    reset: () => setQuery(base),
    setAuto: (a: boolean) => setAutoState(s => ({ ...s, auto: a })),
    setIntervalMs: (ms: number) => setAutoState(s => ({ ...s, ms })),
    keepServices,
  };
}

const selectCls =
  "h-7 rounded-lg border border-card-border bg-card px-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip disabled:opacity-45";

interface Props {
  filters: ReturnType<typeof useLogFilters>;
  /** Какие сервисы предложить (последним — «Админка»). */
  services: { id: string; name: string }[];
  /** Лог одного сервиса: ряда выбора сервисов нет вовсе (выбирать не из чего). */
  scoped?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  /** Строка под фильтрами: счётчик и оговорка о неполноте списка. */
  children: ReactNode;
}

/** Панель над таблицей: уровень, период, сервисы, автообновление, «Обновить». */
export function LogFilters({ filters: f, services, scoped = false, refreshing, onRefresh, children }: Props) {
  const { level, period, picked } = f.query;
  return (
    <div className="flex flex-col gap-2 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Уровень">
          {LEVELS.map(l => (
            <button key={l.id} type="button" aria-pressed={level === l.id} onClick={() => f.setLevel(l.id)} className={pill(level === l.id)}>{l.label}</button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-ink-dim">
          Период
          <select className={selectCls} value={period} onChange={e => f.setPeriod(e.target.value)}>
            {PERIODS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-ink-dim">
            <input type="checkbox" className="accent-[var(--flame-tip)]" checked={f.auto} onChange={e => f.setAuto(e.target.checked)} />
            Автообновление
          </label>
          <select className={selectCls} aria-label="Интервал автообновления" value={f.intervalMs} disabled={!f.auto} onChange={e => f.setIntervalMs(Number(e.target.value))}>
            {INTERVALS.map(i => <option key={i.ms} value={i.ms}>{i.label}</option>)}
          </select>
          <Button size="sm" variant="ghost" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
        </div>
      </div>
      {!scoped && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Сервисы">
        <button type="button" aria-pressed={picked.length === 0} onClick={() => f.setPicked([])} className={pill(picked.length === 0)}>Все сервисы</button>
        {services.map(s => (
          <button key={s.id} type="button" aria-pressed={picked.includes(s.id)} onClick={() => f.toggleService(s.id)} className={cn(pill(picked.includes(s.id)), "inline-flex items-center gap-1.5")}>
            <span className="text-[13px]"><ServiceMarkSlot id={s.id} /></span>{s.name}
          </button>
        ))}
      </div>}
      {children}
    </div>
  );
}
