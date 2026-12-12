import { useMemo, useRef, useState } from "react";
import { DataTable, type DataColumn } from "../../../components/DataTable";
import { confirm } from "../../../components/ConfirmDialog";
import { EmptyState } from "../../../components/EmptyState";
import { usePulse } from "../../../components/Shell";
import { Button } from "../../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../../lib/api";
import { formatDate, formatNumber, ms, num, obj, str } from "../../../lib/format";
import { usePoll } from "../../../lib/poll";
import { toast } from "../../../lib/toast";
import type { ToolProps } from "../tools";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { useActionFail } from "../../../components/useActionFail";
import { svcPath } from "../shared";
import { ImportResult } from "./shared";

interface Collection {
  id: string;
  name: string;
  slug: string;
  source: string;
  moviesCount: number | null;
  updatedAt: number | null;
}

function toRows(raw: unknown): Collection[] {
  const list = obj(raw).collections;
  if (!Array.isArray(list)) return [];
  return list.map(c => {
    const r = obj(c);
    return { id: str(r.id), name: str(r.name), slug: str(r.slug), source: str(r.source), moviesCount: num(r.moviesCount), updatedAt: ms(r.updatedAt) };
  });
}

type List = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; rows: Collection[] };
type Result = { kind: "none" } | { kind: "busy" } | { kind: "error"; text: string } | { kind: "ok"; data: Record<string, unknown> };

/** Импорт подборки Кинопоиска по slug и список уже заведённых подборок с удалением. */
export default function CollectionImport({ service, onStatsChanged }: ToolProps) {
  const { onForbidden } = usePulse();
  const fail = useActionFail();
  const [list, setList] = useState<List>({ kind: "loading" });
  const [slug, setSlug] = useState("");
  const [slugError, setSlugError] = useState("");
  const [result, setResult] = useState<Result>({ kind: "none" });
  const [deleting, setDeleting] = useState<string | null>(null);
  const loaded = useRef(false);

  const refresh = usePoll(
    async () => {
      try {
        setList({ kind: "ok", rows: toRows(await api<unknown>(svcPath(service.id, "collections"))) });
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        setList({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    0, // таймера нет (auto: false): список обновляется после действий
    { auto: false },
  );

  const importSlug = async () => {
    const s = slug.trim();
    if (!s) {
      setSlugError("Укажите slug подборки — например top250.");
      return;
    }
    setSlugError("");
    setResult({ kind: "busy" });
    try {
      // Сервис собирает подборку синхронно (до 250 фильмов): у этой ручки таймаут 20 с, ответ может идти долго.
      const data = await api<unknown>(svcPath(service.id, "collections/import"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: s }),
      });
      setResult({ kind: "ok", data: obj(data) });
      setSlug("");
      onStatsChanged?.();
      void refresh();
    } catch (e) {
      const text = fail(e);
      setResult(text === null ? { kind: "none" } : { kind: "error", text });
    }
  };

  const remove = async (c: Collection) => {
    const ok = await confirm({
      title: "Удалить подборку?",
      body: `Удалить подборку «${c.name}» из библиотеки? Сами фильмы останутся в кэше, удаляется только группировка.`,
      danger: true,
      confirmLabel: "Удалить",
    });
    if (!ok) return;
    setDeleting(c.id);
    try {
      await api<unknown>(svcPath(service.id, `collections/${encodeURIComponent(c.id)}`), { method: "DELETE" });
      onStatsChanged?.();
      await refresh();
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setDeleting(null);
  };

  const columns = useMemo<DataColumn<Collection>[]>(
    () => [
      { id: "name", header: "Название", value: r => r.name, cell: r => <span className="block min-w-[10rem] [overflow-wrap:anywhere]">{r.name || "—"}</span> },
      { id: "slug", header: "Slug", value: r => r.slug, cell: r => <code className="block min-w-[9rem] text-[12px] [overflow-wrap:anywhere]">{r.slug || "—"}</code> },
      { id: "source", header: "Источник", value: r => r.source, cell: r => <span className="whitespace-nowrap">{r.source === "kinopoisk" ? "Кинопоиск" : "Своя"}</span> },
      { id: "count", header: "Фильмов", sort: "number", value: r => r.moviesCount ?? -1, cell: r => <span className="tabular-nums">{r.moviesCount === null ? "—" : formatNumber(r.moviesCount)}</span> },
      { id: "updated", header: "Обновлено", sort: "number", value: r => r.updatedAt ?? 0, cell: r => <span className="whitespace-nowrap">{formatDate(r.updatedAt)}</span> },
      {
        id: "actions",
        header: "Действия",
        hideHeader: true,
        stickyRight: true,
        cell: r => (
          <Button size="sm" variant="danger" disabled={deleting !== null || r.id === ""} onClick={e => { e.stopPropagation(); void remove(r); }}>
            {deleting === r.id ? "Удаляю…" : "Удалить"}
          </Button>
        ),
      },
    ],
    // remove замыкает service/fail — они стабильны на время жизни экрана; deleting нужен кнопке.
    [deleting],
  );

  const rows = list.kind === "ok" ? list.rows : [];

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Импорт подборки Кинопоиска">
        Собирает подборку целиком по её slug (например, top250). Детали фильмов докачиваются фоном через очередь докачки.
      </ToolHead>

      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void importSlug(); }}>
        <div className="flex flex-wrap items-end gap-3">
          <Field className="min-w-[12rem] max-w-sm flex-1 basis-56" label="Slug подборки" placeholder="например top250" autoComplete="off" spellCheck={false} value={slug} onChange={e => setSlug(e.target.value)} />
          <Button type="submit" variant="primary" disabled={result.kind === "busy"}>{result.kind === "busy" ? "Импортирую…" : "Импортировать с Кинопоиска"}</Button>
        </div>
        {slugError && <InlineError>{slugError}</InlineError>}
      </form>

      {result.kind === "busy" && <p role="status" className="m-0 text-[13px] text-ink-dim">Сервис собирает подборку — это может занять до 20 секунд, не закрывайте вкладку.</p>}
      {result.kind === "error" && <InlineError>{result.text}</InlineError>}
      {result.kind === "ok" && <ImportResult kind="collection" data={result.data} />}

      <div className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold text-ink">Заведённые подборки</h3>
        {list.kind === "loading" && <EmptyState kind="loading" />}
        {list.kind === "error" && <EmptyState kind="error" title="Не получилось загрузить подборки" text={list.text} action={{ label: "Повторить", onClick: () => { setList({ kind: "loading" }); void refresh(); } }} />}
        {list.kind === "ok" && (
          <div className="overflow-hidden rounded-2xl border border-card-border bg-card">
            <DataTable
              label="Подборки"
              columns={columns}
              rows={rows}
              getRowId={r => r.id || r.slug}
              empty={<EmptyState kind="empty" title="Пока ничего не импортировано" />}
            />
          </div>
        )}
      </div>
    </div>
  );
}
