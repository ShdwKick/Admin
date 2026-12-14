import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { Sparkline, type SparkPoint } from "../../components/Sparkline";
import { pill } from "../../components/pill";
import { Button } from "../../components/ui/button";
import { ForbiddenGate } from "../Gate";
import { AuthRequiredError, ForbiddenError, HttpError, api, dataAt, errorMessage, freshInit } from "../../lib/api";
import { formatDateTime, formatNumber, isObj, plural } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import type { Stamped } from "../../lib/types";
import { cn } from "../../lib/utils";

// ───────────────────────── Форма данных ─────────────────────────

/**
 * GET /api/metrics?days=N — как её отдаёт server/routes/metrics.js, до разбора.
 * Точка — {ts, ...весь снимок /internal/stats}: набор полей у каждого сервиса свой и меняется во
 * времени, значения могут быть любого типа. Повреждённый снимок приходит точкой с одним ts.
 */
interface RawMetrics {
  days?: number;
  /** Когда данные взяты (мс). Кэша между БД и ответом нет, так что это время ответа. */
  dataAt?: number;
  services?: { id?: string; name?: string; points?: unknown }[];
}

/** Один показатель сервиса: ряд за выбранный период и то, что из него показываем в карточке. */
export interface MetricCard {
  field: string;
  /** Весь ряд сервиса (по всем его снимкам): value === null там, где поля нет — это разрыв графика. */
  series: SparkPoint[];
  /** Сколько снимков, где поле реально число. */
  count: number;
  first: number;
  last: number;
}

/** Сервис после разбора. */
export interface MetricsService {
  id: string;
  name: string;
  /** Снимков в ответе, включая нечитаемые. */
  total: number;
  /** ts последнего снимка (любого, в том числе нечитаемого). */
  lastTs: number | null;
  /** Снимки есть, но ни в одном нет ни одного поля (все повреждены). */
  unreadable: boolean;
  /** ts снимка, из которого взят набор карточек (последний, где есть число); null, если карточек нет. Не равен lastTs — последний снимок нечитаем. */
  cardsTs: number | null;
  cards: MetricCard[];
}

type RawService = NonNullable<RawMetrics["services"]>[number];

type Loaded = Stamped<{
  /** Период, под который получен ответ (из запроса; ответ его эхом подтверждает). */
  days: number;
  /** Ответ как есть: разбор — в useMemo, а не на каждую отрисовку. */
  raw: RawService[];
}>;

const RANGES = [
  { days: 7, label: "7 дней" },
  { days: 30, label: "30 дней" },
  { days: 90, label: "90 дней" },
] as const;
const DEFAULT_DAYS = 30;
/** Шаг больше стольких «обычных» (медиана в окне вокруг него, см. Sparkline) — сервис молчал, это дыра. */
const GAP_FACTOR = 2.5;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const fmt = formatNumber;

// ───────────────────────── Разбор ответа ─────────────────────────

function parseService(raw: RawService, index: number): MetricsService {
  const id = typeof raw?.id === "string" ? raw.id : `?${index}`;
  const name = typeof raw?.name === "string" && raw.name ? raw.name : id;
  // Точка без числового ts — не снимок, а мусор: положить её на ось времени некуда.
  const points = (Array.isArray(raw?.points) ? raw.points : []).filter(
    (p): p is Record<string, unknown> & { ts: number } => isObj(p) && isNum(p.ts),
  );

  // «Последний снимок» для набора карточек — последний, в котором есть хоть одно число. Повреждённый
  // последний снимок (одни ts) — дыра, а не «у сервиса пропали показатели».
  let latest: (Record<string, unknown> & { ts: number }) | undefined;
  for (let i = points.length - 1; i >= 0 && !latest; i--) {
    if (Object.keys(points[i]).some(k => k !== "ts" && isNum(points[i][k]))) latest = points[i];
  }

  const cards: MetricCard[] = [];
  if (latest) {
    for (const field of Object.keys(latest)) {
      if (field === "ts" || !isNum(latest[field])) continue;
      // Поле могло появиться не с начала периода (новая цифра в /internal/stats) — значения берём только
      // из снимков, где оно реально число; остальные — разрыв (value: null), а не ноль.
      const series: SparkPoint[] = points.map(p => ({ ts: p.ts, value: isNum(p[field]) ? (p[field] as number) : null }));
      const values = series.flatMap(s => (s.value === null ? [] : [s.value]));
      cards.push({ field, series, count: values.length, first: values[0], last: values[values.length - 1] });
    }
  }

  return {
    id,
    name,
    total: points.length,
    lastTs: points.length ? points[points.length - 1].ts : null,
    unreadable: points.length > 0 && !points.some(p => Object.keys(p).some(k => k !== "ts")),
    cardsTs: latest?.ts ?? null,
    cards,
  };
}

/** Проверка формы ответа; разбор сервисов — parseService, позже и один раз на ответ. */
function checkMetrics(res: RawMetrics | null): RawService[] {
  if (!isObj(res) || !Array.isArray(res.services)) throw new Error("неожиданный ответ /api/metrics");
  return res.services;
}

// ───────────────────────── Экран ─────────────────────────

/** Как «Логи» и «Люди»: 403 заменяет экран на «нет доступа» вместе с его опросом. */
export default function MetricsScreen() {
  const [forbidden, setForbidden] = useState(false);
  if (forbidden) return <ForbiddenGate />;
  return <MetricsLive onForbidden={() => setForbidden(true)} />;
}

function MetricsLive({ onForbidden }: { onForbidden: () => void }) {
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [switching, setSwitching] = useState(false); // идёт запрос под новый период
  const loaded = useRef(false);
  const daysRef = useRef(days);
  daysRef.current = days;

  // Единственный опрос — usePoll (контракт ошибок в poll.ts): пока данных нет, сбой рисуем сами и не
  // пробрасываем; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(
    async manual => {
      try {
        let d: number;
        let res: RawMetrics;
        // Период могли сменить, пока запрос летел: ответ на прежний не показываем, спрашиваем заново.
        do {
          d = daysRef.current;
          res = await api<RawMetrics>(`/api/metrics?days=${d}`, freshInit(manual)); // ручка читает свою БД, кэша сервисов тут нет: заголовок единообразия ради
        } while (d !== daysRef.current);
        setData({ days: d, raw: checkMetrics(res), at: dataAt(res) });
        setLoadError(null);
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setLoadError(e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e));
      }
    },
    // Таймера нет (auto: false): снимки пишутся раз в час, а ответ — сотни килобайт; обновляет человек, кнопкой.
    0,
    { immediate: false, auto: false },
  );

  // Первая загрузка и каждая смена периода. refresh() присоединяется к летящему запросу, а fn
  // сама перезапросит, если период за это время сменился.
  useEffect(() => {
    setSwitching(true);
    void refresh(false).finally(() => setSwitching(false));
  }, [days, refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(true); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  const services = useMemo(() => (data ? data.raw.map(parseService) : []), [data]);

  const stale = data !== null && data.days !== days && !switching;
  const rangeLabel = RANGES.find(r => r.days === data?.days)?.label ?? "";

  let body;
  if (loadError !== null) {
    body = <EmptyState kind="error" text={loadError} action={{ label: "Повторить", onClick: () => void refresh(true) }} />;
  } else if (data === null) {
    body = <EmptyState kind="loading" />;
  } else if (services.length === 0) {
    body = <EmptyState kind="empty" title="Сервисы не настроены" text="Список сервисов берётся из SERVICES_JSON." />;
  } else {
    body = (
      <div aria-busy={switching} className={cn("flex flex-col gap-4", switching && "opacity-60")}>
        {stale && (
          <p role="status" className="m-0 rounded-xl border border-warn-solid px-4 py-2 text-xs text-warn-text">
            <span aria-hidden="true">◆ </span>Не удалось обновить: графики показаны за прежний период ({rangeLabel}). Нажмите «Обновить» — другой период выбирать не нужно.
          </p>
        )}
        {services.map((s, i) => (
          <ServiceSection key={`${s.id}|${i}`} service={s} rangeLabel={rangeLabel} />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="m-0 text-2xl font-semibold text-accent-text">Метрики</h1>
        <span className="text-xs text-ink-dim">история счётчиков сервисов: один снимок в час</span>
        {/* Время и кнопка — одним куском: при переносе они не разъезжаются по разным строкам. */}
        <div className="ml-auto flex max-w-full flex-none flex-wrap items-baseline gap-x-3">
          {data && <span className="text-xs text-ink-dim" title="Когда история прочитана из базы Админки (кэша между ними нет)">Обновлено: {formatDateTime(data.at)}</span>}
          <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>
            {refreshing ? "Обновляю…" : "Обновить"}
          </Button>
        </div>
      </div>

      <div role="group" aria-label="Период" className="flex flex-wrap gap-1.5">
        {RANGES.map(r => (
          <button
            key={r.days}
            type="button"
            aria-pressed={days === r.days}
            onClick={() => setDays(r.days)}
            className={pill(days === r.days)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {body}
    </div>
  );
}

// ───────────────────────── Сервис ─────────────────────────

function ServiceSection({ service: s, rangeLabel }: { service: MetricsService; rangeLabel: string }) {
  let content;
  if (s.total === 0) {
    content = (
      <EmptyState
        kind="empty"
        title="Пока нет ни одного снимка"
        text="Первый появится после ближайшей проверки здоровья — она идёт раз в час. Пока сервис не отвечает, снимки не пишутся."
        className="my-2"
      />
    );
  } else if (s.unreadable) {
    content = (
      <EmptyState
        kind="error"
        title="Снимки не удалось прочитать"
        text={`За период их ${s.total}, но все записаны с ошибкой — показать нечего. Следующий снимок появится после ближайшей проверки здоровья.`}
        className="my-2"
      />
    );
  } else if (s.cards.length === 0) {
    content = <EmptyState kind="empty" title="Нет числовых показателей" text="В снимках сервиса нет числовых полей, которые можно показать графиком." className="my-2" />;
  } else {
    content = (
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(12.5rem,100%),1fr))] gap-3 p-0">
        {s.cards.map(c => (
          <li key={c.field}>
            <MetricCardView card={c} rangeLabel={rangeLabel} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-label={s.name} className="rounded-xl border border-card-border bg-card">
      <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 border-b border-card-border px-4 py-2.5">
        <span className="text-[15px]"><ServiceMarkSlot id={s.id} /></span>
        <h2 className="m-0 min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</h2>
        {s.lastTs !== null && (
          <span className="ml-auto max-w-full flex-none text-xs text-ink-dim">
            {s.total} {plural(s.total, "снимок", "снимка", "снимков")}, последний: {formatDateTime(s.lastTs)}
            {s.cardsTs !== null && s.cardsTs !== s.lastTs && (
              <span className="block text-warn-text">
                <span aria-hidden="true">◆ </span>последний снимок не прочитан — числа из снимка за {formatDateTime(s.cardsTs)}
              </span>
            )}
          </span>
        )}
      </header>
      <div className="p-3">{content}</div>
    </section>
  );
}

/** Тренд: число со стрелкой, без зелёного и красного — у счётчиков нет «плохого» направления. */
function trendText(first: number, last: number): { arrow: string; text: string; word: string } {
  const delta = last - first;
  const arrow = delta > 0 ? "▲" : delta < 0 ? "▼" : "·";
  const word = delta > 0 ? "рост" : delta < 0 ? "снижение" : "без изменений";
  // Рост от нуля — делить не на что, показываем абсолютную разницу вместо процента.
  if (first === 0) return { arrow, word, text: `${delta > 0 ? "+" : ""}${fmt(delta)}` };
  const pct = Math.round((delta / Math.abs(first)) * 100);
  if (pct === 0 && delta !== 0) return { arrow, word, text: "<1%" };
  return { arrow, word, text: `${pct > 0 ? "+" : ""}${fmt(pct)}%` };
}

function MetricCardView({ card, rangeLabel }: { card: MetricCard; rangeLabel: string }) {
  const { field, series, count, first, last } = card;
  const enough = count >= 2;
  const trend = enough ? trendText(first, last) : null;
  return (
    // Ширину карточке отдаёт auto-fill сетки в ServiceSection; своих перестроений по ширине у неё нет — только flex-wrap подвала.
    <div className="flex h-full min-w-0 flex-col gap-1 rounded-lg border border-card-border px-3 py-2.5">
      <span className="truncate text-xs text-ink-dim" title={field}>{field}</span>
      {enough ? (
        <Sparkline
          points={series}
          gapFactor={GAP_FACTOR}
          label={`${field}: с ${fmt(first)} до ${fmt(last)} за ${rangeLabel}`}
        />
      ) : (
        <span className="text-[11.5px] text-ink-dim">данные ещё копятся</span>
      )}
      <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2">
        <b className="min-w-0 text-[17px] font-semibold tabular-nums text-ink [overflow-wrap:anywhere]">{fmt(last)}</b>
        {trend && (
          <span className="flex-none whitespace-nowrap text-xs text-ink-dim" title={`за ${rangeLabel}: с ${fmt(first)} до ${fmt(last)}`}>
            <span aria-hidden="true">{trend.arrow} </span>
            <span className="sr-only">{trend.word}, </span>
            {trend.text}
          </span>
        )}
      </div>
    </div>
  );
}
