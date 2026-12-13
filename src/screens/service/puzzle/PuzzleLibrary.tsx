import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirm } from "../../../components/ConfirmDialog";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Facts, Row } from "../../../components/Facts";
import { ToolHead } from "../../../components/ToolHead";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { useActionFail } from "../../../components/useActionFail";
import { toast } from "../../../lib/toast";
import { cn } from "../../../lib/utils";
import type { ToolProps } from "../tools";
import { WRAP } from "../shared";
import BulkBar from "./BulkBar";
import CategoryManager, { type CategoriesView } from "./CategoryManager";
import { selectCls } from "./CategorySelect";
import GigaReview, { type SuggestResult } from "./GigaReview";
import PuzzleEditDialog from "./PuzzleEditDialog";
import PuzzleUpload from "./PuzzleUpload";
import { PUZZLE_COLUMNS, PuzzleRowsContext, RowsStore, SuggestionPreview, useStoreSlice, type PuzzleRowActions, type PuzzleRowsApi, type RowsState } from "./PuzzleTable";
import {
  EMPTY_TITLE,
  IN_USE_TEXT,
  confirmDeleteMany,
  confirmDeleteOne,
  deletePuzzle,
  loadCategories,
  loadPuzzles,
  rowState,
  savePuzzle,
  setPuzzleCategory,
  suggestTitle,
  type Category,
  type Puzzle,
  type SuggestMode,
  type Suggestion,
} from "./puzzleApi";

type ListView = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; puzzles: Puzzle[] };

interface Failure {
  title: string;
  reason: string;
}

/** Итог массового действия: строки-счётчики и, поштучно, что не вышло и почему (отказ «уже играли» и сбои — раздельно). */
type Report =
  | { kind: "progress"; text: string }
  | { kind: "summary"; rows: { label: string; value: number; tone?: "warn" }[]; failures: Failure[] };

function ReportView({ report }: { report: Report | null }) {
  if (!report) return null;
  if (report.kind === "progress") return <p role="status" className="m-0 text-[13px] text-ink-dim">{report.text}</p>;
  return (
    <div className="flex flex-col gap-2" role="status">
      <Facts>
        {report.rows.map(r => <Row key={r.label} label={r.label} value={r.value} tone={r.tone} />)}
      </Facts>
      {report.failures.length > 0 && (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-ink-dim">
          {report.failures.map((f, i) => (
            <li key={i} className="[overflow-wrap:anywhere]"><span className="text-ink">«{f.title}»</span> — {f.reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NO_CATEGORIES: Category[] = [];
const DIRTY_TINT = "color-mix(in srgb, var(--warn-solid) 10%, transparent)";

/**
 * Библиотека Puzzle: категории, загрузка картинки, список с построчной правкой, массовые действия (категория,
 * подсказки GigaChat, удаление). Опроса нет — данные читаются при открытии и после своих действий.
 */
export default function PuzzleLibrary({ service, onStatsChanged }: ToolProps) {
  const sid = service.id;
  const fail = useActionFail();
  const [cats, setCats] = useState<CategoriesView>({ kind: "loading" });
  const [list, setList] = useState<ListView>({ kind: "loading" });
  // Правки, отметки и «занято» по строкам живут в RowsStore: ячейка перерисовывается только по своему срезу.
  const [store] = useState(() => new RowsStore());
  const [drafts, setDrafts] = useStoreSlice(store, "drafts");
  const [selected, setSelected] = useStoreSlice(store, "selected");
  const [rowBusy, setRowBusy] = useStoreSlice(store, "busy");
  // Значение `suggesting` экран не читает (его читают ячейки через useRowSlice), поэтому сеттер берётся прямо из
  // store: useStoreSlice подписывает компонент на срез при любом использовании, и вся библиотека перерисовывалась бы
  // на каждое mark(setSuggesting, …).
  type Set_ = RowsState["suggesting"] | ((prev: RowsState["suggesting"]) => RowsState["suggesting"]);
  const setSuggesting = useCallback((v: Set_) => store.set("suggesting", v), [store]);
  const [previews, setPreviews] = useState<Record<string, Suggestion>>({});
  const [search, setSearch] = useState("");
  const [filterCat, setFilterCat] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saveReport, setSaveReport] = useState<Report | null>(null);
  const [bulkReport, setBulkReport] = useState<Report | null>(null);
  const [review, setReview] = useState<SuggestResult[] | null>(null);
  /** Идёт массовое действие: чекбоксы, кнопки строк и панель выключены, чтобы набор не менялся из-под него. */
  const [locked, setLocked] = useStoreSlice(store, "locked");

  const listSeq = useRef(0);
  const catsSeq = useRef(0);
  const haveList = useRef(false);
  const haveCats = useRef(false);

  const loadList = useCallback(async () => {
    const my = ++listSeq.current;
    try {
      const puzzles = await loadPuzzles(sid);
      if (my !== listSeq.current) return;
      haveList.current = true;
      setList({ kind: "ok", puzzles });
      // Правки живут, пока жива строка: после перезагрузки остаются у тех, кто ещё есть в списке.
      const ids = new Set(puzzles.map(p => p.id));
      setDrafts(d => Object.fromEntries(Object.entries(d).filter(([id]) => ids.has(id))));
      setPreviews(v => Object.fromEntries(Object.entries(v).filter(([id]) => ids.has(id))));
    } catch (e) {
      if (my !== listSeq.current) return;
      const text = fail(e);
      if (text === null) return;
      if (haveList.current) toast("error", `Не получилось обновить список: ${text}`);
      else setList({ kind: "error", text });
    }
  }, [sid, fail]);

  const loadCats = useCallback(async () => {
    const my = ++catsSeq.current;
    try {
      const items = await loadCategories(sid);
      if (my !== catsSeq.current) return;
      haveCats.current = true;
      setCats({ kind: "ok", items });
    } catch (e) {
      if (my !== catsSeq.current) return;
      const text = fail(e);
      if (text === null) return;
      if (haveCats.current) toast("error", `Не получилось обновить категории: ${text}`);
      else setCats({ kind: "error", text });
    }
  }, [sid, fail]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadCats(), loadList()]);
  }, [loadCats, loadList]);

  useEffect(() => {
    void reloadAll();
    // Один раз на открытие: смена fail/sid без перемонтирования не бывает (страница сервиса монтирует инструмент по адресу).
  }, []);

  const categories = cats.kind === "ok" ? cats.items : NO_CATEGORIES;
  const approved = useMemo(() => (cats.kind === "ok" ? cats.items : []).filter(c => c.status === "approved"), [cats]);
  const puzzles = useMemo(() => (list.kind === "ok" ? list.puzzles : []), [list]);

  // Фильтр по названию и категории — на клиенте: библиотека — сотни строк, серверная фильтрация не окупается.
  // Поиск видит и то, что человек набрал в строке (черновик), и сохранённое название: найти по набранному, но не
  // потерять строку из списка в момент правки. Категория, наоборот, — только сохранённая: фильтр по черновику
  // выбрасывал бы строку из видимого списка прямо при смене её категории. Черновики в зависимостях только при
  // непустом поиске, чтобы без него список не пересчитывался на каждую набранную букву.
  const searching = search.trim() !== "";
  const searchDrafts = searching ? drafts : null;
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return puzzles.filter(p => {
      const byTitle = !q || p.title.toLowerCase().includes(q) || (searchDrafts?.[p.id]?.title ?? "").toLowerCase().includes(q);
      return byTitle && (!filterCat || p.categoryId === filterCat);
    });
  }, [puzzles, search, filterCat, searchDrafts]);

  // Отмеченное не должно быть невидимым: смена фильтра и перезагрузка списка убирают из отмеченных тех, кого не видно.
  useEffect(() => {
    const ids = new Set(visible.map(p => p.id));
    setSelected(prev => {
      const next = new Set([...prev].filter(id => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visible]);

  // Выбранная в фильтре категория исчезла (удалили) — фильтр сбрасывается, а не «ничего не подходит» из-за неё.
  useEffect(() => {
    if (cats.kind === "ok" && filterCat && !approved.some(c => c.id === filterCat)) setFilterCat("");
  }, [cats, filterCat, approved]);

  const dirtyPuzzles = useMemo(() => puzzles.filter(p => rowState(p, drafts[p.id]).dirty), [puzzles, drafts]);

  // Несохранённые правки в строках, которых сейчас не видно (фильтр): счётчик и «Сохранить изменения» их включают, поэтому
  // скажем об этом словами — иначе на экране ноль подсвеченных строк при активной кнопке с числом.
  const hiddenDirty = useMemo(() => {
    const shown = new Set(visible.map(p => p.id));
    return dirtyPuzzles.filter(p => !shown.has(p.id)).length;
  }, [dirtyPuzzles, visible]);

  const patchPuzzle = (id: string, title: string, categoryId: string) =>
    setList(l => (l.kind === "ok" ? { ...l, puzzles: l.puzzles.map(p => (p.id === id ? { ...p, title, categoryId: categoryId || null } : p)) } : l));
  const dropDraft = (id: string) => setDrafts(d => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
  const mark = (set: typeof setRowBusy, id: string, on: boolean) =>
    set(prev => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  const failToast = (e: unknown, prefix = "Не получилось") => {
    const text = fail(e);
    if (text !== null) toast("error", `${prefix}: ${text}`);
  };
  const titleOf = (id: string) => puzzles.find(p => p.id === id)?.title ?? id;

  // ── Строка ────────────────────────────────────────────────────────────────

  const saveRow = async (p: Puzzle) => {
    const s = rowState(p, drafts[p.id]);
    if (!s.trimmed) {
      toast("error", EMPTY_TITLE);
      document.getElementById(`puzzle-title-${p.id}`)?.focus();
      return;
    }
    mark(setRowBusy, p.id, true);
    try {
      await savePuzzle(sid, p.id, s.trimmed, s.categoryId);
      patchPuzzle(p.id, s.trimmed, s.categoryId);
      dropDraft(p.id);
    } catch (e) {
      failToast(e);
    }
    mark(setRowBusy, p.id, false);
  };

  const suggestRow = async (p: Puzzle) => {
    setPreviews(v => Object.fromEntries(Object.entries(v).filter(([k]) => k !== p.id)));
    mark(setSuggesting, p.id, true);
    try {
      const s = await suggestTitle(sid, p.id, "text");
      if (s) setPreviews(v => ({ ...v, [p.id]: s }));
      else toast("info", "GigaChat не предложил название.");
    } catch (e) {
      failToast(e);
    }
    mark(setSuggesting, p.id, false);
  };

  const applyPreview = async (p: Puzzle) => {
    const s = previews[p.id];
    if (!s) return;
    mark(setRowBusy, p.id, true);
    try {
      const categoryId = rowState(p, drafts[p.id]).categoryId;
      await savePuzzle(sid, p.id, s.title, categoryId, s.titleEn);
      patchPuzzle(p.id, s.title, categoryId);
      dropDraft(p.id);
      setPreviews(v => Object.fromEntries(Object.entries(v).filter(([k]) => k !== p.id)));
    } catch (e) {
      failToast(e);
    }
    mark(setRowBusy, p.id, false);
  };

  const removeRow = async (p: Puzzle) => {
    const title = rowState(p, drafts[p.id]).title;
    const ok = await confirm({ title: "Удалить картинку?", body: confirmDeleteOne(title), danger: true, confirmLabel: "Удалить" });
    if (!ok) return;
    mark(setRowBusy, p.id, true);
    try {
      // 409 — штатный отказ («уже играли»), а не сбой: говорим это спокойно, не красным.
      if ((await deletePuzzle(sid, p.id)) === "in_use") toast("info", `«${title}»: ${IN_USE_TEXT}`);
      else {
        toast("success", `«${title}» удалён из библиотеки.`);
        await loadList();
        onStatsChanged?.();
      }
    } catch (e) {
      failToast(e);
    }
    mark(setRowBusy, p.id, false);
  };

  // ── Массовые ──────────────────────────────────────────────────────────────

  /** Сохранить все несохранённые строки — по одной, последовательно: виден прогресс, сервис не бьём пачкой. */
  const saveAll = async () => {
    const todo = dirtyPuzzles.map(p => ({ p, s: rowState(p, drafts[p.id]) }));
    if (!todo.length) return;
    setLocked(true);
    setSaveReport(null);
    let done = 0;
    const failures: Failure[] = [];
    for (const [i, { p, s }] of todo.entries()) {
      setSaveReport({ kind: "progress", text: `Сохраняю ${i + 1} из ${todo.length}…` });
      try {
        await savePuzzle(sid, p.id, s.trimmed, s.categoryId);
        patchPuzzle(p.id, s.trimmed, s.categoryId);
        dropDraft(p.id);
        done++;
      } catch (e) {
        const text = fail(e);
        if (text === null) return setSaveReport(null), setLocked(false);
        failures.push({ title: p.title, reason: text });
      }
    }
    setSaveReport({ kind: "summary", rows: [{ label: "Сохранено", value: done }, ...(failures.length ? [{ label: "Ошибок", value: failures.length, tone: "warn" as const }] : [])], failures });
    setLocked(false);
  };

  const bulkCategory = async (categoryId: string) => {
    const ids = [...selected];
    if (!ids.length) return;
    setLocked(true);
    setReview(null);
    let done = 0;
    const failures: Failure[] = [];
    for (const [i, pid] of ids.entries()) {
      setBulkReport({ kind: "progress", text: `Применяю категорию ${i + 1} из ${ids.length}…` });
      try {
        await setPuzzleCategory(sid, pid, categoryId);
        setDrafts(d => (d[pid]?.categoryId === undefined ? d : { ...d, [pid]: { ...d[pid], categoryId: undefined } }));
        done++;
      } catch (e) {
        const text = fail(e);
        if (text === null) return setBulkReport(null), setLocked(false);
        failures.push({ title: titleOf(pid), reason: text });
      }
    }
    setBulkReport({ kind: "summary", rows: [{ label: "Категория применена", value: done }, ...(failures.length ? [{ label: "Ошибок", value: failures.length, tone: "warn" as const }] : [])], failures });
    await loadList();
    setLocked(false);
  };

  const bulkDelete = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    const ok = await confirm({ title: "Удалить отмеченные?", body: confirmDeleteMany(ids.length), danger: true, confirmLabel: "Удалить" });
    if (!ok) return;
    setLocked(true);
    setReview(null);
    let done = 0;
    const inUse: Failure[] = [];
    const errors: Failure[] = [];
    for (const [i, pid] of ids.entries()) {
      setBulkReport({ kind: "progress", text: `Удаляю ${i + 1} из ${ids.length}…` });
      try {
        // Исход по статусу: 409 — «уже играли в комнате», это отдельная строка итога, а не «ошибка».
        if ((await deletePuzzle(sid, pid)) === "ok") done++;
        else inUse.push({ title: titleOf(pid), reason: "уже играли в комнате, удалить нельзя" });
      } catch (e) {
        const text = fail(e);
        if (text === null) return setBulkReport(null), setLocked(false);
        errors.push({ title: titleOf(pid), reason: text });
      }
    }
    setBulkReport({
      kind: "summary",
      rows: [
        { label: "Удалено", value: done },
        ...(inUse.length ? [{ label: "Отказано: уже играли в комнате", value: inUse.length, tone: "warn" as const }] : []),
        ...(errors.length ? [{ label: "Ошибок", value: errors.length, tone: "warn" as const }] : []),
      ],
      failures: [...inUse, ...errors],
    });
    await loadList();
    if (done > 0) onStatsChanged?.();
    setLocked(false);
  };

  /** Подсказки GigaChat для отмеченных — последовательно (каждый запрос реально идёт в GigaChat и небыстрый). Ничего не пишет. */
  const bulkSuggest = async (mode: SuggestMode) => {
    const ids = [...selected];
    if (!ids.length) return;
    setLocked(true);
    setReview(null);
    const results: SuggestResult[] = [];
    for (const [i, pid] of ids.entries()) {
      setBulkReport({ kind: "progress", text: `Спрашиваю GigaChat (${mode === "image" ? "по фото" : "по тексту"}) — ${i + 1} из ${ids.length}…` });
      const p = puzzles.find(x => x.id === pid);
      const base = { pid, oldTitle: p?.title ?? pid, categoryId: p?.categoryId ?? "" };
      try {
        const suggestion = await suggestTitle(sid, pid, mode);
        results.push({ ...base, suggestion, error: suggestion ? null : "GigaChat не предложил название" });
      } catch (e) {
        const text = fail(e);
        if (text === null) return setBulkReport(null), setLocked(false);
        results.push({ ...base, suggestion: null, error: text });
      }
    }
    setBulkReport(null);
    setReview(results);
    setLocked(false);
  };

  const applyReview = async (picked: SuggestResult[]) => {
    setLocked(true);
    let done = 0;
    const failures: Failure[] = [];
    for (const [i, r] of picked.entries()) {
      if (!r.suggestion) continue;
      setBulkReport({ kind: "progress", text: `Применяю ${i + 1} из ${picked.length}…` });
      try {
        await savePuzzle(sid, r.pid, r.suggestion.title, r.categoryId, r.suggestion.titleEn);
        done++;
      } catch (e) {
        const text = fail(e);
        if (text === null) return setBulkReport(null), setLocked(false);
        failures.push({ title: r.oldTitle, reason: text });
      }
    }
    setReview(null);
    setBulkReport({ kind: "summary", rows: [{ label: "Применено", value: done }, ...(failures.length ? [{ label: "Ошибок", value: failures.length, tone: "warn" as const }] : [])], failures });
    await loadList();
    setLocked(false);
  };

  // ── Разметка ──────────────────────────────────────────────────────────────

  // Действия строк читают свежие обработчики через ref, а сам объект один на всю жизнь экрана: контекст не
  // меняется от ввода в строке, и таблица не перерисовывается целиком.
  const handlers: PuzzleRowActions = {
    // Новая правка — прежний итог «Сохранено N» уже не про текущее состояние строк.
    setTitle: (id, v) => {
      setSaveReport(null);
      setDrafts(d => ({ ...d, [id]: { ...d[id], title: v } }));
    },
    setCategory: (id, v) => {
      setSaveReport(null);
      setDrafts(d => ({ ...d, [id]: { ...d[id], categoryId: v } }));
    },
    toggle: (id, on) => setSelected(prev => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    }),
    open: p => setEditingId(p.id),
    save: p => void saveRow(p),
    suggest: p => void suggestRow(p),
    remove: p => void removeRow(p),
  };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const actions = useMemo<PuzzleRowActions>(
    () => ({
      setTitle: (id, v) => handlersRef.current.setTitle(id, v),
      setCategory: (id, v) => handlersRef.current.setCategory(id, v),
      toggle: (id, on) => handlersRef.current.toggle(id, on),
      open: p => handlersRef.current.open(p),
      save: p => handlersRef.current.save(p),
      suggest: p => handlersRef.current.suggest(p),
      remove: p => handlersRef.current.remove(p),
    }),
    [],
  );
  const rowsApi = useMemo<PuzzleRowsApi>(() => ({ store, baseUrl: service.baseUrl, categories: cats.kind === "ok" ? cats.items : NO_CATEGORIES, actions }), [store, service.baseUrl, cats, actions]);

  const allSelected = visible.length > 0 && visible.every(p => selected.has(p.id));
  const someSelected = !allSelected && visible.some(p => selected.has(p.id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const editing = editingId ? puzzles.find(p => p.id === editingId) ?? null : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <CategoryManager serviceId={sid} view={cats} onChanged={reloadAll} onRetry={() => { setCats({ kind: "loading" }); void loadCats(); }} />
      <PuzzleUpload serviceId={sid} categories={categories} onUploaded={() => { void loadList(); onStatsChanged?.(); }} />

      <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-card-border bg-card p-4" aria-label="Список пазлов">
        <ToolHead title="Список пазлов">Название и категорию можно править прямо в строке; несохранённые строки подсвечены, их число — на кнопке сохранения.</ToolHead>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Input className="w-48 max-w-full" aria-label="Поиск по названию" placeholder="Поиск по названию" value={search} onChange={e => setSearch(e.target.value)} />
          <select
            aria-label="Фильтр по категории"
            className={cn(selectCls, "w-44 max-w-full")}
            value={filterCat}
            onChange={e => setFilterCat(e.target.value)}
          >
            <option value="">Все категории</option>
            {approved.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <label className="inline-flex items-center gap-2 text-[13px] text-ink-dim">
            <input
              ref={selectAllRef}
              type="checkbox"
              className="h-4 w-4 accent-[var(--flame-tip)]"
              checked={allSelected}
              disabled={visible.length === 0 || locked}
              onChange={e => setSelected(e.target.checked ? new Set(visible.map(p => p.id)) : new Set())}
            />
            Отметить все
          </label>
          <Button variant="primary" className={cn(WRAP, "ml-auto")} disabled={dirtyPuzzles.length === 0 || locked} onClick={() => void saveAll()}>
            Сохранить изменения ({dirtyPuzzles.length})
          </Button>
        </div>
        {hiddenDirty > 0 && (
          <p role="status" className="m-0 rounded-xl border border-warn-solid px-4 py-2 text-[13px] text-warn-text">
            Несохранённых строк всего {dirtyPuzzles.length}, из них скрыто фильтром — {hiddenDirty}. «Сохранить изменения» сохранит и скрытые.
          </p>
        )}
        <ReportView report={saveReport} />

        <BulkBar count={selected.size} categories={categories} busy={locked} onApplyCategory={id => void bulkCategory(id)} onSuggest={m => void bulkSuggest(m)} onDelete={() => void bulkDelete()} />
        <ReportView report={bulkReport} />
        {review && <GigaReview results={review} applying={locked} onApply={r => void applyReview(r)} onCancel={() => setReview(null)} />}

        {list.kind === "loading" && <EmptyState kind="loading" />}
        {list.kind === "error" && (
          <EmptyState kind="error" title="Не получилось загрузить список" text={list.text} action={{ label: "Повторить", onClick: () => { setList({ kind: "loading" }); void loadList(); } }} />
        )}
        {list.kind === "ok" && (
          <PuzzleRowsContext.Provider value={rowsApi}>
            <DataTable
              label="Пазлы библиотеки"
              columns={PUZZLE_COLUMNS}
              // Рядом боковая панель: от 900 px закреплённые действия не съедают таблицу, ниже — прокрутка внутри таблицы.
              stickyRightFrom={900}
              rows={visible}
              getRowId={p => p.id}
              rowTint={p => (rowState(p, drafts[p.id]).changed ? DIRTY_TINT : undefined)}
              rowDetail={p => {
                const s = previews[p.id];
                return s ? <SuggestionPreview s={s} busy={rowBusy.has(p.id) || locked} onApply={() => void applyPreview(p)} onDismiss={() => setPreviews(v => Object.fromEntries(Object.entries(v).filter(([k]) => k !== p.id)))} /> : null;
              }}
              empty={
                puzzles.length
                  ? <EmptyState kind="empty" title="Ничего не подходит под фильтр" action={{ label: "Сбросить фильтры", onClick: () => { setSearch(""); setFilterCat(""); } }} />
                  : <EmptyState kind="empty" title="Пока ничего не добавлено" text="Добавьте картинку формой выше или импортом с Pexels." />
              }
            />
          </PuzzleRowsContext.Provider>
        )}
      </section>

      {editing && (
        <PuzzleEditDialog
          key={editing.id}
          serviceId={sid}
          baseUrl={service.baseUrl}
          puzzle={editing}
          categories={categories}
          onClose={() => setEditingId(null)}
          onSaved={(id, title, categoryId) => { patchPuzzle(id, title, categoryId); dropDraft(id); setEditingId(null); }}
          onDeleted={() => { setEditingId(null); void loadList(); onStatsChanged?.(); }}
        />
      )}
    </div>
  );
}
