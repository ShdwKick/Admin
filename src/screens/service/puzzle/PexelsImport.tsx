import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "../../../components/EmptyState";
import { Facts, Row } from "../../../components/Facts";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { Button } from "../../../components/ui/button";
import { useActionFail } from "../../../components/useActionFail";
import { formatDateTime } from "../../../lib/format";
import { cn } from "../../../lib/utils";
import { WRAP } from "../shared";
import type { ToolProps } from "../tools";
import { CategorySelect } from "./CategorySelect";
import { importPhoto, placeholderTitle, searchPexels, type PexelsPhoto, type RateLimit } from "./pexelsApi";
import { loadCategories, type Category } from "./puzzleApi";

export const EMPTY_QUERY = "Введите запрос.";
export const NOT_CONFIGURED_TITLE = "Ключ Pexels не настроен";
export const NOT_CONFIGURED_TEXT = "Импорт с Pexels недоступен: у Admin не задан PEXELS_API_KEY. Это не сбой — задайте ключ в окружении Admin и перезапустите его.";
export const TOO_LARGE_REASON = "фото слишком большое для сервиса Puzzle (предел размера)";

type CatsView = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; items: Category[] };

type Results =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "not_configured" }
  | { kind: "error"; text: string; q: string; page: number }
  | { kind: "ok"; photos: PexelsPhoto[]; page: number; hasMore: boolean };

interface Failure {
  label: string;
  reason: string;
}

type Report = { kind: "progress"; text: string } | { kind: "summary"; done: number; failed: number; failures: Failure[] };

/** Лимит Pexels виден только в ответе на поиск: плашка живёт от последнего удачного поиска. Порог старой панели — меньше 5 %. */
function RateLimitRow({ rl }: { rl: RateLimit }) {
  const low = rl.remaining < rl.limit * 0.05;
  return (
    <Facts>
      <Row
        label={`Лимит Pexels${low ? " — почти исчерпан" : ""}`}
        value={`${rl.remaining} / ${rl.limit}${rl.resetAt ? `, сброс ${formatDateTime(rl.resetAt)}` : ""}`}
        tone={low ? "warn" : undefined}
      />
    </Facts>
  );
}

function PhotoCard({ photo, checked, disabled, onToggle }: { photo: PexelsPhoto; checked: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <label className={cn("relative block min-w-0 cursor-pointer", disabled && "cursor-default")}>
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={onToggle} aria-label={`Выбрать фото${photo.photographer ? `, автор ${photo.photographer}` : ""}`} />
      <span className="block overflow-hidden rounded-xl border-2 border-card-border bg-card transition-colors peer-checked:border-flame-tip peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-flame-tip peer-disabled:opacity-60">
        <img src={photo.thumbUrl} alt={photo.alt} loading="lazy" className="block h-28 w-full object-cover" />
        <span className="block truncate px-2 py-1 text-[11px] text-ink-dim" title={photo.photographer}>{photo.photographer || "—"}</span>
      </span>
      {checked && (
        <span aria-hidden="true" className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-flame-tip text-night-1">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg>
        </span>
      )}
    </label>
  );
}

/**
 * Импорт фото с Pexels в библиотеку Puzzle: поиск, выбор кликом по карточке, категория, остаток лимита, постраничная
 * выдача (по 24, зашито в роуте). Опроса нет. Выбор при листании и новом поиске сбрасывается; после импорта снимаются отметки у импортированных — как в старой панели:
 * это накидывание болванок в библиотеку, а не форма с данными.
 */
export default function PexelsImport({ service, onStatsChanged }: ToolProps) {
  const sid = service.id;
  const fail = useActionFail();
  const [cats, setCats] = useState<CatsView>({ kind: "loading" });
  const [categoryId, setCategoryId] = useState("");
  const [query, setQuery] = useState("");
  /**
   * Запрос, по которому получена выдача: листание идёт по нему, а не по тому, что успели дописать в поле. Это осознанное
   * отличие от старой панели, а не потеря паритета: та читала текст из поля при каждом клике «Вперёд» и отдавала вторую
   * страницу ДРУГОГО запроса, если текст успели дописать после поиска.
   */
  const [searched, setSearched] = useState("");
  const [queryError, setQueryError] = useState("");
  const [results, setResults] = useState<Results>({ kind: "idle" });
  const [rateLimit, setRateLimit] = useState<RateLimit | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const searchSeq = useRef(0);
  const catsSeq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const loadCats = useCallback(async () => {
    const my = ++catsSeq.current;
    setCats({ kind: "loading" });
    try {
      const items = await loadCategories(sid);
      if (my === catsSeq.current) setCats({ kind: "ok", items });
    } catch (e) {
      if (my !== catsSeq.current) return;
      const text = fail(e);
      if (text !== null) setCats({ kind: "error", text });
    }
  }, [sid, fail]);

  useEffect(() => {
    void loadCats();
    // Один раз на открытие: страница сервиса монтирует инструмент по адресу.
  }, []);

  const categories = cats.kind === "ok" ? cats.items : [];
  const approved = categories.filter(c => c.status === "approved");
  // Выбранная категория исчезла из одобренных (удалили в другом месте) — ведём себя как «без категории».
  const effectiveCategory = approved.some(c => c.id === categoryId) ? categoryId : "";

  const search = async (q: string, page: number) => {
    if (!q) {
      setQueryError(EMPTY_QUERY);
      return;
    }
    setQueryError("");
    const my = ++searchSeq.current;
    setResults({ kind: "loading" });
    setSelected(new Set());
    setReport(null);
    try {
      const r = await searchPexels(q, page);
      if (my !== searchSeq.current) return;
      if (r === "not_configured") {
        setResults({ kind: "not_configured" });
        return;
      }
      setSearched(q);
      setRateLimit(r.rateLimit);
      setResults({ kind: "ok", photos: r.photos, page: r.page, hasMore: r.hasMore });
    } catch (e) {
      if (my !== searchSeq.current) return;
      const text = fail(e);
      setResults(text === null ? { kind: "idle" } : { kind: "error", text, q, page });
    }
  };

  const runImport = async () => {
    if (results.kind !== "ok" || importing) return;
    // Снимок: выдача на экране во время импорта не меняется (всё заблокировано), но цикл не должен зависеть от состояния.
    const chosen = results.photos.filter(p => selected.has(p.id));
    if (!chosen.length) return;
    const catId = effectiveCategory;
    setImporting(true);
    let done = 0;
    const imported = new Set<string>();
    const failures: Failure[] = [];
    const counter = { n: 0 };
    let stopped = false;
    // Строго по одной, без Promise.all: каждая фотография качается на сервере Admin и уходит в Puzzle, параллельный залп
    // бьёт и по лимиту Pexels, и по сервису. Не прошедшая фотография остальных не останавливает.
    for (const photo of chosen) {
      // Срез до 80 обязателен, а не косметика: alt у Pexels часто длиннее, а Puzzle длинное название не обрезает, а целиком
      // ОТБРАСЫВАЕТ и подставляет свою «Библиотека». Он продублирован в importPhoto намеренно: тот отвечает за то, что
      // уходит в тело, этот — за название, которое мы показываем в отчёте об ошибках (то же, что ушло). Снимать оба нельзя.
      const title = placeholderTitle(photo, categories, catId, counter).slice(0, 80);
      if (alive.current) setReport({ kind: "progress", text: `Импортирую ${done + failures.length + 1} из ${chosen.length}…` });
      try {
        const out = await importPhoto(sid, photo, title, catId);
        if (out === "ok") { done++; imported.add(photo.id); }
        else if (out === "too_large") failures.push({ label: title, reason: TOO_LARGE_REASON });
        else {
          // Ключ пропал на лету: остальные фото получат тот же отказ, гонять их незачем.
          if (alive.current) setResults({ kind: "not_configured" });
          stopped = true;
          break;
        }
      } catch (e) {
        const text = fail(e);
        // Нет входа / нет доступа: экран уже уходит, остальные запросы получили бы тот же отказ.
        if (text === null) { stopped = true; break; }
        failures.push({ label: title, reason: text });
      }
    }
    if (done > 0) onStatsChanged?.();
    if (alive.current) {
      setImporting(false);
      // Галочки снимаем только у реально импортированных (решение владельца: дубли не нужны, паритет со старой панелью,
      // где отметки оставались, здесь снят намеренно). Не прошедшие остаются отмеченными: повторный клик дошлёт ровно их,
      // а в отметках видно, что именно не получилось. Не импортировалось ничего — не снимается ничего.
      if (imported.size > 0) setSelected(prev => new Set([...prev].filter(id => !imported.has(id))));
      if (stopped && done === 0 && failures.length === 0) setReport(null);
      else setReport({ kind: "summary", done, failed: failures.length, failures });
    }
  };

  const toggle = (id: string) =>
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const busy = results.kind === "loading" || importing;

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-card-border bg-card p-4" aria-label="Импорт с Pexels">
      <ToolHead title="Импорт с Pexels">Найдите фото, отметьте нужные и импортируйте в библиотеку. Автор каждой фотографии подписан под ней.</ToolHead>

      <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void search(query.trim(), 1); }}>
        <Field label="Запрос" placeholder="Например: mountains" className="w-64 max-w-full" value={query} onChange={e => { setQuery(e.target.value); setQueryError(""); }} disabled={importing} />
        <Button type="submit" variant="primary" disabled={busy}>Искать</Button>
      </form>
      {queryError && <InlineError>{queryError}</InlineError>}

      {rateLimit && <RateLimitRow rl={rateLimit} />}

      <div className="flex min-w-0 flex-col gap-1">
        {/* htmlFor только когда селект на экране: иначе подпись ссылалась бы в пустоту */}
        {cats.kind === "ok" && approved.length > 0
          ? <label htmlFor="pexels-category" className="text-xs text-ink-dim">Категория для импортируемых</label>
          : <span className="text-xs text-ink-dim">Категория для импортируемых</span>}
        {cats.kind === "loading" && <span className="text-[13px] text-ink-dim">Загружаю категории…</span>}
        {cats.kind === "error" && (
          <div className="flex flex-wrap items-center gap-3">
            <span role="alert" className="text-[13px] text-danger-text [overflow-wrap:anywhere]">Не получилось загрузить категории: {cats.text}</span>
            <Button size="sm" onClick={() => void loadCats()}>Повторить</Button>
          </div>
        )}
        {cats.kind === "ok" && approved.length === 0 && <span className="text-[13px] text-ink-dim">Нет ни одной категории — создайте на вкладке «Библиотека»</span>}
        {cats.kind === "ok" && approved.length > 0 && (
          <CategorySelect id="pexels-category" categories={categories} value={effectiveCategory} onChange={setCategoryId} ariaLabel="Категория для импортируемых" disabled={importing} className="max-w-sm" />
        )}
      </div>

      {results.kind === "idle" && <EmptyState kind="empty" title="Пока ничего не искали" text="Введите запрос и нажмите «Искать»" />}
      {results.kind === "loading" && <EmptyState kind="loading" title="Ищу…" />}
      {results.kind === "not_configured" && <EmptyState kind="unsupported" title={NOT_CONFIGURED_TITLE} text={NOT_CONFIGURED_TEXT} />}
      {results.kind === "error" && <EmptyState kind="error" title="Поиск не удался" text={results.text} action={{ label: "Повторить", onClick: () => void search(results.q, results.page) }} />}
      {results.kind === "ok" && results.photos.length === 0 && <EmptyState kind="empty" title="Ничего не нашлось" />}

      {results.kind === "ok" && results.photos.length > 0 && (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(8.5rem,100%),1fr))] gap-3">
            {results.photos.map(p => (
              <PhotoCard key={p.id} photo={p} checked={selected.has(p.id)} disabled={importing} onToggle={() => toggle(p.id)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={busy || results.page <= 1} onClick={() => void search(searched, results.page - 1)}>← Назад</Button>
            <span className="text-[13px] text-ink-dim">Страница {results.page}</span>
            <Button variant="outline" disabled={busy || !results.hasMore} onClick={() => void search(searched, results.page + 1)}>Вперёд →</Button>
          </div>
          <div>
            <Button variant="primary" className={WRAP} disabled={importing || selected.size === 0} onClick={() => void runImport()}>
              Импортировать выбранные ({selected.size})
            </Button>
          </div>
        </>
      )}

      {report?.kind === "progress" && <p role="status" className="m-0 text-[13px] text-ink-dim">{report.text}</p>}
      {report?.kind === "summary" && (
        <div className="flex flex-col gap-2" role="status">
          <Facts>
            <Row label="Импортировано" value={report.done} />
            {report.failed > 0 && <Row label="Ошибок" value={report.failed} tone="warn" />}
          </Facts>
          {report.failures.length > 0 && (
            <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-ink-dim">
              {report.failures.map((f, i) => (
                <li key={i} className="[overflow-wrap:anywhere]"><span className="text-ink">«{f.label}»</span> — {f.reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
