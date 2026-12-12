import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { usePulse } from "../../components/Shell";
import { StatTile } from "../../components/StatTile";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { formatDateTime, formatNumber } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import { cn } from "../../lib/utils";
import type { ServiceStatsResponse } from "../../lib/types";
import { TOOL_VIEW } from "./registry";
import { TOOL_LABEL, isToolId, toolsOf, type ToolId } from "./tools";

/** Вкладка, которая открывается на /services/<id> без инструмента. */
const DEFAULT_TOOL: ToolId = "rooms";

/** Поля статистики, которые не показываем значением: ok — служебное, pendingModeration — бейдж на вкладке «Модерация». */
const HIDDEN_STATS = new Set(["ok", "pendingModeration"]);

/** Значение статистики для показа в списке «прочее»: строка как есть, число форматированно, null — «—». */
function showValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return Number.isFinite(v) ? formatNumber(v) : "—";
  if (typeof v === "boolean") return v ? "да" : "нет";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

/**
 * Страница сервиса: имя и состояние, его статистика значениями с подписями (баров нет), ниже — вкладки
 * инструментов. Какие вкладки — решает таблица TOOLS (tools.ts), что внутри — TOOL_VIEW (registry.tsx).
 * Каждый сервис — отдельный экземпляр (key): при переходе на другой сервис всё состояние начинается заново.
 */
export default function ServiceScreen() {
  const { id = "", tool } = useParams();
  return <ServicePage key={id} id={id} tool={tool} />;
}

type Stats = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; data: ServiceStatsResponse; at: number };

function ServicePage({ id, tool }: { id: string; tool: string | undefined }) {
  const { pulse, onForbidden } = usePulse();
  const navigate = useNavigate();
  const service = pulse.services.find(s => s.id === id);
  const [stats, setStats] = useState<Stats>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  // Единственный источник запросов — usePoll (контракт ошибок в poll.ts); таймера нет, обновление — кнопкой.
  // Лежащий сервис — НЕ ошибка запроса: он приходит как ok:false в ответе 200 и рисуется отдельно.
  const refresh = usePoll(
    async () => {
      if (!service) return; // сервиса нет в пульсе — спрашивать нечего
      try {
        const data = await api<ServiceStatsResponse>(`/api/services/${encodeURIComponent(id)}/stats`);
        if (data === null || typeof data !== "object" || typeof data.ok !== "boolean") throw new Error("неожиданный ответ /stats");
        setStats({ kind: "ok", data, at: Date.now() });
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setStats({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    60_000,
    { immediate: false, auto: false },
  );
  // Первая загрузка — своим вызовом, а не immediate: у usePoll без auto «сразу» пропускается, если вкладка
  // в этот момент скрыта (страницу открыли фоновой вкладкой), а повторного случая уже не будет — слушателя нет.
  // Вызов по требованию (refresh) от видимости не зависит.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  const statsOk = stats.kind === "ok" && stats.data.ok ? stats.data.stats : null;
  const numeric = useMemo(() => Object.entries(statsOk ?? {}).filter(([k, v]) => !HIDDEN_STATS.has(k) && typeof v === "number" && Number.isFinite(v)), [statsOk]);
  const rest = useMemo(() => Object.entries(statsOk ?? {}).filter(([k, v]) => !HIDDEN_STATS.has(k) && !(typeof v === "number" && Number.isFinite(v))), [statsOk]);

  if (!service) {
    return (
      <div className="mx-auto max-w-6xl">
        <EmptyState kind="empty" title="Такого сервиса нет" text={`В настройках Админки нет сервиса «${id}».`} action={{ label: "К пульсу", onClick: () => navigate("/pulse") }} />
      </div>
    );
  }

  const tools = toolsOf(id);
  const active: ToolId | null = tool === undefined ? DEFAULT_TOOL : isToolId(tool) && tools.includes(tool) ? tool : null;
  const View = active ? TOOL_VIEW[active] : null;
  const pending = typeof statsOk?.pendingModeration === "number" ? statsOk.pendingModeration : 0;
  const up = stats.kind === "ok" ? stats.data.ok : service.ok;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link to="/pulse" className="text-xs text-ink-dim hover:text-ink">← Пульс</Link>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="m-0 flex min-w-0 items-center gap-2.5 text-2xl font-semibold text-accent-text [overflow-wrap:anywhere]">
          <span className="text-[26px]"><ServiceMarkSlot id={id} /></span>
          {service.name}
        </h1>
        <Badge variant={up ? "neutral" : "danger"}>{up ? "отвечает" : "не отвечает"}</Badge>
        <span className="ml-auto flex items-center gap-2">
          {stats.kind === "ok" && <span className="text-xs text-ink-dim" title="Когда статистика получена в последний раз">Обновлено: {formatDateTime(stats.at)}</span>}
          <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
        </span>
      </div>

      {stats.kind === "loading" && <EmptyState kind="loading" />}
      {stats.kind === "error" && <EmptyState kind="error" title="Не получилось загрузить статистику" text={stats.text} action={{ label: "Повторить", onClick: () => void onRefresh() }} />}
      {stats.kind === "ok" && !stats.data.ok && (
        <EmptyState kind="error" title="Сервис не отвечает" text={stats.data.error} action={{ label: "Повторить", onClick: () => void onRefresh() }} />
      )}
      {statsOk && numeric.length === 0 && rest.length === 0 && <p className="m-0 text-[13px] text-ink-dim">Сервис не прислал показателей.</p>}
      {numeric.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
          {numeric.map(([k, v]) => <StatTile key={k} label={k} value={formatNumber(v as number)} />)}
        </div>
      )}
      {rest.length > 0 && (
        <dl className="m-0 rounded-xl border border-card-border bg-card px-4 py-1 text-[13px]">
          {rest.map(([k, v]) => (
            <div key={k} className="flex flex-wrap justify-between gap-x-4 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] py-1.5 last:border-b-0">
              <dt className="min-w-0 text-ink-dim [overflow-wrap:anywhere]">{k}</dt>
              <dd className="m-0 min-w-0 font-medium text-ink [overflow-wrap:anywhere]">{showValue(v)}</dd>
            </div>
          ))}
        </dl>
      )}

      <nav aria-label="Инструменты сервиса" className="flex flex-wrap gap-x-1 border-b border-card-border">
        {tools.map(t => {
          const on = t === active;
          return (
            <Link
              key={t}
              to={`/services/${encodeURIComponent(id)}/${t}`}
              aria-current={on ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[13px] no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
                on ? "border-flame-tip font-medium text-ink" : "border-transparent text-ink-dim hover:text-ink",
              )}
            >
              {TOOL_LABEL[t]}
              {t === "moderation" && pending > 0 && (
                <span className="rounded-full border border-warn-solid px-1.5 text-[11px] leading-[16px] text-warn-text" title={`${pending} в очередях модерации`}>
                  <span aria-hidden="true">{pending}</span>
                  <span className="sr-only">{pending} в очередях модерации</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {View && active ? (
        <View key={active} service={{ id, name: service.name, baseUrl: service.baseUrl, ok: up }} />
      ) : (
        <EmptyState kind="unsupported" text={`Инструмента «${tool}» у сервиса «${service.name}» нет.`} />
      )}
    </div>
  );
}
