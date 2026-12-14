import { useRef, useState } from "react";
import { EmptyState } from "../../../components/EmptyState";
import { usePulse } from "../../../components/Shell";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, dataAt, errorMessage, freshInit } from "../../../lib/api";
import type { LoadState, Stamped } from "../../../lib/types";
import { formatDateTime, ms, num, obj } from "../../../lib/format";
import { usePoll } from "../../../lib/poll";
import type { ToolProps } from "../tools";
import { Facts, Row } from "../../../components/Facts";
import { ToolHead } from "../../../components/ToolHead";
import { svcPath } from "../shared";

interface KeyRow {
  index: number;
  calls: number | null;
  cap: number | null;
  exhausted: boolean;
  /** Цифры от самого provider'а; null — не пришли (смотри liveError). */
  live: { used: number | null; limit: number | null; resetAt: number | null } | null;
  liveError: string;
}

/**
 * Ключ из ответа сервиса. «Исчерпан» — по настоящим цифрам provider'а, если они есть, иначе по нашей
 * локальной оценке (calls ≥ cap); так же решала старая панель. Значения самих ключей сервис не отдаёт.
 */
function toKey(raw: unknown, i: number): KeyRow {
  const k = obj(raw);
  const calls = num(k.calls);
  const cap = num(k.cap);
  const liveRaw = k.live !== null && typeof k.live === "object" ? obj(k.live) : null;
  let live: KeyRow["live"] = null;
  let exhausted = calls !== null && cap !== null && calls >= cap;
  if (liveRaw) {
    const ttl = num(liveRaw.ttl);
    live = {
      used: num(liveRaw.requestsUsed),
      limit: num(liveRaw.requestsLimit),
      // resetAt — момент (число или ISO); иначе ttl — «через сколько секунд».
      resetAt: ms(liveRaw.resetAt) ?? (ttl !== null ? Date.now() + ttl * 1000 : null),
    };
    const remaining = num(liveRaw.requestsRemaining);
    exhausted = remaining !== null && remaining <= 0;
  }
  return { index: num(k.index) ?? i, calls, cap, exhausted, live, liveError: typeof k.liveError === "string" ? k.liveError : "" };
}

type View = LoadState<Stamped<{ enabled: boolean; keys: KeyRow[] }>>;

/** Расход квоты по каждому ключу poiskkino.dev. Один запрос при заходе и кнопка «Обновить», таймера нет. */
export default function PoiskkinoKeys({ service }: ToolProps) {
  const { onForbidden } = usePulse();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  const refresh = usePoll(
    async manual => {
      try {
        const res = await api<unknown>(svcPath(service.id, "poiskkino/keys"), freshInit(manual));
        const r = obj(res);
        const keys = Array.isArray(r.keys) ? r.keys.map(toKey) : [];
        setView({ kind: "ok", enabled: r.enabled === true, keys, at: dataAt(res) });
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
    await refresh(true);
    setRefreshing(false);
  };

  if (view.kind === "loading") return <EmptyState kind="loading" />;
  if (view.kind === "error") {
    return <EmptyState kind="error" title="Не получилось загрузить ключи" text={view.text} action={{ label: "Повторить", onClick: () => { setView({ kind: "loading" }); void refresh(true); } }} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Ключи poiskkino.dev">
        Расход квоты по каждому ключу. Сервис переключается на следующий ключ, когда текущий исчерпан. Значения ключей не показываются.
      </ToolHead>
      {!view.enabled || view.keys.length === 0 ? (
        <EmptyState kind="empty" title="Ключи не заданы" text="Сервис не использует poiskkino.dev: переменная с ключами пуста." />
      ) : (
        <div className="flex flex-col gap-3">
          {view.keys.map(k => (
            <section key={k.index} className="flex flex-col gap-1.5">
              <h3 className="m-0 flex items-center gap-2 text-[13px] font-medium text-ink">
                Ключ {k.index + 1}
                {k.exhausted && <Badge variant="danger">исчерпан</Badge>}
              </h3>
              <Facts>
                <Row label="Наша оценка" value={k.calls === null || k.cap === null ? "—" : `${k.calls}/${k.cap}`} />
                {k.live ? (
                  <Row
                    label="У provider'а"
                    value={`${k.live.used ?? "—"}/${k.live.limit ?? "—"}${k.live.resetAt ? `, сброс ${formatDateTime(k.live.resetAt)}` : ""}`}
                  />
                ) : (
                  <Row label="У provider'а" value={k.liveError ? `не удалось проверить: ${k.liveError}` : "—"} />
                )}
              </Facts>
            </section>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
        <span className="text-xs text-ink-dim" title="Данные не новее этого времени: так давно они взяты у сервиса (ответ мог прийти из кэша Админки, он живёт 10 с)">Обновлено: {formatDateTime(view.at)}</span>
      </div>
    </div>
  );
}
