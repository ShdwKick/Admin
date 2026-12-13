import { useMemo } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { formatDate, formatDateTime, ms, plural, str } from "../../lib/format";
import type { QueueType, UserRecord } from "../../lib/types";
import type { Act } from "./actions";
import { ProposedCategory, ServiceImage, StatusBadge } from "./Photo";
import { TYPE_INFO, imageSrc, loginOf, rowTitle, type Row } from "./items";

/** Что известно про очередь этого типа у сервисов в текущем выборе (все или один). */
export interface Scope {
  /** Выбранный сервис; null — все. */
  selected: { id: string; name: string } | null;
  /** Сервисы выбора, у которых очередь ЕСТЬ (ответили 200, пусть и пустой). */
  answered: string[];
  /** Сервисы выбора, у которых очередь не получена (отказ), с причиной. */
  failed: { name: string; error: string }[];
}

interface Ctx {
  nameOf: (serviceId: string) => string;
  baseUrlOf: (serviceId: string) => string | undefined;
  users: Map<string, UserRecord>;
  busy: Set<string>;
  onAct: (act: Act, row: Row) => void;
  onOpen: (row: Row) => void;
  /** Очереди одного сервиса на его странице: колонка «Сервис» там — одно и то же слово в каждой строке, её нет (как у логов). */
  serviceId?: string;
}

function Who({ id, users }: { id: string; users: Map<string, UserRecord> }) {
  if (!id) return <span className="text-ink-dim">—</span>;
  const login = loginOf(users, id);
  return login
    ? <span title={`ID ${id}`}>{login}</span>
    : <code className="font-mono text-[11px] text-ink-dim" title="Логин не найден среди аккаунтов — показан ID">{id.length > 12 ? `${id.slice(0, 8)}…` : id}</code>;
}

const Muted = ({ children }: { children: import("react").ReactNode }) => <span className="text-[12px] text-ink-dim">{children}</span>;

function columnsFor(type: QueueType, c: Ctx): DataColumn<Row>[] {
  const thumb: DataColumn<Row> = {
    id: "image",
    header: "Фото",
    hideHeader: true,
    cell: r => (
      <button
        type="button"
        onClick={() => c.onOpen(r)}
        aria-label={`Открыть фото «${rowTitle(r)}»`}
        title="Открыть крупно"
        className="block rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flame-tip"
      >
        <ServiceImage src={imageSrc(c.baseUrlOf(r.serviceId), r.item.imageUrl)} alt="" className="h-12 w-16 rounded object-cover" placeholderClass="h-12 w-16" />
      </button>
    ),
  };
  const title: DataColumn<Row> = {
    id: "title",
    header: "Название",
    value: r => rowTitle(r),
    sort: "text",
    cell: r => (
      <div className="min-w-[8rem] max-w-[16rem] [overflow-wrap:anywhere]">
        {rowTitle(r)}
        {r.item.notForKids === true && <span className="ml-1.5 whitespace-nowrap rounded border border-card-border px-1 text-[10.5px] text-ink-dim" title="Пометка «не для детей»">не для детей</span>}
      </div>
    ),
  };
  const service: DataColumn<Row> = {
    id: "service",
    header: "Сервис",
    value: r => c.nameOf(r.serviceId),
    sort: "text",
    cell: r => (
      <span className="flex items-center gap-2 whitespace-nowrap text-[12.5px]">
        <span className="text-[15px]"><ServiceMarkSlot id={r.serviceId} /></span>
        {c.nameOf(r.serviceId)}
      </span>
    ),
  };
  const created: DataColumn<Row> = {
    id: "createdAt",
    header: "Когда",
    value: r => ms(r.item.createdAt) ?? 0,
    sort: "number",
    cell: r => {
      const t = ms(r.item.createdAt);
      return <span title={t ? formatDateTime(t) : undefined}><Muted>{t ? formatDate(t) : "—"}</Muted></span>;
    },
  };
  const uploader: DataColumn<Row> = {
    id: "owner",
    header: "Загрузил",
    cell: r => <Who id={str(r.item.ownerUserId)} users={c.users} />,
  };
  const room: DataColumn<Row> = {
    id: "room",
    header: "Комната",
    cell: r => <span className="block min-w-[4rem] max-w-[14rem] text-[12.5px] [overflow-wrap:anywhere]">{str(r.item.roomTitle) || "—"}</span>,
  };

  const serviceCol = c.serviceId ? [] : [service];

  const actions: DataColumn<Row> = {
    id: "actions",
    header: "Действия",
    hideHeader: true,
    // Решения — смысл экрана: кнопки видны всегда, на любой ширине, поэтому колонка закреплена без порога.
    // Плата за закрепление — она закрывает то, что под ней; поэтому «Когда» (по ней таблица отсортирована
    // по умолчанию) стоит слева, сразу за названием, а не последней перед «Действиями». Это помогает не
    // везде: на 1024 и 920 px дата видна во всех очередях, а около 860 px и уже, при развёрнутом меню (оно
    // по умолчанию), карточка становится тесной и дата уходит под колонку решений — на 800 px измерено в
    // двух очередях из трёх; со свёрнутым меню возвращается на всех проверенных ширинах. Под колонкой
    // остаются также «Комната», «Статус» или «Сервис»: первых двух нет больше нигде в таблице (в диалоге
    // фото они есть). Плата сознательная: кнопки решений — смысл экрана. В библиотеке Puzzle порог
    // (stickyRightFrom) уместен — там в закреплённой колонке правка строки, а не решение по очереди.
    stickyRight: true,
    cell: r => {
      const busy = c.busy.has(r.key) || !r.id;
      const name = rowTitle(r);
      const decidable = type !== "photos" || r.item.moderationStatus === "pending";
      const kids = r.item.notForKids === true;
      return (
        <div className="flex items-center justify-end gap-1.5">
          {decidable && <Button size="sm" disabled={busy} aria-label={`Одобрить: ${name}`} onClick={() => c.onAct("approve", r)}>Одобрить</Button>}
          {decidable && <Button size="sm" disabled={busy} aria-label={`Отклонить: ${name}`} onClick={() => c.onAct("reject", r)}>Отклонить</Button>}
          {type !== "categories" && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" disabled={busy} aria-label={`Ещё действия: ${name}`}>
                  <span aria-hidden="true" className="text-base leading-none">⋯</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {type === "photos" && <DropdownMenuItem onSelect={() => c.onAct("notForKids", r)}>{kids ? "Снять пометку «не для детей»" : "Пометить «не для детей»"}</DropdownMenuItem>}
                {type === "photos" && <DropdownMenuSeparator />}
                {type === "photos" && <DropdownMenuItem danger onSelect={() => c.onAct("delete", r)}>Удалить…</DropdownMenuItem>}
                <DropdownMenuItem danger onSelect={() => c.onAct("ban", r)}>Забанить загрузившего…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      );
    },
  };

  switch (type) {
    case "room-uploads":
      return [thumb, title, created, uploader, room, ...serviceCol, actions];
    case "photos":
      return [
        thumb,
        title,
        created,
        { id: "category", header: "Категория", cell: r => <span className="block min-w-[4rem] max-w-[14rem] text-[12.5px] [overflow-wrap:anywhere]"><ProposedCategory name={r.item.categoryName} status={r.item.categoryStatus} /></span> },
        uploader,
        room,
        {
          id: "status",
          header: "Статус",
          cell: r => (
            <div>
              <StatusBadge status={r.item.moderationStatus} />
              {str(r.item.moderationReason) && <div className="mt-0.5 min-w-[6rem] max-w-[8rem] [overflow-wrap:anywhere] text-[11px] text-ink-dim">{str(r.item.moderationReason)}</div>}
            </div>
          ),
        },
        ...serviceCol,
        actions,
      ];
    case "categories":
      return [
        title,
        created,
        { id: "slug", header: "Алиас", cell: r => <code className="font-mono text-[12px]">{str(r.item.slug) || "—"}</code> },
        { id: "owner", header: "Предложил", cell: r => <Who id={str(r.item.createdBy)} users={c.users} /> },
        ...serviceCol,
        actions,
      ];
  }
}

/**
 * Один раздел: свой заголовок, счёт, таблица и набор действий. «Пусто» и «этого
 * у сервиса нет» и «не удалось спросить» — три разных вида, не путать.
 */
export function QueueSection({ type, rows, scope, unreadable, ...ctx }: { type: QueueType; rows: Row[]; scope: Scope; /** Элементов, которые сервис прислал в непонятной форме: в числе меню они есть, строк из них нет. */ unreadable: number } & Ctx) {
  const info = TYPE_INFO[type];
  const { nameOf, baseUrlOf, users, busy, onAct, onOpen, serviceId } = ctx;
  const columns = useMemo(
    () => columnsFor(type, { nameOf, baseUrlOf, users, busy, onAct, onOpen, serviceId }),
    [type, nameOf, baseUrlOf, users, busy, onAct, onOpen, serviceId],
  );
  const n = rows.length;
  const partial = scope.failed.length > 0;

  let empty;
  if (scope.answered.length > 0) {
    empty = <EmptyState kind="empty" title="Нечего проверять" text={partial ? "Очередь пуста там, где она получена; у части сервисов очередь не получена (см. выше)." : info.nothing} />;
  } else if (partial) {
    empty = <EmptyState kind="error" title="Очередь не получена" text={scope.failed.map(f => `${f.name}: ${f.error}`).join("; ")} />;
  } else if (scope.selected) {
    empty = <EmptyState kind="unsupported" text={`«${scope.selected.name}» не ведёт такую очередь.`} />;
  } else {
    empty = <EmptyState kind="unsupported" title="Такой очереди нет ни у одного сервиса" />;
  }

  return (
    <section aria-labelledby={`mod-${type}`} className="overflow-hidden rounded-2xl border border-card-border bg-card">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-3">
        <h2 id={`mod-${type}`} className="m-0 text-base font-semibold text-ink">{info.title}</h2>
        <span className="text-[12px] text-ink-dim" data-count={n}>
          {n} {plural(n, info.one, info.few, info.many)}
        </span>
        {partial && (
          <span className="text-[12px] text-warn-text">
            <span aria-hidden="true">◆ </span>очередь не получена у: {scope.failed.map(f => f.name).join(", ")}, число неполное
          </span>
        )}
        {unreadable > 0 && (
          <span className="text-[12px] text-warn-text">
            <span aria-hidden="true">◆ </span>{unreadable} {plural(unreadable, "элемент", "элемента", "элементов")} в неожиданной форме не показано, но в числе меню учтено
          </span>
        )}
        <span className="basis-full text-[11.5px] text-ink-dim">{info.hint}</span>
      </div>
      <DataTable
        label={info.title}
        columns={columns}
        rows={rows}
        getRowId={r => r.key}
        initialSort={{ id: "createdAt", desc: true }}
        empty={empty}
      />
    </section>
  );
}
