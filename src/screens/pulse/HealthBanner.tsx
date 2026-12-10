import { useState, type ReactNode } from "react";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { AuthRequiredError, ForbiddenError, api, errorMessage } from "../../lib/api";
import { login } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";
import { toast } from "../../lib/toast";
import { cn } from "../../lib/utils";
import type { HealthState } from "../../lib/types";

/**
 * Состояние health-check (раз в час сервер сам опрашивает сервисы и шлёт письма).
 * Поведение — как на старом «Обзоре» и в README.md («Health-check»): кнопка «Проверить
 * сейчас»; «известная проблема» гасит письма и НЕ снимается сама, когда сервис ожил —
 * её снимает только человек. Поэтому нигде здесь нет кода, который бы сбрасывал флаг:
 * единственный путь — POST /api/health-check/acknowledge по кнопке.
 */
export function HealthBanner() {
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
      // Подставляем ответ сразу; Shell не даст запоздавшему пульсу его затереть (healthEpoch).
      setHealth(await api<HealthState>(path, init));
      if (done) toast("success", done);
    } catch (e) {
      if (e instanceof AuthRequiredError) login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`));
      else if (e instanceof ForbiddenError) onForbidden();
      else toast("error", `Не получилось: ${errorMessage(e)}`);
      return;
    } finally {
      setBusy(null); // занятость — только на время самого POST, не на обновление пульса (оно может идти до 5 с)
    }
    void refresh(); // не отклоняется; о сбое скажет usePoll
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
    known: "border-warn-solid bg-[color-mix(in_srgb,var(--warn-solid)_10%,var(--card-bg))] text-warn-text",
    stale: "border-warn-solid bg-[color-mix(in_srgb,var(--warn-solid)_10%,var(--card-bg))] text-warn-text",
  };

  return (
    <section aria-label="Проверка доступности сервисов" className="flex flex-col gap-2">
      {banner && (
        <div role={banner.tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-2.5 rounded-xl border px-4 py-2.5 text-[13px]", tone[banner.tone])}>
          <span aria-hidden="true" className="mt-px text-[11px] leading-5">{banner.icon}</span>
          <span className="min-w-0 break-words text-ink [&_b]:font-semibold [&_b]:text-inherit">{banner.text}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {ackLabel && (
          <Button size="sm" variant={banner?.tone === "danger" ? "danger" : "outline"} onClick={() => void toggleAck()} aria-disabled={busy !== null} className="aria-disabled:opacity-45">
            {busy === "ack" ? "Сохраняю…" : ackLabel}
          </Button>
        )}
        <Button size="sm" onClick={() => void run()} aria-disabled={busy !== null} className="aria-disabled:opacity-45">
          {busy === "run" ? "Проверяю…" : "Проверить сейчас"}
        </Button>
        <span className="whitespace-nowrap text-xs text-ink-dim">{h.lastCheckAt ? `Проверено: ${formatDateTime(h.lastCheckAt)}` : "Ещё не проверялось"}</span>
      </div>
    </section>
  );
}
