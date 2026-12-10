import { useMemo, type ReactNode } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { card, sectionTitle } from "./shared";
import { formatDateTime, formatLastSeen, plural } from "../../lib/format";
import { cn } from "../../lib/utils";
import type { FeedEntry, Pulse } from "../../lib/types";

const LEVEL: Record<string, { word: string; cls: string }> = {
  error: { word: "ошибка", cls: "border-danger-solid text-danger-text" },
  warn: { word: "предупреждение", cls: "border-warn-solid text-warn-text" },
  info: { word: "инфо", cls: "border-card-border text-ink-dim" },
};

// Ширина карточки, с которой строка помещается в одну линию: метаданные (знак, сервис, уровень, время ≈ 21rem)
// плюс не меньше ~16rem на сообщение. Уже — сообщение уходит на вторую строку целиком, а не выдавливается
// в колонку из одной буквы. Меряем по карточке (container query), а не по окну: ширину ей задают и меню, и соседняя колонка.
// Классы ниже записаны целиком: Tailwind ищет их в исходнике как есть, из кусков (`${WIDE}:flex-1`) утилита не родится.

function FeedRow({ entry, now, serviceName }: { entry: FeedEntry; now: number; serviceName: string }) {
  const level = LEVEL[entry.kind] ?? { word: entry.kind, cls: LEVEL.info.cls };
  return (
    // Метаданные — flex-none: их ширина известна и не отдаётся. Сообщение растёт и сужается (min-w-0), а когда
    // и этого мало, переносится на свою строку: в DOM сообщение стоит перед временем (так читается), order-last уводит его вниз только в узкой карточке.
    <li className="flex flex-wrap items-start gap-x-2.5 gap-y-1 px-4 py-2 text-[13px]">
      <span className="mt-0.5 flex-none text-[15px]"><ServiceMarkSlot id={entry.serviceId} /></span>
      <span className="w-20 flex-none truncate font-medium text-ink" title={serviceName}>{serviceName}</span>
      <span className={cn("mt-px w-[7.5rem] flex-none rounded border px-1.5 text-center text-[11px] leading-[18px]", level.cls)}>{level.word}</span>
      <span className="order-last min-w-0 basis-full break-words text-ink [@container(min-width:40rem)]:order-none [@container(min-width:40rem)]:flex-1 [@container(min-width:40rem)]:basis-0" title={entry.text}>{entry.text}</span>
      <time className="ml-auto flex-none whitespace-nowrap text-xs text-ink-dim" dateTime={new Date(entry.ts).toISOString()} title={formatDateTime(entry.ts)}>
        {formatLastSeen(entry.ts, now)}
      </time>
    </li>
  );
}

export function Feed({ pulse }: { pulse: Pulse }) {
  const { feed, services, failed } = pulse;
  const now = Date.now();
  const nameOf = useMemo(() => {
    const byId = new Map(services.map(s => [s.id, s.name]));
    // «admin» без одноимённого сервиса в конфиге — собственный лог Админки.
    return (id: string) => byId.get(id) ?? (id === "admin" ? "Админка" : id);
  }, [services]);
  const logFailures = failed.filter(f => f.part === "logs");
  const n = feed.length;

  let body: ReactNode;
  if (n > 0) {
    body = (
      <ul className="m-0 list-none divide-y divide-card-border p-0">
        {/* Индекс в ключе: два одинаковых события одного сервиса в одну миллисекунду допустимы. */}
        {feed.map((e, i) => (
          <FeedRow key={`${i}|${e.ts}|${e.serviceId}`} entry={e} now={now} serviceName={nameOf(e.serviceId)} />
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
        text={logFailures.length ? "В полученных логах за последние 24 часа нет ни предупреждений, ни ошибок. Часть логов не получена — подробности справа." : "За последние 24 часа ни предупреждений, ни ошибок в логах сервисов. Это не сбой."}
        className="my-8"
      />
    );
  }

  return (
    <section aria-label="Предупреждения и ошибки" className={cn(card, "[container-type:inline-size]")}>
      {/* gap-x: заголовок и подпись не слипаются, когда оба в одной строке, и остаётся зазор, когда подпись переносится. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-card-border px-4 py-2.5">
        <h2 className={sectionTitle}>Предупреждения и ошибки</h2>
        <span className="text-xs text-ink-dim">
          {n > 0 ? `последние ${n} ${plural(n, "запись", "записи", "записей")} за 24 часа` : "за 24 часа"}
        </span>
      </div>
      {body}
    </section>
  );
}
