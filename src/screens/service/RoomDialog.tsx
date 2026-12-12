import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { usePulse } from "../../components/Shell";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { login } from "../../lib/auth";
import { formatDateTime, formatNumber, ms, str } from "../../lib/format";
import { toast } from "../../lib/toast";
import type { RoomDetail } from "../../lib/types";
import { ServiceImage } from "../moderation/Photo";
import { imageSrc } from "../moderation/items";

interface Props {
  serviceId: string;
  /** Публичный адрес сервиса: картинки пазлов лежат у него, а не у Админки. Пусто — вместо картинки подпись. */
  baseUrl: string;
  room: { id: string; title: string };
  onClose: () => void;
}

type State = { kind: "loading" } | { kind: "unsupported" } | { kind: "error"; text: string } | { kind: "ok"; detail: RoomDetail };

type Member = NonNullable<RoomDetail["members"]>[number];
type Session = NonNullable<RoomDetail["sessions"]>[number];
type Added = NonNullable<RoomDetail["addedPuzzles"]>[number];

/** Элементы списка из ответа сервиса: не массив — пусто, не объект — отбрасываем. */
function list<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v.filter(x => x !== null && typeof x === "object") as T[]) : [];
}
const time = (v: unknown) => { const t = ms(v); return t ? formatDateTime(t) : "—"; };
const withId = <T,>(rows: T[]) => rows.map((r, i) => ({ ...r, rowId: String(i) }));
type Keyed<T> = T & { rowId: string };

const THUMB = "h-9 w-12 rounded object-cover";

/**
 * Подробности комнаты (пока отдаёт только Puzzle): участники, какие пазлы собирали, что добавлено и не начато.
 * Гость без входа — «anon:<uuid>» из куки: два разных id — минимум два разных браузера (это не доказывает «два
 * человека», но «одна и та же сессия» исключена), поэтому userId показываем как есть.
 */
export default function RoomDialog({ serviceId, baseUrl, room, onClose }: Props) {
  const { onForbidden } = usePulse();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async (isCurrent: () => boolean) => {
    try {
      const detail = await api<RoomDetail>(`/api/services/${encodeURIComponent(serviceId)}/rooms/${encodeURIComponent(room.id)}`);
      if (isCurrent()) setState({ kind: "ok", detail: detail !== null && typeof detail === "object" ? detail : {} });
    } catch (e) {
      if (!isCurrent()) return;
      if (e instanceof AuthRequiredError) { login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`)); return; }
      if (e instanceof ForbiddenError) { onForbidden(); return; }
      // 404: комнаты нет (её удалили) или сервис подробностей не отдаёт — решаем только по статусу.
      if (e instanceof HttpError && e.status === 404) { setState({ kind: "unsupported" }); return; }
      setState({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
    }
  }, [serviceId, room.id, onForbidden]);

  useEffect(() => {
    let current = true;
    setState({ kind: "loading" });
    void load(() => current);
    return () => { current = false; };
  }, [load, attempt]);

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{room.title || "Комната"}</DialogTitle>
          <DialogDescription>Подробности комнаты</DialogDescription>
        </DialogHeader>
        {state.kind === "loading" && <EmptyState kind="loading" />}
        {state.kind === "unsupported" && <EmptyState kind="unsupported" title="Подробностей нет" text="Комнату могли удалить, или сервис не отдаёт её подробности." />}
        {state.kind === "error" && <EmptyState kind="error" title="Не получилось загрузить подробности" text={state.text} action={{ label: "Повторить", onClick: () => setAttempt(a => a + 1) }} />}
        {state.kind === "ok" && <Body detail={state.detail} baseUrl={baseUrl} />}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Закрыть</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-[11px] font-semibold uppercase tracking-wider text-ink-dim">{title}</h3>
      <div className="overflow-hidden rounded-xl border border-card-border">{children}</div>
    </section>
  );
}

function Body({ detail, baseUrl }: { detail: RoomDetail; baseUrl: string }) {
  const members = useMemo(() => withId(list<Member>(detail.members)), [detail]);
  const sessions = useMemo(() => withId(list<Session>(detail.sessions)), [detail]);
  const added = useMemo(() => withId(list<Added>(detail.addedPuzzles)), [detail]);
  const code = str(detail.room?.joinCode);

  const memberCols = useMemo<DataColumn<Keyed<Member>>[]>(() => [
    {
      id: "name",
      header: "Имя",
      cell: m => (
        <span className="[overflow-wrap:anywhere]">
          {str(m.name) || str(m.username) || "—"}
          {m.role === "owner" && <Badge variant="admin" className="ml-2 whitespace-nowrap">владелец</Badge>}
        </span>
      ),
    },
    { id: "username", header: "Логин", cell: m => (str(m.username) ? <code className="text-[12px]">{str(m.username)}</code> : "—") },
    { id: "userId", header: "ID", cell: m => <code className="break-all text-[11.5px]">{str(m.userId) || "—"}</code> },
    { id: "joined", header: "Присоединился", cell: m => <span className="whitespace-nowrap">{time(m.joinedAt)}</span> },
  ], []);

  const sessionCols = useMemo<DataColumn<Keyed<Session>>[]>(() => [
    { id: "img", header: "Картинка", hideHeader: true, cell: s => <ServiceImage src={imageSrc(baseUrl, s.imageUrl)} alt="" className={THUMB} placeholderClass="h-9 w-12" /> },
    { id: "title", header: "Пазл", cell: s => <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{str(s.title) || "—"}</span> },
    {
      id: "progress",
      header: "Прогресс",
      cell: s => {
        const placed = typeof s.piecesPlaced === "number" ? formatNumber(s.piecesPlaced) : "?";
        const total = typeof s.piecesTotal === "number" ? formatNumber(s.piecesTotal) : "?";
        return <span className="whitespace-nowrap tabular-nums">{placed} / {total}{ms(s.completedAt) ? " — собран" : ""}</span>;
      },
    },
    { id: "started", header: "Начали", cell: s => <span className="whitespace-nowrap">{time(s.startedAt)}</span> },
  ], [baseUrl]);

  const addedCols = useMemo<DataColumn<Keyed<Added>>[]>(() => [
    { id: "img", header: "Картинка", hideHeader: true, cell: a => <ServiceImage src={imageSrc(baseUrl, a.imageUrl)} alt="" className={THUMB} placeholderClass="h-9 w-12" /> },
    { id: "title", header: "Пазл", cell: a => <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{str(a.title) || "—"}</span> },
    { id: "added", header: "Добавлено", cell: a => <span className="whitespace-nowrap">{time(a.addedAt)}</span> },
  ], [baseUrl]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-ink-dim">Код приглашения</dt>
        <dd className="m-0">{code ? <code>{code}</code> : "—"}</dd>
        <dt className="text-ink-dim">Создана</dt>
        <dd className="m-0">{time(detail.room?.createdAt)}</dd>
      </dl>
      <Section title="Участники">
        <DataTable label="Участники комнаты" columns={memberCols} rows={members} getRowId={m => m.rowId} empty={<EmptyState kind="empty" title="Участников нет" />} />
      </Section>
      <Section title="Пазлы, которые собирали">
        <DataTable label="Собранные пазлы" columns={sessionCols} rows={sessions} getRowId={s => s.rowId} empty={<EmptyState kind="empty" title="Пока никто ничего не собирал" />} />
      </Section>
      {added.length > 0 && (
        <Section title="Добавлено в библиотеку комнаты, но не собирали">
          <DataTable label="Добавленные пазлы" columns={addedCols} rows={added} getRowId={a => a.rowId} />
        </Section>
      )}
    </div>
  );
}
