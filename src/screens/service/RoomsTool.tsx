import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { pill } from "../../components/pill";
import { usePulse } from "../../components/Shell";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { formatDate, formatDateTime, formatNumber, plural } from "../../lib/format";
import { usePoll } from "../../lib/poll";
import type { Room } from "../../lib/types";
import { ms, str } from "../moderation/items";
import { RoomDialog } from "./RoomDialog";
import { hasRoomDetail, type ToolProps } from "./tools";

/** Слова статусов, которые знаем (Trip). Незнакомый статус показываем как пришёл. */
const ROOM_STATUS: Record<string, string> = { planning: "в планах", active: "в процессе", done: "завершена" };

interface RoomRow {
  rowId: string;
  /** Пусто, если сервис не прислал id: такую комнату показываем, но открыть не можем. */
  id: string;
  title: string;
  destination: string;
  status: string;
  members: number | null;
  places: number | null;
  joinCode: string;
  createdAt: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Ответ сервиса → строки: поле может отсутствовать или быть другого типа, это не повод ронять экран. */
function toRows(rooms: unknown[]): RoomRow[] {
  const seen = new Map<string, number>();
  return rooms.map((raw, i) => {
    const r: Room = raw !== null && typeof raw === "object" ? (raw as Room) : {};
    const id = str(r.id);
    const base = id || `#${i}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return {
      rowId: `${base}|${n}`,
      id,
      title: str(r.title),
      destination: str(r.destination),
      status: str(r.status),
      members: num(r.membersCount),
      places: num(r.placesCount),
      joinCode: str(r.joinCode),
      createdAt: ms(r.createdAt),
    };
  });
}

/**
 * Вид экрана. unsupported — сервис ответил 404 (у него нет /internal/rooms): это «так задумано», а не сбой,
 * и различаем мы это ТОЛЬКО по статусу ответа (сервер отдаёт 404 лишь на 404 сервиса, остальное — 502).
 */
type View = { kind: "loading" } | { kind: "unsupported" } | { kind: "error"; text: string } | { kind: "ok"; rows: RoomRow[]; at: number };

export default function RoomsTool({ service }: ToolProps) {
  const { onForbidden } = usePulse();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<RoomRow | null>(null);
  const loaded = useRef(false);

  // Единственный источник запросов — usePoll (контракт ошибок в poll.ts); таймера нет (auto: false), обновление — кнопкой.
  // Пока данных нет, сбой рисуем сами и не пробрасываем; когда они есть — бросаем, тост покажет usePoll.
  const refresh = usePoll(
    async () => {
      try {
        const res = await api<{ rooms?: unknown }>(`/api/services/${encodeURIComponent(service.id)}/rooms`);
        if (res?.rooms != null && !Array.isArray(res.rooms)) throw new Error("неожиданный ответ сервиса: rooms не список");
        setView({ kind: "ok", rows: toRows(res?.rooms ?? []), at: Date.now() });
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (e instanceof HttpError && e.status === 404) return setView({ kind: "unsupported" });
        if (loaded.current) throw e;
        setView({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    60_000,
    { immediate: false, auto: false },
  );
  // Первая загрузка — своим вызовом, а не immediate: у usePoll без auto «сразу» пропускается, если вкладка
  // в этот момент скрыта (страницу открыли фоновой вкладкой), а повторного случая уже не будет — слушателя нет.
  // Вызов по требованию (refresh) от видимости не зависит.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };
  const retry = () => {
    setView({ kind: "loading" });
    void refresh();
  };

  const rows = view.kind === "ok" ? view.rows : [];
  // Фильтр по статусу — только если реально встретилось больше одного значения (у Puzzle статуса нет вовсе:
  // единственное «—» было бы заглушкой). Список строим из того, что пришло, а не из словаря.
  const statuses = useMemo(() => [...new Set(rows.map(r => r.status).filter(Boolean))], [rows]);
  const showStatus = statuses.length > 1;
  const activeStatus = showStatus && statuses.includes(status) ? status : "";
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => (!q || r.title.toLowerCase().includes(q) || r.joinCode.toLowerCase().includes(q)) && (!activeStatus || r.status === activeStatus));
  }, [rows, search, activeStatus]);

  const clickable = hasRoomDetail(service.id);
  const columns = useMemo<DataColumn<RoomRow>[]>(
    () => [
      {
        id: "title",
        header: "Название",
        value: r => r.title,
        cell: r =>
          clickable && r.id ? (
            // Кнопка без своего обработчика: клик по ней всплывает в onRowClick строки (DataTable) — для клавиатуры.
            <button type="button" title="Открыть подробности комнаты" className="min-w-[8rem] rounded text-left text-accent-text [overflow-wrap:anywhere] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip">
              {r.title || "—"}
            </button>
          ) : (
            <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{r.title || "—"}</span>
          ),
      },
      { id: "destination", header: "Направление", value: r => r.destination, cell: r => <span className="[overflow-wrap:anywhere]">{r.destination || "—"}</span> },
      { id: "status", header: "Статус", value: r => ROOM_STATUS[r.status] ?? r.status, cell: r => <span className="whitespace-nowrap">{ROOM_STATUS[r.status] ?? (r.status || "—")}</span> },
      { id: "members", header: "Участники", sort: "number", value: r => r.members ?? -1, cell: r => <span className="tabular-nums">{r.members === null ? "—" : formatNumber(r.members)}</span> },
      { id: "places", header: "Мест", sort: "number", value: r => r.places ?? -1, cell: r => <span className="tabular-nums">{r.places === null ? "—" : formatNumber(r.places)}</span> },
      { id: "code", header: "Код", value: r => r.joinCode, cell: r => (r.joinCode ? <code className="whitespace-nowrap text-[12px]">{r.joinCode}</code> : "—") },
      {
        id: "created",
        header: "Создана",
        sort: "number",
        value: r => r.createdAt ?? 0,
        cell: r => <span className="whitespace-nowrap">{formatDate(r.createdAt)}</span>,
      },
    ],
    [clickable],
  );

  if (view.kind === "loading") return <div className="p-6"><EmptyState kind="loading" /></div>;
  if (view.kind === "unsupported") {
    return <div className="p-6"><EmptyState kind="unsupported" text="Комнаты этот сервис не ведёт — это не сбой." /></div>;
  }
  if (view.kind === "error") {
    return <div className="p-6"><EmptyState kind="error" title="Не получилось загрузить комнаты" text={view.text} action={{ label: "Повторить", onClick: retry }} /></div>;
  }

  const n = shown.length;
  const isFiltered = search.trim() !== "" || activeStatus !== "";
  const reset = () => { setSearch(""); setStatus(""); };

  return (
    <div className="overflow-hidden rounded-2xl border border-card-border bg-card">
      <div className="flex flex-col gap-2 border-b border-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Input className="min-w-0 max-w-xs flex-1 basis-48" placeholder="Поиск по названию или коду" aria-label="Поиск по названию или коду" value={search} onChange={e => setSearch(e.target.value)} />
          <span className="text-xs text-ink-dim" role="status">
            {isFiltered ? `${n} из ${rows.length}` : `${n} ${plural(n, "комната", "комнаты", "комнат")}`}
          </span>
          <span className="ml-auto flex items-center gap-2">
            <span className="text-xs text-ink-dim" title="Когда список получен в последний раз">Обновлено: {formatDateTime(view.at)}</span>
            <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
          </span>
        </div>
        {showStatus && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Статус">
            <button type="button" aria-pressed={activeStatus === ""} onClick={() => setStatus("")} className={pill(activeStatus === "")}>Все статусы</button>
            {statuses.map(s => (
              <button key={s} type="button" aria-pressed={activeStatus === s} onClick={() => setStatus(s)} className={pill(activeStatus === s)}>{ROOM_STATUS[s] ?? s}</button>
            ))}
          </div>
        )}
      </div>
      <DataTable
        label="Комнаты"
        columns={columns}
        rows={shown}
        getRowId={r => r.rowId}
        onRowClick={clickable ? r => { if (r.id) setOpen(r); } : undefined}
        empty={
          rows.length === 0
            ? <EmptyState kind="empty" title="Комнат пока нет" text="Сервис отвечает, но ни одной комнаты не завёл." />
            : <EmptyState kind="empty" title="Ничего не нашлось" text="Под этот поиск и статус комнат нет." action={{ label: "Сбросить", onClick: reset }} />
        }
      />
      {open && <RoomDialog serviceId={service.id} baseUrl={service.baseUrl} room={{ id: open.id, title: open.title }} onClose={() => setOpen(null)} />}
    </div>
  );
}
