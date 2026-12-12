import { useRef, useState } from "react";
import { confirm } from "../../../components/ConfirmDialog";
import { Facts, Row } from "../../../components/Facts";
import { InlineError } from "../../../components/InlineError";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { useActionFail } from "../../../components/useActionFail";
import { formatDateTime } from "../../../lib/format";
import { toast } from "../../../lib/toast";
import { ServiceImage } from "../../moderation/Photo";
import { imageSrc } from "../../moderation/items";
import { IMAGE_ICON, TEXT_ICON } from "./BulkBar";
import { CategorySelect } from "./CategorySelect";
import { IN_USE_TEXT, MODE_LABEL, confirmDeleteOne, deletePuzzle, savePuzzle, suggestTitle, type Category, type Puzzle, type SuggestMode, type Suggestion } from "./puzzleApi";

const EMPTY_TITLE = "Название не может быть пустым.";

interface Props {
  serviceId: string;
  baseUrl: string;
  puzzle: Puzzle;
  categories: Category[];
  onClose: () => void;
  /** Сохранено: экран обновляет строку у себя. */
  onSaved: (id: string, title: string, categoryId: string) => void;
  onDeleted: (id: string) => void;
}

/**
 * Картинка целиком с правкой на месте: название и категория, две подсказки GigaChat, удаление. Строка таблицы при
 * этом остаётся рабочей и без модалки — это два независимых способа поправить одно и то же (оба зовут savePuzzle).
 */
export default function PuzzleEditDialog({ serviceId, baseUrl, puzzle: p, categories, onClose, onSaved, onDeleted }: Props) {
  const fail = useActionFail();
  const [title, setTitle] = useState(p.title);
  const [categoryId, setCategoryId] = useState(p.categoryId ?? "");
  const [error, setError] = useState("");
  /** Штатный отказ сервиса («уже играли»): не сбой, поэтому не красная ошибка, а спокойное замечание. */
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<SuggestMode | null>(null);
  const [preview, setPreview] = useState<{ mode: SuggestMode; s: Suggestion } | null>(null);
  // Применённое предложение: titleEn уйдёт при сохранении, только пока название всё ещё его (иначе человек поправил
  // текст руками уже после применения, и прежний английский перевод ему не соответствует).
  const [applied, setApplied] = useState<Suggestion | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const ask = async (mode: SuggestMode) => {
    setAsking(mode);
    setPreview(null);
    try {
      const s = await suggestTitle(serviceId, p.id, mode);
      if (s) setPreview({ mode, s });
      else toast("info", "GigaChat не предложил название.");
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setAsking(null);
  };

  const save = async () => {
    const t = title.trim();
    if (!t) {
      setError(EMPTY_TITLE);
      titleRef.current?.focus();
      return;
    }
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await savePuzzle(serviceId, p.id, t, categoryId, applied && applied.title === t ? applied.titleEn : undefined);
      onSaved(p.id, t, categoryId);
      return;
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setBusy(false);
  };

  const remove = async () => {
    const ok = await confirm({ title: "Удалить картинку?", body: confirmDeleteOne(p.title), danger: true, confirmLabel: "Удалить" });
    if (!ok) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if ((await deletePuzzle(serviceId, p.id)) === "in_use") {
        setNotice(IN_USE_TEXT);
      } else {
        toast("success", `«${p.title}» удалён из библиотеки.`);
        onDeleted(p.id);
        return;
      }
    } catch (e) {
      const text = fail(e);
      if (text !== null) toast("error", `Не получилось: ${text}`);
    }
    setBusy(false);
  };

  const locked = busy || asking !== null;

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{p.title}</DialogTitle>
          <DialogDescription>Название, категория и подсказки GigaChat.</DialogDescription>
        </DialogHeader>
        <ServiceImage
          src={imageSrc(baseUrl, p.imageUrl)}
          alt={p.title}
          className="max-h-72 w-full rounded-lg bg-[color-mix(in_srgb,var(--flame-tip)_6%,transparent)] object-contain"
          placeholderClass="h-32 w-full"
        />
        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void save(); }}>
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <label htmlFor="puzzle-edit-title" className="text-xs text-ink-dim">Название</label>
              <span className="flex flex-wrap gap-1.5">
                <Button size="sm" disabled={locked} title="Предложить название по старому тексту через GigaChat" onClick={() => void ask("text")}>
                  {asking === "text" ? "…" : <>{TEXT_ICON} По тексту</>}
                </Button>
                <Button size="sm" disabled={locked} title="Предложить название по самой фотографии через GigaChat (старое название не учитывается)" onClick={() => void ask("image")}>
                  {asking === "image" ? "…" : <>{IMAGE_ICON} По фото</>}
                </Button>
              </span>
            </div>
            <Input id="puzzle-edit-title" ref={titleRef} value={title} onChange={e => setTitle(e.target.value)} aria-invalid={error === EMPTY_TITLE || undefined} />
          </div>
          {preview && (
            <div role="group" aria-label="Предложение GigaChat" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-card-border px-3 py-2">
              <span className="text-xs text-ink-dim">Предложено GigaChat ({MODE_LABEL[preview.mode]}):</span>
              <b className="min-w-0 text-[13px] [overflow-wrap:anywhere]">{preview.s.title}</b>
              {preview.s.titleEn && <span className="min-w-0 text-[13px] text-ink-dim [overflow-wrap:anywhere]">EN: {preview.s.titleEn}</span>}
              <span className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => { setTitle(preview.s.title); setApplied(preview.s); setPreview(null); }}>Применить</Button>
                <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Отмена</Button>
              </span>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor="puzzle-edit-category" className="text-xs text-ink-dim">Категория</label>
            <CategorySelect id="puzzle-edit-category" categories={categories} value={categoryId} onChange={setCategoryId} ariaLabel="Категория" disabled={busy} />
          </div>
          <Facts>
            <Row label="Добавлено" value={p.createdAt ? formatDateTime(p.createdAt) : "—"} />
          </Facts>
          {error && <InlineError>{error}</InlineError>}
          {notice && <p role="status" className="m-0 rounded-xl border border-warn-solid px-4 py-3 text-[13px] text-warn-text">{notice}</p>}
          <DialogFooter className="justify-between">
            <Button variant="danger" disabled={locked} onClick={() => void remove()}>Удалить</Button>
            <span className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={onClose}>Закрыть</Button>
              <Button type="submit" variant="primary" disabled={locked}>{busy ? "Сохраняю…" : "Сохранить"}</Button>
            </span>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
