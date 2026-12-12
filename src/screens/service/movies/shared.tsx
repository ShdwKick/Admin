import { useCallback, useId, type ReactNode } from "react";
import { usePulse } from "../../../components/Shell";
import { Input } from "../../../components/ui/input";
import { AuthRequiredError, ForbiddenError, errorMessage } from "../../../lib/api";
import { login } from "../../../lib/auth";
import { formatNumber } from "../../../lib/format";
import { toast } from "../../../lib/toast";
import { cn } from "../../../lib/utils";

/** Адрес ручки Админки для сервиса: `/api/services/<id>/<rest>`. rest — без ведущего «/». */
export const svcPath = (serviceId: string, rest: string) => `/api/services/${encodeURIComponent(serviceId)}/${rest}`;

/** Число из поля сервиса: конечное число или null (строка, null, мусор — «нет данных», а не 0). */
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Ответ сервиса как объект: не объект (null, массив, строка) — пустой. */
export const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Что делать с ошибкой ДЕЙСТВИЯ (клик, не опрос): нет входа — на вход, 403 — гейт оболочки, остальное — тост.
 * Возвращает текст ошибки для тех, кто рисует её на месте; для первых двух случаев — null (экран уходит).
 * Обработчики кликов зовутся без await, поэтому наружу ошибка не бросается (см. api.ts).
 */
export function useActionFail() {
  const { onForbidden } = usePulse();
  return useCallback(
    (e: unknown): string | null => {
      if (e instanceof AuthRequiredError) {
        login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`));
        return null;
      }
      if (e instanceof ForbiddenError) {
        onForbidden();
        return null;
      }
      return errorMessage(e);
    },
    [onForbidden],
  );
}

/** Поле формы с видимой подписью над ним (подписи-placeholder исчезают при вводе и не читаются как подпись). */
export function Field({ label, hint, className, ...rest }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-xs text-ink-dim [overflow-wrap:anywhere]">{label}</label>
      <Input id={id} {...rest} />
      {hint && <span className="text-[11px] text-ink-dim">{hint}</span>}
    </div>
  );
}

/** Строка «подпись — значение» в карточке со списком показателей. */
export function Row({ label, value, tone }: { label: string; value: ReactNode; tone?: "warn" }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] py-1.5 text-[13px] last:border-b-0">
      <dt className={cn("min-w-0 [overflow-wrap:anywhere]", tone === "warn" ? "text-warn-text" : "text-ink-dim")}>{label}</dt>
      <dd className={cn("m-0 min-w-0 font-medium tabular-nums [overflow-wrap:anywhere]", tone === "warn" ? "text-warn-text" : "text-ink")}>{value}</dd>
    </div>
  );
}

/** Карточка-список показателей. */
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("m-0 rounded-xl border border-card-border bg-card px-4 py-1", className)}>{children}</dl>;
}

/** Ошибка действия на месте результата (как у старой панели): красная рамка, role=alert. */
export function InlineError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 rounded-xl border border-danger-solid px-4 py-3 text-[13px] text-danger-text [overflow-wrap:anywhere]">
      {children}
    </p>
  );
}

/** Заголовок инструмента и однострочное пояснение, что он делает. */
export function ToolHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="m-0 text-[15px] font-semibold text-ink">{title}</h2>
      {children && <p className="m-0 text-[13px] text-ink-dim">{children}</p>}
    </div>
  );
}

/** Результат импорта (подборки или по параметрам): поля ответа сервиса, предупреждения про квоту и про пропуски. */
export function ImportResult({ data, kind }: { data: Record<string, unknown>; kind: "collection" | "filter" }) {
  const partial = data.partial === true;
  const skipped = num(data.skipped) ?? 0;
  const count = num(data.moviesCount);
  const fmt = (n: number | null) => (n === null ? "—" : formatNumber(n));
  return (
    <div className="flex flex-col gap-2" role="status">
      {partial && (
        <p className="m-0 rounded-xl border border-warn-solid px-4 py-3 text-[13px] text-warn-text">
          {kind === "collection"
            ? "Квота кончилась раньше срока — собрана только часть подборки. Запустите импорт того же slug ещё раз позже, когда квота освободится, чтобы дособрать остальное."
            : "Квота кончилась раньше срока — собрана только часть. Запустите ещё раз позже с теми же параметрами, чтобы дособрать остальное."}
        </p>
      )}
      <Facts>
        {kind === "collection" ? (
          <Row label={typeof data.name === "string" && data.name ? data.name : "Подборка"} value={`${fmt(count)} фильмов${partial ? " (частично)" : ""}`} />
        ) : (
          <>
            <Row label="Подходит под фильтр всего" value={fmt(num(data.totalMatched))} />
            <Row label="Импортировано" value={`${fmt(count)}${partial ? " (частично)" : ""}`} />
          </>
        )}
        {skipped > 0 && <Row tone="warn" label="Пропущено (кривые данные у Кинопоиска)" value={fmt(skipped)} />}
        <Row label="Уже были детали" value={fmt(num(data.alreadyCached))} />
        <Row label="Поставлено в очередь докачки" value={fmt(num(data.queued))} />
      </Facts>
    </div>
  );
}
