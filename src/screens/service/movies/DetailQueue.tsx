import { useRef, useState } from "react";
import { EmptyState } from "../../../components/EmptyState";
import { usePulse } from "../../../components/Shell";
import { Button } from "../../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../../lib/api";
import { formatDateTime, formatNumber, ms, num, obj } from "../../../lib/format";
import { usePoll } from "../../../lib/poll";
import type { ToolProps } from "../tools";
import { Facts, Row } from "../../../components/Facts";
import { ToolHead } from "../../../components/ToolHead";
import { svcPath } from "../shared";

type View = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; pending: number | null; oldest: number | null; apiUsage: string; at: number };

/** Очередь докачки деталей фильмов: только видимость. Один запрос при заходе и кнопка «Обновить», таймера нет. */
export default function DetailQueue({ service }: ToolProps) {
  const { onForbidden } = usePulse();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  const refresh = usePoll(
    async () => {
      try {
        const r = obj(await api<unknown>(svcPath(service.id, "movies/detail-queue")));
        setView({ kind: "ok", pending: num(r.pending), oldest: ms(r.oldestRequestedAt), apiUsage: typeof r.apiUsage === "string" ? r.apiUsage : "", at: Date.now() });
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setView({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    0, // таймера нет (auto: false)
    { auto: false },
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  if (view.kind === "loading") return <EmptyState kind="loading" />;
  if (view.kind === "error") {
    return <EmptyState kind="error" title="Не получилось загрузить очередь" text={view.text} action={{ label: "Повторить", onClick: () => { setView({ kind: "loading" }); void refresh(); } }} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Очередь докачки деталей">
        Фильмы, добавленные без квоты на детали. Очередь разбирается сама раз в 15 минут — здесь только видно, сколько в ней осталось.
      </ToolHead>
      <Facts>
        <Row label="Очередь докачки деталей" value={view.pending === null ? "—" : formatNumber(view.pending)} />
        {view.pending !== null && view.pending > 0 && <Row label="Старейшая заявка" value={view.oldest === null ? "—" : formatDateTime(view.oldest)} />}
        <Row label="Квота на скан/импорт сегодня" value={view.apiUsage || "—"} />
      </Facts>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
        <span className="text-xs text-ink-dim" title="Когда данные получены в последний раз">Обновлено: {formatDateTime(view.at)}</span>
      </div>
    </div>
  );
}
