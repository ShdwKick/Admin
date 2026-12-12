import { useRef, useState } from "react";
import { confirm } from "../../../components/ConfirmDialog";
import { EmptyState } from "../../../components/EmptyState";
import { Button } from "../../../components/ui/button";
import { HttpError, api } from "../../../lib/api";
import { num, obj, str } from "../../../lib/format";
import { toast } from "../../../lib/toast";
import type { ToolProps } from "../tools";
import { Facts, Row } from "../../../components/Facts";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { useActionFail } from "../../../components/useActionFail";
import { svcPath } from "../shared";

interface Found {
  id: string;
  title: string;
  year: string;
  usage: { rooms: number; marks: number; personalList: number };
}

type View =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "notfound"; id: string }
  | { kind: "error"; text: string; id: string }
  | { kind: "ok"; movie: Found };

/** Удаление фильма из библиотеки по kinopoisk_id: «Найти» показывает название и счётчики использования, удалить можно только неиспользуемый. */
export default function MovieDelete({ service, onStatsChanged }: ToolProps) {
  const fail = useActionFail();
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [view, setView] = useState<View>({ kind: "none" });
  const [deleting, setDeleting] = useState(false);
  // Номер поиска: ответ на устаревший запрос (человек успел искать другой id) на экран не попадает.
  const seq = useRef(0);

  const find = async (id: string) => {
    const my = ++seq.current;
    setView({ kind: "loading" });
    try {
      const d = obj(await api<unknown>(svcPath(service.id, `movies/${id}`)));
      if (my !== seq.current) return;
      const u = obj(d.usage);
      setView({
        kind: "ok",
        movie: { id, title: str(d.title), year: d.year ? str(d.year) : "", usage: { rooms: num(u.rooms) ?? 0, marks: num(u.marks) ?? 0, personalList: num(u.personalList) ?? 0 } },
      });
    } catch (e) {
      if (my !== seq.current) return;
      // 404 — обычный исход поиска («такого фильма нет»), 502 — сбой; различаем по статусу, не по тексту.
      if (e instanceof HttpError && e.status === 404) return setView({ kind: "notfound", id });
      const text = fail(e);
      setView(text === null ? { kind: "none" } : { kind: "error", text: e instanceof HttpError ? `${text} (HTTP ${e.status})` : text, id });
    }
  };

  const onFind = () => {
    if (!/^\s*\d+\s*$/.test(input) || parseInt(input, 10) < 1) {
      setInputError("Нужен целый kinopoisk_id.");
      return;
    }
    setInputError("");
    void find(String(parseInt(input, 10)));
  };

  const remove = async (m: Found) => {
    const label = `«${m.title}»${m.year ? ` (${m.year})` : ""}`;
    const ok = await confirm({
      title: "Удалить фильм?",
      body: `Удалить ${label} из библиотеки? Действие необратимо.`,
      danger: true,
      confirmLabel: "Удалить",
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api<unknown>(svcPath(service.id, `movies/${m.id}`), { method: "DELETE" });
      seq.current++;
      setView({ kind: "none" });
      setInput("");
      toast("success", `Фильм ${label} удалён из библиотеки.`);
      onStatsChanged?.();
    } catch (e) {
      // 404 на удалении — тот исход, которого человек и хотел: фильм уже убрали (гонка между «Найти» и «Удалить»).
      if (e instanceof HttpError && e.status === 404) {
        seq.current++;
        setView({ kind: "none" });
        setInput("");
        toast("info", `Фильма ${label} в библиотеке уже нет.`);
        onStatsChanged?.();
        setDeleting(false);
        return;
      }
      const text = fail(e);
      if (text !== null) {
        toast("error", `Не получилось: ${text}`);
        // Сервис мог отказать из-за гонки (фильм успели где-то использовать) — карточку обновляем свежим GET.
        void find(m.id);
      }
    }
    setDeleting(false);
  };

  const movie = view.kind === "ok" ? view.movie : null;
  const inUse = movie !== null && (movie.usage.rooms > 0 || movie.usage.marks > 0 || movie.usage.personalList > 0);

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Удаление фильма">
        Сначала найдите фильм по kinopoisk_id — будет видно, где он используется. Фильм, который где-то используется, сервис удалить не даст.
      </ToolHead>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); onFind(); }}>
        <div className="flex flex-wrap items-end gap-3">
          <Field className="w-44" label="kinopoisk_id" type="number" min={1} step={1} inputMode="numeric" value={input} onChange={e => setInput(e.target.value)} />
          <Button type="submit" disabled={view.kind === "loading"}>{view.kind === "loading" ? "Ищу…" : "Найти"}</Button>
        </div>
        {inputError && <InlineError>{inputError}</InlineError>}
      </form>

      {view.kind === "loading" && <EmptyState kind="loading" />}
      {view.kind === "notfound" && <EmptyState kind="empty" title="Фильма нет" text={`В библиотеке нет фильма с таким kinopoisk_id (${view.id}).`} />}
      {view.kind === "error" && <EmptyState kind="error" title="Не получилось найти фильм" text={view.text} action={{ label: "Повторить", onClick: () => void find(view.id) }} />}
      {movie && (
        <div className="flex flex-col gap-3">
          <Facts>
            <Row label="Фильм" value={`${movie.title || "—"}${movie.year ? ` (${movie.year})` : ""}`} />
            <Row label="В очередях/истории комнат" value={movie.usage.rooms} />
            <Row label="Оценок/просмотров" value={movie.usage.marks} />
            <Row label="В личных списках" value={movie.usage.personalList} />
          </Facts>
          {inUse && <InlineError>Используется — сначала уберите из комнат/списков, потом удаляйте.</InlineError>}
          <div>
            <Button variant="danger" disabled={inUse || deleting} onClick={() => void remove(movie)}>{deleting ? "Удаляю…" : "Удалить из библиотеки"}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
