import { useState } from "react";
import { confirm } from "../../../components/ConfirmDialog";
import { EmptyState } from "../../../components/EmptyState";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { useActionFail } from "../../../components/useActionFail";
import { api } from "../../../lib/api";
import { toast } from "../../../lib/toast";
import { svcPath } from "../movies/shared";
import { STATUS_SUFFIX } from "./CategorySelect";
import type { Category } from "./puzzleApi";

const JSON_HEADERS = { "Content-Type": "application/json" };

export type CategoriesView = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; items: Category[] };

interface Props {
  serviceId: string;
  view: CategoriesView;
  /** После создания, правки и удаления: перечитать категории и список (у пазлов могла уйти или смениться категория). */
  onChanged: () => Promise<void>;
  onRetry: () => void;
}

/** Создание, правка (PATCH только изменённых полей) и удаление категорий библиотеки. */
export default function CategoryManager({ serviceId, view, onChanged, onRetry }: Props) {
  const fail = useActionFail();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [formError, setFormError] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const create = async () => {
    const n = name.trim();
    if (!n) {
      setFormError("Укажите название категории.");
      return;
    }
    setFormError("");
    setCreating(true);
    try {
      // slug и nameEn необязательны: не заполнили — сервис сам выведет алиас из названия, английского названия не будет.
      const body: Record<string, string> = { name: n };
      if (slug.trim()) body.slug = slug.trim();
      if (nameEn.trim()) body.nameEn = nameEn.trim();
      await api<unknown>(svcPath(serviceId, "categories"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      setName("");
      setSlug("");
      setNameEn("");
      await onChanged();
    } catch (e) {
      const text = fail(e);
      if (text !== null) setFormError(`Не получилось: ${text}`);
    }
    setCreating(false);
  };

  const remove = async (c: Category) => {
    const ok = await confirm({
      title: "Удалить категорию?",
      body: `Удалить категорию «${c.name}»? Картинки этой категории останутся, просто потеряют эту метку.`,
      danger: true,
      confirmLabel: "Удалить",
    });
    if (!ok) return;
    setDeleting(c.id);
    try {
      await api<unknown>(svcPath(serviceId, `categories/${encodeURIComponent(c.id)}`), { method: "DELETE" });
      await onChanged();
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setDeleting(null);
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-card-border bg-card p-4" aria-label="Категории">
      <ToolHead title="Категории">Категория у пазла одна. Люди на странице видят название; алиас идёт в адрес раздела.</ToolHead>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void create(); }}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))] gap-3">
          <Field label="Название категории (люди видят это)" value={name} onChange={e => setName(e.target.value)} />
          <Field label="Алиас — необязательно (в пути, напр. cats)" value={slug} onChange={e => setSlug(e.target.value)} />
          <Field label="English name — необязательно" value={nameEn} onChange={e => setNameEn(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={creating}>{creating ? "Создаю…" : "Создать"}</Button>
        </div>
        {formError && <InlineError>{formError}</InlineError>}
      </form>

      {view.kind === "loading" && <EmptyState kind="loading" />}
      {view.kind === "error" && <EmptyState kind="error" title="Не получилось загрузить категории" text={view.text} action={{ label: "Повторить", onClick: onRetry }} />}
      {view.kind === "ok" && view.items.length === 0 && <p className="m-0 text-[13px] text-ink-dim">Пока нет ни одной категории</p>}
      {view.kind === "ok" && view.items.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Список категорий">
          {view.items.map(c => (
            <li key={c.id} className="flex min-w-0 max-w-full items-center gap-x-2 rounded-xl border border-card-border py-0.5 pl-3 pr-1 text-[13px]">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
                <span className="text-ink">{c.name}{STATUS_SUFFIX[c.status] ?? ""}</span>
                <code className="text-[11.5px] text-ink-dim">/{c.slug}</code>
                {c.nameEn && <span className="text-[11.5px] text-ink-dim">EN: {c.nameEn}</span>}
              </span>
              <Button size="icon" variant="ghost" aria-label={`Изменить категорию «${c.name}»`} title="Изменить название, алиас, English name" onClick={() => setEditing(c)}>✎</Button>
              <Button size="icon" variant="ghost" aria-label={`Удалить категорию «${c.name}»`} title="Удалить категорию" disabled={deleting === c.id} onClick={() => void remove(c)}>×</Button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <EditCategoryDialog
          key={editing.id}
          serviceId={serviceId}
          category={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await onChanged(); }}
        />
      )}
    </section>
  );
}

function EditCategoryDialog({ serviceId, category, onClose, onSaved }: { serviceId: string; category: Category; onClose: () => void; onSaved: () => Promise<void> }) {
  const fail = useActionFail();
  const [name, setName] = useState(category.name);
  const [slug, setSlug] = useState(category.slug);
  const [nameEn, setNameEn] = useState(category.nameEn);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    // Только изменившееся: пустое название и пустой алиас — «оставить как было» (сервис пустые не принимает);
    // пустой English name — «убрать» (сервис это понимает как сброс).
    const body: Record<string, string> = {};
    if (name.trim() && name.trim() !== category.name) body.name = name.trim();
    if (slug.trim() && slug.trim() !== category.slug) body.slug = slug.trim();
    if (nameEn.trim() !== category.nameEn) body.nameEn = nameEn.trim();
    if (!name.trim()) return setError("Название не может быть пустым.");
    if (!Object.keys(body).length) return onClose(); // ничего не поменяли
    setError("");
    setBusy(true);
    try {
      await api<unknown>(svcPath(serviceId, `categories/${encodeURIComponent(category.id)}`), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
      await onSaved();
      return;
    } catch (e) {
      const text = fail(e);
      if (text !== null) setError(`Не получилось: ${text}`);
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Изменить категорию</DialogTitle>
          <DialogDescription>Сохраняется только то, что вы изменили.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void save(); }}>
          <Field label="Название категории (видят люди на странице)" value={name} onChange={e => setName(e.target.value)} autoFocus />
          <Field label="Алиас (технический, идёт в путь /category/…)" hint="Пусто — оставить прежний." value={slug} onChange={e => setSlug(e.target.value)} />
          <Field label="English name — необязательно" hint="Пусто — убрать." value={nameEn} onChange={e => setNameEn(e.target.value)} />
          {error && <InlineError>{error}</InlineError>}
          <DialogFooter>
            <Button disabled={busy} onClick={onClose}>Отмена</Button>
            <Button type="submit" variant="primary" disabled={busy}>{busy ? "Сохраняю…" : "Сохранить"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
