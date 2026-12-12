import { useEffect, useRef, useState } from "react";
import { EmptyState } from "../../../components/EmptyState";
import { confirm } from "../../../components/ConfirmDialog";
import { usePulse } from "../../../components/Shell";
import { Button } from "../../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../../lib/api";
import { usePoll } from "../../../lib/poll";
import { toast } from "../../../lib/toast";
import type { ToolProps } from "../tools";
import { num, obj } from "../../../lib/format";
import { Facts, Row } from "../../../components/Facts";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { useActionFail } from "../../../components/useActionFail";
import { svcPath } from "../shared";

/** Как часто опрашиваем прогресс, пока скан идёт (как у старой панели). Только для скана: «минимум 10 с» — правило про логи. */
const SCAN_POLL_MS = 5000;

const SCAN_STATUS: Record<string, string> = {
  idle: "не запускался",
  running: "идёт",
  paused_quota: "пауза — дневная квота исчерпана",
  done: "готово",
  stopped: "остановлен",
};

interface Scan {
  status: string;
  fromId: number | null;
  toId: number | null;
  nextId: number | null;
  added: number;
  cached: number;
  notFound: number;
  errors: number;
  apiUsage: string;
}

/** Ответ сервиса → состояние скана; поля, которых нет, — нули и null, а не падение. */
function toScan(raw: unknown): Scan {
  const r = obj(raw);
  return {
    status: typeof r.status === "string" ? r.status : "idle",
    fromId: num(r.fromId),
    toId: num(r.toId),
    nextId: num(r.nextId),
    added: num(r.added) ?? 0,
    cached: num(r.cached) ?? 0,
    notFound: num(r.notFound) ?? 0,
    errors: num(r.errors) ?? 0,
    apiUsage: typeof r.apiUsage === "string" ? r.apiUsage : "",
  };
}

type View = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; scan: Scan };

/** Целое ≥ 1 из поля; пусто, дробь, мусор — NaN. Строгое: parseInt("12abc") дал бы 12. */
const intOf = (s: string): number => (/^\s*\d+\s*$/.test(s) ? parseInt(s, 10) : NaN);

/** Скан библиотеки по диапазону kinopoisk_id: запуск, остановка, прогресс (опрос раз в 5 с, пока скан идёт). */
export default function LibraryScan({ service, onStatsChanged, active = true }: ToolProps & { active?: boolean }) {
  const { onForbidden } = usePulse();
  const fail = useActionFail();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);
  const lastStatus = useRef<string | null>(null);

  const apply = (raw: unknown) => {
    const scan = toScan(raw);
    // Скан дошёл до конца (или встал на квоте): в библиотеке появились фильмы — плитки страницы устарели.
    if (lastStatus.current === "running" && scan.status !== "running") onStatsChanged?.();
    lastStatus.current = scan.status;
    loaded.current = true;
    setView({ kind: "ok", scan });
  };

  const running = view.kind === "ok" && view.scan.status === "running";

  // Опрос идёт только пока скан идёт и инструмент открыт (auto: running && active); при уходе с экрана или на другую
  // пилюлю usePoll снимает таймер.
  // Первая загрузка — immediate. Пока данных нет, сбой рисуем сами; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(
    async () => {
      try {
        apply(await api<unknown>(svcPath(service.id, "library/scan")));
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setView({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    SCAN_POLL_MS,
    { auto: running && active },
  );

  // Возврат на пилюлю (active: false -> true) — один свежий запрос: пока инструмент был скрыт, скан могли запустить
  // или остановить не отсюда, а кнопки «Обновить» у скана нет. Первое монтирование не считается (его грузит immediate),
  // а повторов на каждый рендер нет: срабатывает только переход.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void refresh();
    wasActive.current = active;
  }, [active, refresh]);

  const start = async () => {
    const f = intOf(from);
    const t = intOf(to);
    if (!Number.isFinite(f) || !Number.isFinite(t) || f < 1 || t < f) {
      setFormError("Нужны целые kinopoisk_id, «от» ≤ «до».");
      return;
    }
    setFormError("");
    if (view.kind === "ok" && view.scan.status === "running") {
      const ok = await confirm({
        title: "Запустить новый скан?",
        body: `Скан уже идёт (${view.scan.fromId ?? "—"}–${view.scan.toId ?? "—"}). Запустить новый диапазон ${f}–${t}? Прогресс текущего скана потеряется.`,
        confirmLabel: "Запустить",
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      apply(await api<unknown>(svcPath(service.id, "library/scan"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: f, to: t }),
      }));
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setBusy(false);
  };

  const stop = async () => {
    setBusy(true);
    try {
      apply(await api<unknown>(svcPath(service.id, "library/scan/stop"), { method: "POST" }));
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setBusy(false);
  };

  if (view.kind === "loading") return <EmptyState kind="loading" />;
  if (view.kind === "error") {
    return <EmptyState kind="error" title="Не получилось загрузить состояние скана" text={view.text} action={{ label: "Повторить", onClick: () => { setView({ kind: "loading" }); void refresh(); } }} />;
  }

  const s = view.scan;
  const started = s.status !== "idle";
  const total = s.fromId !== null && s.toId !== null ? s.toId - s.fromId + 1 : 0;
  const passed = started && s.nextId !== null && s.fromId !== null ? Math.max(0, Math.min(s.nextId - s.fromId, total)) : 0;
  const pct = total > 0 ? Math.round((passed / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Скан по kinopoisk_id">Просматривает диапазон id подряд и добавляет найденные фильмы в библиотеку.</ToolHead>

      <Facts>
        {started && (
          <>
            <Row label="Диапазон" value={`${s.fromId ?? "—"}–${s.toId ?? "—"}`} />
            <Row label="Статус" value={SCAN_STATUS[s.status] ?? s.status} />
            <Row label="Пройдено" value={`${passed} / ${total}`} />
            <Row label="Добавлено" value={s.added} />
            <Row label="Уже были в кэше" value={s.cached} />
            <Row label="Не найдено" value={s.notFound} />
            <Row label="Ошибок" value={s.errors} />
          </>
        )}
        {!started && <Row label="Статус" value={SCAN_STATUS.idle} />}
        <Row label="Квота на скан/импорт сегодня" value={s.apiUsage || "—"} />
      </Facts>
      {started && total > 0 && (
        <div role="progressbar" aria-label="Прогресс скана" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 overflow-hidden rounded-full border border-card-border">
          <div className="h-full bg-flame-tip" style={{ width: `${pct}%` }} />
        </div>
      )}
      {running && <p className="m-0 text-xs text-ink-dim">Прогресс обновляется сам, пока скан идёт.</p>}

      <form
        className="flex flex-col gap-3"
        onSubmit={e => { e.preventDefault(); void start(); }}
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
          <Field label="От id" type="number" min={1} step={1} inputMode="numeric" value={from} onChange={e => setFrom(e.target.value)} />
          <Field label="До id" type="number" min={1} step={1} inputMode="numeric" value={to} onChange={e => setTo(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={busy}>Запустить</Button>
          <Button variant="danger" disabled={!running || busy} onClick={() => void stop()}>Остановить</Button>
        </div>
        {formError && <InlineError>{formError}</InlineError>}
      </form>
    </div>
  );
}
