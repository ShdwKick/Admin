import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { usePulse } from "../../components/Shell";
import { ForbiddenGate } from "../Gate";
import { AuthRequiredError, ForbiddenError, HttpError, api, dataAt, errorMessage, freshInit } from "../../lib/api";
import { formatDateTime, plural } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import { cn } from "../../lib/utils";
import { LogFilters, isFiltered, logParams, queryKey, useLogFilters } from "./LogFilters";
import type { LogEntry, LogsResponse, Stamped } from "../../lib/types";

const LIMIT = 200;

const LEVEL_VIEW: Record<string, { word: string; cls: string; tint?: string }> = {
  error: { word: "ошибка", cls: "border-danger-solid text-danger-text", tint: "color-mix(in srgb, var(--danger-solid) 8%, transparent)" },
  warn: { word: "предупреждение", cls: "border-warn-solid text-warn-text", tint: "color-mix(in srgb, var(--warn-solid) 7%, transparent)" },
  info: { word: "инфо", cls: "border-card-border text-ink-dim" },
};

/** meta как в старом экране: JSON одной строкой; пустая запись (null) — ничего. */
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
  return <LogsView onForbidden={() => setForbidden(true)} />;
}

type Loaded = Stamped<{ entries: LogEntry[]; failed: LogsResponse["failed"]; key: string }>;

/**
 * Сам лог: фильтры, опрос, таблица. Без serviceId — сводный экран «Логи». С serviceId — лог одного
 * сервиса на его странице (screens/service/ServiceLogsTool): тот же код, запрос с самого начала несёт
 * services=<id>, ряда выбора сервисов и колонки «Сервис» нет, заголовка нет (он у страницы сервиса),
 * «Сбросить фильтры» возвращает к этому сервису, а не ко всем. Сервис на другой id пересоздают
 * целиком (key): serviceId читается при монтировании.
 * onForbidden — 403 заменяет не экран, а то, что решит вызывающий (оболочку или экран «Логи»).
 */
export function LogsView({ onForbidden, serviceId }: { onForbidden: () => void; serviceId?: string }) {
  const { pulse } = usePulse();
  const filters = useLogFilters(serviceId);
  const { query, auto, intervalMs } = filters;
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
  // Выбранный сервис, пропавший из списка, остался бы в запросе без кнопки, которой его снять.
  const { keepServices } = filters;
  useEffect(() => {
    // Пустой пульс — «ещё не знаем», а не «сервисов нет»: «Админка» в списке есть всегда, так что проверять надо сам пульс.
    if (!serviceId && pulse.services.length > 0) keepServices(services.map(x => x.id));
  }, [services, pulse.services.length, keepServices, serviceId]);
  const nameOf = (id: string) => services.find(s => s.id === id)?.name ?? id;
  // В плашке отказа имя берём из конфига: отказ относится к сервису, а не к логу Админки.
  const failedName = (id: string) => pulse.services.find(s => s.id === id)?.name ?? nameOf(id);

  const key = queryKey(query);
  const keyRef = useRef(key);
  keyRef.current = key;
  const queryRef = useRef(query);
  queryRef.current = query;

  // Единственный опрос — usePoll (контракт ошибок в poll.ts). Пока данных нет, сбой
  // рисуем сами и не пробрасываем; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(
    async manual => {
      try {
        let res: LogsResponse;
        let k: string;
        // Фильтры могли смениться, пока запрос летел: ответ на прежние фильтры не показываем, а спрашиваем заново.
        do {
          k = keyRef.current;
          const params = logParams(queryRef.current, LIMIT);
          res = await api<LogsResponse>(`/api/logs?${params}`, freshInit(manual));
        } while (k !== keyRef.current);
        if (!Array.isArray(res?.entries)) throw new Error("неожиданный ответ /api/logs");
        setData({ entries: res.entries, failed: Array.isArray(res.failed) ? res.failed : [], key: k, at: dataAt(res) });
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
    void refresh(false).finally(() => setSwitching(false));
  }, [key, refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(true); // не отклоняется; о сбое уже сказал usePoll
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
      // На странице сервиса колонка была бы одним и тем же словом в каждой строке.
      ...(serviceId
        ? []
        : [{
            id: "service",
            header: "Сервис",
            cell: (r: Row) => (
              <span className="flex items-center gap-2 whitespace-nowrap text-[12.5px]">
                <span className="text-[15px]"><ServiceMarkSlot id={r.serviceId} /></span>
                {nameOf(r.serviceId)}
              </span>
            ),
          }]),
      {
        id: "message",
        header: "Сообщение",
        cell: r => {
          const meta = metaText(r.meta);
          // min-w: колонка с текстом не сжимается в столбик букв — таблица прокрутится внутри карточки.
          // anywhere: длинный путь без пробелов переносится, а не растягивает таблицу.
          return (
            <div className="min-w-[15rem] text-ink [overflow-wrap:anywhere]">
              {r.message}
              {meta && <div className="mt-0.5 line-clamp-3 break-all font-mono text-[11px] text-ink-dim" title={meta}>{meta}</div>}
            </div>
          );
        },
      },
    ],
    [services, serviceId],
  );

  const stale = data !== null && data.key !== key && !switching;
  const failed = data?.failed ?? [];
  const n = rows.length;
  const filtered = isFiltered(query, serviceId);

  let body;
  if (loadError !== null) {
    body = <div className="p-6"><EmptyState kind="error" text={loadError} action={{ label: "Повторить", onClick: () => void refresh(true) }} /></div>;
  } else if (data === null) {
    body = <div className="p-6"><EmptyState kind="loading" /></div>;
  } else {
    body = (
      <div aria-busy={switching} className={cn(switching && "opacity-60")}>
        {stale && <p role="status" className="m-0 border-b border-card-border px-4 py-2 text-xs text-warn-text"><span aria-hidden="true">◆ </span>Не удалось обновить: список показан для прежних фильтров.</p>}
        <DataTable
          label={serviceId ? "Лог сервиса" : "Сводный лог"}
          columns={columns}
          rows={rows}
          getRowId={r => r.rowId}
          rowTint={r => LEVEL_VIEW[r.level.toLowerCase()]?.tint}
          empty={
            failed.length > 0
              ? <EmptyState kind={filtered ? "empty" : "error"} title="Записей нет" text={serviceId
                    ? (filtered ? "Сервис не ответил (см. плашку выше), его записей здесь нет — дело может быть не в фильтрах." : "Сервис не ответил (см. плашку выше), записей нет.")
                    : (filtered ? "Часть сервисов не ответила (см. плашку выше), их записей здесь нет — дело может быть не в фильтрах." : "Часть сервисов не ответила (см. плашку выше), в полученных логах записей нет.")}
                  action={filtered ? { label: "Сбросить фильтры", onClick: filters.reset } : undefined} />
              : <EmptyState kind="empty" title="Записей нет" text={filtered ? "Под эти фильтры ничего не попало. Записи могли выйти за окно в 1000 последних у сервиса." : "Логи пусты."}
                  action={filtered ? { label: "Сбросить фильтры", onClick: filters.reset } : undefined} />
          }
        />
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-3", !serviceId && "mx-auto max-w-6xl")}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {!serviceId && <h1 className="m-0 text-2xl font-semibold text-accent-text">Логи</h1>}
        {!serviceId && <span className="text-xs text-ink-dim">все сервисы и Админка в одном списке, новые сверху</span>}
        {data && <span className="ml-auto text-xs text-ink-dim" title="Данные не новее этого времени: так давно взяты самые старые из ответов сервисов (ответ мог прийти из кэша Админки, он живёт 10 с)">Обновлено: {formatDateTime(data.at)}</span>}
      </div>

      {failed.length > 0 && (
        <section role="status" aria-label="Сервисы без логов" className="rounded-xl border border-warn-solid px-4 py-2.5 text-[13px]">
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
        <LogFilters filters={filters} services={services} scoped={!!serviceId} refreshing={refreshing} onRefresh={() => void onRefresh()}>
          <p className="m-0 text-[11.5px] text-ink-dim">
            {data && data.key === key ? `${n} ${plural(n, "запись", "записи", "записей")}${n >= LIMIT ? ` (достигнут предел показа — ${LIMIT} последних)` : ""}. ` : ""}
            Это не полная история: каждый сервис хранит только последние 1000 записей и не отбирает их по уровню, поэтому за долгий период и при фильтре по уровню старые записи могли уже выпасть.
          </p>
        </LogFilters>
        {body}
      </div>
    </div>
  );
}
