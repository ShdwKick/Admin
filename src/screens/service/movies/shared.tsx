import { Facts, Row } from "../../../components/Facts";
import { formatNumber, num } from "../../../lib/format";

/** Адрес ручки Админки для сервиса: `/api/services/<id>/<rest>`. rest — без ведущего «/». */
export const svcPath = (serviceId: string, rest: string) => `/api/services/${encodeURIComponent(serviceId)}/${rest}`;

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
