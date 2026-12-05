import { useState, type ReactNode } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMark } from "../../components/ServiceMark";
import { StatTile } from "../../components/StatTile";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { AuthRequiredError, ForbiddenError, api, errorMessage } from "../../lib/api";
import { login } from "../../lib/auth";
import { formatDateTime, formatLastSeen, plural } from "../../lib/format";
import { toast } from "../../lib/toast";
import { cn } from "../../lib/utils";
import { isServiceId, type FeedEntry, type HealthState, type Pulse, type PulseFailure } from "../../lib/types";

const PART_LABEL = { logs: "Логи", moderation: "Модерация" } as const;

const card = "rounded-xl border border-card-border bg-card";
const sectionTitle = "m-0 text-[11px] font-semibold uppercase tracking-wider text-ink-dim";

/** Знак сервиса; у чужого id (нет среди пяти семейных) — пустое место того же размера, чтобы строки не ехали. */
function Mark({ id }: { id: string }) {
  return isServiceId(id) ? <ServiceMark id={id} /> : <span className="h-[1.25em] w-[1.25em] flex-none" />;
}

/**
 * Пульс: всё, что требует внимания, на одном экране. Данные не грузит и не
 * опрашивает — берёт у оболочки (usePulse): тот же опрос кормит меню.
 */
export default function PulseScreen() {
  const { pulse, updatedAt, refresh } = usePulse();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="m-0 text-2xl font-semibold text-accent-text">Пульс</h1>
        <span className="ml-auto text-xs text-ink-dim" title="Когда данные получены в последний раз">
          Обновлено: {formatDateTime(updatedAt)}
        </span>
        <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>
          {refreshing ? "Обновляю…" : "Обновить"}
        </Button>
      </div>

      <HealthBanner />
      <Tiles pulse={pulse} />
      <div className="grid grid-cols-[minmax(0,1fr)_21rem] items-start gap-4">
        <Feed pulse={pulse} />
        <ServiceList pulse={pulse} />
      </div>
    </div>
  );
}

// ───────────────────────── Плитки ─────────────────────────

const names = (pulse: Pulse, ids: string[]) =>
  [...new Set(ids)].map(id => pulse.services.find(s => s.id === id)?.name ?? id).join(", ");

function Tiles({ pulse }: { pulse: Pulse }) {
  const { totals, services, failed } = pulse;
  const down = services.filter(s => !s.ok);
  const failedIn = (part: PulseFailure["part"]) => failed.filter(f => f.part === part).map(f => f.serviceId);
  const modFailed = failedIn("moderation");
  const logsFailed = failedIn("logs");

  return (
    <div className="grid grid-cols-4 gap-3">
      <StatTile
        label="Сервисы отвечают"
        value={`${totals.servicesOk}/${totals.servicesTotal}`}
        tone={down.length ? "danger" : "ok"}
        hint={totals.servicesTotal === 0 ? "сервисы не настроены" : down.length ? `не отвечает: ${names(pulse, down.map(s => s.id))}` : "все на связи"}
      />
      <StatTile
        label="На модерации"
        value={totals.pendingModeration}
        to="/moderation"
        tone={modFailed.length ? "warn" : "neutral"}
        hint={modFailed.length ? `очередь не получена (${names(pulse, modFailed)}): число занижено` : totals.pendingModeration === 0 ? "очередь пуста" : "ждут решения"}
      />
      <StatTile
        label="Ошибок за сутки"
        value={totals.errorsLast24h}
        to="/logs"
        tone={totals.errorsLast24h > 0 ? "danger" : logsFailed.length ? "warn" : "neutral"}
        hint={logsFailed.length ? `логи не получены (${names(pulse, logsFailed)}): число занижено` : totals.errorsLast24h === 0 ? "ни одной" : "в логах сервисов"}
      />
      <StatTile
        label="Аккаунты"
        // null — Auth не ответил (или нет поля): «—» честнее нуля и не «null».
        value={totals.users ?? "—"}
        to="/people"
        tone={totals.users === null ? "warn" : "neutral"}
        hint={totals.users === null ? "Auth не ответил" : "всего у Auth"}
      />
    </div>
  );
}

// ───────────────────────── Лента ─────────────────────────

const LEVEL: Record<string, { word: string; cls: string }> = {
  error: { word: "ошибка", cls: "border-danger-solid text-danger-text" },
  warn: { word: "предупреждение", cls: "border-warn-text text-warn-text" },
  info: { word: "инфо", cls: "border-card-border text-ink-dim" },
};

function FeedRow({ entry, now, serviceName }: { entry: FeedEntry; now: number; serviceName: string }) {
  const level = LEVEL[entry.kind] ?? { word: entry.kind, cls: LEVEL.info.cls };
  return (
    <li className="flex items-start gap-2.5 px-4 py-2 text-[13px]">
      <span className="mt-0.5 text-[15px]"><Mark id={entry.serviceId} /></span>
      <span className="w-20 flex-none truncate font-medium text-ink" title={serviceName}>{serviceName}</span>
      <span className={cn("mt-px w-[7.5rem] flex-none rounded border px-1.5 text-center text-[11px] leading-[18px]", level.cls)}>{level.word}</span>
      <span className="min-w-0 flex-1 break-words text-ink" title={entry.text}>{entry.text}</span>
      <time className="flex-none whitespace-nowrap text-xs text-ink-dim" dateTime={new Date(entry.ts).toISOString()} title={formatDateTime(entry.ts)}>
        {formatLastSeen(entry.ts, now)}
      </time>
    </li>
  );
}

function Feed({ pulse }: { pulse: Pulse }) {
  const { feed, services, failed } = pulse;
  const now = Date.now();
  const logFailures = failed.filter(f => f.part === "logs");
  const n = feed.length;

  let body: ReactNode;
  if (n > 0) {
    body = (
      <ul className="m-0 list-none divide-y divide-card-border p-0">
        {feed.map(e => (
          <FeedRow key={`${e.ts}|${e.serviceId}|${e.text}`} entry={e} now={now} serviceName={e.serviceId === "admin" && !services.some(s => s.id === "admin") ? "Админка" : services.find(s => s.id === e.serviceId)?.name ?? e.serviceId} />
        ))}
      </ul>
    );
  } else if (services.length > 0 && logFailures.length >= services.length) {
    // Логи не получены ни от кого — это не тишина, а слепота.
    body = <EmptyState kind="error" title="Логи не получены" text="Ни один сервис не отдал логи — ленту показать нечем. Подробности справа." className="my-8" />;
  } else {
    body = (
      <EmptyState
        kind="empty"
        title="За сутки тихо"
        text={logFailures.length ? "В полученных логах за последние 24 часа записей нет. Часть логов не получена — подробности справа." : "За последние 24 часа ни один сервис не написал в лог. Это не сбой."}
        className="my-8"
      />
    );
  }

  return (
    <section aria-label="Лента событий" className={card}>
      <div className="flex items-baseline justify-between border-b border-card-border px-4 py-2.5">
        <h2 className={sectionTitle}>Лента событий</h2>
        <span className="text-xs text-ink-dim">
          {n > 0 ? `последние ${n} ${plural(n, "запись", "записи", "записей")} за 24 часа` : "за 24 часа"}
        </span>
      </div>
      {body}
    </section>
  );
}

// ───────────────────────── Сервисы ─────────────────────────

function ServiceList({ pulse }: { pulse: Pulse }) {
  const { services, failed } = pulse;
  // Отказы, чей serviceId не совпал ни с одним сервисом, не должны пропасть.
  const orphans = failed.filter(f => !services.some(s => s.id === f.serviceId));

  const failureLines = (fs: PulseFailure[]) =>
    fs.map(f => (
      <p key={f.part} className="m-0 break-words text-xs text-ink-dim">
        {PART_LABEL[f.part]}: {f.error}
      </p>
    ));

  return (
    <section aria-label="Сервисы" className={card}>
      <div className="border-b border-card-border px-4 py-2.5">
        <h2 className={sectionTitle}>Сервисы</h2>
      </div>
      <ul className="m-0 list-none divide-y divide-card-border p-0">
        {services.length === 0 && <li className="px-4 py-3 text-[13px] text-ink-dim">Сервисы не настроены (SERVICES_JSON)</li>}
        {services.map(s => {
          const own = failed.filter(f => f.serviceId === s.id);
          // Три различимых состояния — словами и значком, не только цветом.
          const state = !s.ok
            ? { word: "не отвечает", cls: "text-danger-text", dot: "▲" }
            : own.length
              ? { word: own.map(f => PART_LABEL[f.part].toLowerCase()).join(" и ") + " не получены", cls: "text-warn-text", dot: "◆" }
              : { word: "отвечает", cls: "text-ink-dim", dot: "●" };
          return (
            <li key={s.id} className="flex flex-col gap-0.5 px-4 py-2 text-[13px]">
              <div className="flex items-center gap-2.5">
                <span className="text-[15px]"><Mark id={s.id} /></span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink" title={s.name}>{s.name}</span>
                <span className={cn("flex items-center gap-1.5 text-xs", state.cls)}>
                  <span aria-hidden="true" className="text-[9px]">{state.dot}</span>
                  {state.word}
                </span>
              </div>
              {(!s.ok || own.length > 0) && (
                <div className="ml-[2.1rem] flex flex-col gap-0.5">
                  {!s.ok && s.error && <p className="m-0 break-words text-xs text-ink-dim">{s.error}</p>}
                  {failureLines(own)}
                </div>
              )}
            </li>
          );
        })}
        {orphans.map(f => (
          <li key={`${f.serviceId}|${f.part}`} className="flex flex-col gap-0.5 px-4 py-2 text-[13px]">
            <div className="flex items-center gap-2.5">
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{f.serviceId}</span>
              <span className="text-xs text-warn-text"><span aria-hidden="true" className="mr-1.5 text-[9px]">◆</span>{PART_LABEL[f.part].toLowerCase()} не получены</span>
            </div>
            <p className="m-0 break-words text-xs text-ink-dim">{f.error}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ───────────────────────── Баннер health-check ─────────────────────────

/**
 * Состояние health-check (раз в час сервер сам опрашивает сервисы и шлёт письма).
 * Поведение — как на старом «Обзоре» и в README.md («Health-check»): кнопка «Проверить
 * сейчас»; «известная проблема» гасит письма и НЕ снимается сама, когда сервис ожил —
 * её снимает только человек. Поэтому нигде здесь нет кода, который бы сбрасывал флаг:
 * единственный путь — POST /api/health-check/acknowledge по кнопке.
 */
function HealthBanner() {
  const { pulse, refresh, setHealth, onForbidden } = usePulse();
  const h = pulse.health;
  const [busy, setBusy] = useState<"run" | "ack" | null>(null);

  const down = (h.lastResults ?? []).filter(r => !r.ok);
  const list = down.map(d => `${d.name} — ${d.error || "недоступен"}`).join("; ");

  // Вызывается без await из onClick: наружу не бросает (контракт api.ts).
  const act = async (kind: "run" | "ack", path: string, init: RequestInit, done?: string) => {
    if (busy) return; // кнопки не disabled (иначе пропадает фокус с клавиатуры), поэтому повтор гасим здесь
    setBusy(kind);
    try {
      const state = await api<HealthState>(path, init);
      setHealth(state); // сразу: полный пульс придёт следом
      if (done) toast("success", done);
      await refresh();
    } catch (e) {
      if (e instanceof AuthRequiredError) login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`));
      else if (e instanceof ForbiddenError) onForbidden();
      else toast("error", `Не получилось: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const toggleAck = () =>
    act("ack", "/api/health-check/acknowledge", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !h.acknowledged }),
    });
  const run = () => act("run", "/api/health-check/run", { method: "POST" }, "Проверка выполнена");

  let ackLabel: string | null = null;
  let banner: { tone: "danger" | "known" | "stale"; icon: string; text: ReactNode } | null = null;
  if (down.length) {
    ackLabel = h.acknowledged ? "Возобновить оповещения" : "Отметить как известную проблему";
    banner = h.acknowledged
      ? { tone: "known", icon: "◆", text: <><b>Известная проблема</b> (письма приостановлены): {list}. Отметил {h.acknowledgedBy || "—"} {h.acknowledgedAt ? formatDateTime(h.acknowledgedAt) : ""}.</> }
      : { tone: "danger", icon: "▲", text: <><b>Недоступны:</b> {list}</> };
  } else if (h.acknowledged) {
    // Сервис ожил, а отметка стоит — так и задумано, снять может только человек.
    ackLabel = "Снять отметку «известная проблема»";
    banner = { tone: "stale", icon: "◆", text: "Все сервисы отвечают, но отметка «известная проблема» всё ещё стоит — можно снять." };
  }

  const tone = {
    danger: "border-danger-solid bg-[color-mix(in_srgb,var(--danger-solid)_10%,var(--card-bg))] text-danger-text",
    known: "border-warn-text bg-[color-mix(in_srgb,var(--warn-text)_10%,var(--card-bg))] text-warn-text",
    stale: "border-warn-text bg-[color-mix(in_srgb,var(--warn-text)_10%,var(--card-bg))] text-warn-text",
  };

  return (
    <section aria-label="Проверка доступности сервисов" className="flex flex-col gap-2">
      {banner && (
        <div role={banner.tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-2.5 rounded-xl border px-4 py-2.5 text-[13px]", tone[banner.tone])}>
          <span aria-hidden="true" className="mt-px text-[11px] leading-5">{banner.icon}</span>
          <span className="min-w-0 break-words text-ink [&_b]:font-semibold [&_b]:text-inherit">{banner.text}</span>
        </div>
      )}
      <div className="flex items-center gap-2">
        {ackLabel && (
          <Button size="sm" variant={banner?.tone === "danger" ? "danger" : "outline"} onClick={() => void toggleAck()} aria-disabled={busy !== null} className="aria-disabled:opacity-45">
            {ackLabel}
          </Button>
        )}
        <Button size="sm" onClick={() => void run()} aria-disabled={busy !== null} className="aria-disabled:opacity-45">
          {busy === "run" ? "Проверяю…" : "Проверить сейчас"}
        </Button>
        <span className="text-xs text-ink-dim">{h.lastCheckAt ? `Проверено: ${formatDateTime(h.lastCheckAt)}` : "Ещё не проверялось"}</span>
      </div>
    </section>
  );
}
