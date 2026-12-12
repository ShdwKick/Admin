import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { api } from "../../../lib/api";
import type { ToolProps } from "../tools";
import { obj } from "../../../lib/format";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { useActionFail } from "../../../components/useActionFail";
import { svcPath } from "../shared";
import { ImportResult } from "./shared";

/** Значения формы по умолчанию — как у старой панели. */
const DEFAULTS = { yearFrom: "2018", yearTo: "", votesKpMin: "3000", ratingKpMin: "", genre: "", limit: "250" };

/** Пустое поле не отправляется вовсе (undefined): ни нулём, ни пустой строкой. */
const numOrUndef = (s: string): number | undefined => {
  const t = s.trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};

type Result = { kind: "none" } | { kind: "busy" } | { kind: "error"; text: string } | { kind: "ok"; data: Record<string, unknown> };

/** Импорт фильмов по параметрам (год, голоса, рейтинг, жанр), а не по диапазону kinopoisk_id. */
export default function ImportByFilter({ service, onStatsChanged }: ToolProps) {
  const fail = useActionFail();
  const [f, setF] = useState(DEFAULTS);
  const [result, setResult] = useState<Result>({ kind: "none" });
  const set = (k: keyof typeof DEFAULTS) => (e: React.ChangeEvent<HTMLInputElement>) => setF(prev => ({ ...prev, [k]: e.target.value }));

  const run = async () => {
    const body = {
      yearFrom: numOrUndef(f.yearFrom),
      yearTo: numOrUndef(f.yearTo),
      votesKpMin: numOrUndef(f.votesKpMin),
      ratingKpMin: numOrUndef(f.ratingKpMin),
      genre: f.genre.trim() || undefined,
      limit: numOrUndef(f.limit),
    };
    setResult({ kind: "busy" });
    try {
      // Сервис собирает список синхронно: у этой ручки таймаут 20 с, ответ может идти долго.
      const data = await api<unknown>(svcPath(service.id, "movies/import-by-filter"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setResult({ kind: "ok", data: obj(data) });
      onStatsChanged?.();
    } catch (e) {
      const text = fail(e);
      setResult(text === null ? { kind: "none" } : { kind: "error", text });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <ToolHead title="Импорт по параметрам">
        Подходит, когда нужны, например, недавние фильмы: диапазон kinopoisk_id с годом выхода не связан. Пустое поле — без ограничения.
      </ToolHead>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void run(); }}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
          <Field label="Год от" type="number" step={1} inputMode="numeric" value={f.yearFrom} onChange={set("yearFrom")} />
          <Field label="Год до" type="number" step={1} inputMode="numeric" value={f.yearTo} onChange={set("yearTo")} />
          <Field label="Голосов КП от" type="number" step={1} inputMode="numeric" value={f.votesKpMin} onChange={set("votesKpMin")} />
          <Field label="Рейтинг КП от" type="number" step={0.1} inputMode="decimal" value={f.ratingKpMin} onChange={set("ratingKpMin")} />
          <Field label="Жанр — необязательно" autoComplete="off" value={f.genre} onChange={set("genre")} />
          <Field label="Сколько фильмов" type="number" step={1} inputMode="numeric" value={f.limit} onChange={set("limit")} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={result.kind === "busy"}>{result.kind === "busy" ? "Импортирую…" : "Импортировать"}</Button>
          {result.kind === "busy" && <span role="status" className="text-[13px] text-ink-dim">Сервис собирает список — это может занять до 20 секунд, не закрывайте вкладку.</span>}
        </div>
      </form>
      {result.kind === "error" && <InlineError>{result.text}</InlineError>}
      {result.kind === "ok" && <ImportResult kind="filter" data={result.data} />}
    </div>
  );
}
