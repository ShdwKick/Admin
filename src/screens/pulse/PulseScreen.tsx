import { useState } from "react";
import { StatTile } from "../../components/StatTile";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { Feed } from "./Feed";
import { HealthBanner } from "./HealthBanner";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { card, sectionTitle } from "./shared";
import { formatDateTime } from "../../lib/format";
import { cn } from "../../lib/utils";
import type { Pulse, PulseFailure } from "../../lib/types";

const PART_LABEL = { logs: "Логи", moderation: "Модерация" } as const;

/**
 * Пульс: всё, что требует внимания, на одном экране. Данные не грузит и не
 * опрашивает — берёт у оболочки (usePulse): тот же опрос кормит меню.
 */
export default function PulseScreen() {
  const { pulse, updatedAt, refresh } = usePulse();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(true); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  return (
    // Корень — контейнер: плитки и колонки перестраиваются по ширине области экрана, а не окна
    // (её отнимает меню, развёрнутое или свёрнутое). См. README, «Ширина окна».
    <div className="mx-auto flex max-w-5xl flex-col gap-4 [container-type:inline-size]">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="m-0 text-2xl font-semibold text-accent-text">Пульс</h1>
        <span className="ml-auto text-xs text-ink-dim" title="Данные не новее этого времени: так давно взяты самые старые из ответов сервисов (ответ мог прийти из кэша Админки, он живёт 10 с)">
          Обновлено: {formatDateTime(updatedAt)}
        </span>
        <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>
          {refreshing ? "Обновляю…" : "Обновить"}
        </Button>
      </div>

      <HealthBanner />
      <Tiles pulse={pulse} />
      {/* Рядом — от 52rem: ленте остаётся ≥ 30rem (21rem колонки сервисов и зазор — не отдаются), чего хватает строке ленты в два яруса. Уже — друг под другом. */}
      <div className="grid grid-cols-1 items-start gap-4 [@container(min-width:52rem)]:grid-cols-[minmax(0,1fr)_21rem]">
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
    <div className="grid grid-cols-2 gap-3 [@container(min-width:40rem)]:grid-cols-4">
      <StatTile
        label="Сервисы отвечают"
        value={`${totals.servicesOk}/${totals.servicesTotal}`}
        tone={totals.servicesTotal === 0 ? "warn" : down.length ? "danger" : "ok"}
        hint={totals.servicesTotal === 0 ? "сервисы не настроены" : down.length ? `не отвечает: ${names(pulse, down.map(s => s.id))}` : "все на связи"}
      />
      {/* Число — все элементы очередей, включая отклонённые заявки (они остаются в очереди): так же считает
          собственная статистика Puzzle (Puzzle/server.js:2472). Не «исправлять» здесь на одни ожидающие —
          число разойдётся со статистикой сервиса. Поэтому и подпись «в очередях», а не «ждут решения». */}
      <StatTile
        label="На модерации"
        value={totals.pendingModeration}
        to="/moderation"
        tone={modFailed.length ? "warn" : "neutral"}
        hint={modFailed.length ? `очередь не получена (${names(pulse, modFailed)}): число занижено` : totals.pendingModeration === 0 ? "очередь пуста" : "в очередях"}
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
                <span className="text-[15px]"><ServiceMarkSlot id={s.id} /></span>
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
