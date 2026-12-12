import { useRef, useState } from "react";
import { Facts, Row } from "../../../components/Facts";
import { Field } from "../../../components/Field";
import { InlineError } from "../../../components/InlineError";
import { ToolHead } from "../../../components/ToolHead";
import { Button } from "../../../components/ui/button";
import { useActionFail } from "../../../components/useActionFail";
import { HttpError, api } from "../../../lib/api";
import { formatNumber, num, obj, plural, str } from "../../../lib/format";
import { svcPath } from "../shared";
import { WRAP } from "./BulkBar";
import { CategorySelect } from "./CategorySelect";
import type { Category } from "./puzzleApi";

/**
 * Предел тела запроса Админки: `readJsonBody(req, 6 * 1024 * 1024)` в server/routes/puzzle.js. nginx пускает 8 МБ, так что
 * решает этот предел. Картинка едет base64 внутри JSON и вырастает на треть, поэтому предел самого файла меньше.
 */
export const MAX_BODY_BYTES = 6 * 1024 * 1024;

/**
 * Второй предел — собственный у Puzzle: `MAX_PHOTO_BYTES`, по умолчанию 4 МиБ, отказ 413. Это переменная окружения
 * сервиса, через /internal/* её не достать, поэтому истинный предел Админка знать не может. Берём меньший из двух
 * (4 МиБ файла < 4,5 МиБ, которые пропускает тело Админки) и намеренно консервативно: поднимут `MAX_PHOTO_BYTES` —
 * Админка просто останется строже; опустят ниже — отказ сервиса дойдёт до человека (см. ветку 413 в submit).
 */
export const PUZZLE_MAX_FILE_BYTES = 4 * 1024 * 1024;

const encoder = new TextEncoder();
const bodyBytes = (json: string) => encoder.encode(json).length;

/** Сколько байт самого файла ещё влезает в тело при данных полях (ширина/высота берутся с запасом: пять цифр). */
export function maxFileBytes(title: string, categoryId: string): number {
  const rest = bodyBytes(JSON.stringify({ title, imageBase64: "", width: 99999, height: 99999, categoryId }));
  return Math.min(Math.max(0, Math.floor((MAX_BODY_BYTES - rest) / 4) * 3), PUZZLE_MAX_FILE_BYTES);
}

// Размер файла округляется вверх, предел вниз: иначе у файла на пару байт больше предела сообщение вышло бы
// «4,5 МБ, а можно не больше 4,5 МБ».
const MIB = 1024 * 1024;
const mbUp = (bytes: number) => formatNumber(Math.ceil((bytes / MIB) * 100) / 100);
const mbDown = (bytes: number) => formatNumber(Math.floor((bytes / MIB) * 100) / 100);

function tooBig(fileBytes: number, limit: number): string {
  return `Файл слишком большой: ${mbUp(fileBytes)} МБ, а можно не больше ${mbDown(limit)} МБ. Это предел библиотеки Puzzle.`;
}

function readImageAsBase64(file: File): Promise<{ base64: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const img = new Image();
      img.onload = () => resolve({ base64, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error("Файл не похож на картинку"));
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

type Result = { kind: "ok"; title: string; variants: number } | { kind: "error"; text: string } | null;

interface Props {
  serviceId: string;
  categories: Category[];
  onUploaded: () => void;
}

/** Загрузка картинки в библиотеку: название, файл (PNG/JPEG/WebP), категория. О превышении размера говорит ДО отправки. */
export default function PuzzleUpload({ serviceId, categories, onUploaded }: Props) {
  const fail = useActionFail();
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = (f: File | null) => {
    setFile(f);
    setResult(null);
    // Первая проверка — сразу при выборе: человеку незачем заполнять форму, чтобы узнать, что файл не пройдёт.
    const limit = maxFileBytes(title.trim(), categoryId);
    setFileError(f && f.size > limit ? tooBig(f.size, limit) : "");
  };

  const submit = async () => {
    const t = title.trim();
    if (!t) return setFormError("Укажите название.");
    if (!file) return setFormError("Выберите картинку.");
    setFormError("");
    setResult(null);
    setBusy(true);
    try {
      const { base64, width, height } = await readImageAsBase64(file);
      const body = JSON.stringify({ title: t, imageBase64: base64, width, height, categoryId });
      // Вторая проверка — по настоящему телу, до отправки: иначе человек ждал бы до 20 секунд ради отказа сервера.
      if (file.size > maxFileBytes(t, categoryId) || bodyBytes(body) > MAX_BODY_BYTES) {
        const limit = maxFileBytes(t, categoryId);
        setFileError(tooBig(file.size, limit));
        setBusy(false);
        return;
      }
      const d = obj(await api<unknown>(svcPath(serviceId, "puzzles"), { method: "POST", headers: { "Content-Type": "application/json" }, body }));
      const variants = Array.isArray(d.variants) ? d.variants.length : num(d.variants) ?? 0;
      setResult({ kind: "ok", title: str(d.title) || t, variants });
      setTitle("");
      setFile(null);
      setFileError("");
      if (fileRef.current) fileRef.current.value = "";
      onUploaded();
    } catch (e) {
      const text = fail(e);
      // 413: отказал по размеру сам сервис (Admin пробрасывает его статус) или nginx, хотя наш расчёт файл пропустил, —
      // значит владелец опустил предел ниже наших 4 МиБ. Говорим прямо, а не «HTTP 413».
      if (text !== null) setResult({ kind: "error", text: e instanceof HttpError && e.status === 413 ? "Сервис отказал: файл слишком большой. Предел сервиса меньше, чем мы предполагали, — выберите файл поменьше." : text });
    }
    setBusy(false);
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-card-border bg-card p-4" aria-label="Добавить картинку">
      <ToolHead title="Добавить картинку в библиотеку">PNG, JPEG или WebP. Сервис сам нарежет её на варианты сложности.</ToolHead>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))] items-start gap-3">
          <Field label="Название" value={title} onChange={e => setTitle(e.target.value)} />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="puzzle-upload-category" className="text-xs text-ink-dim">Категория</label>
            <CategorySelect id="puzzle-upload-category" categories={categories} value={categoryId} onChange={setCategoryId} ariaLabel="Категория картинки" />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="puzzle-upload-file" className="text-xs text-ink-dim">Файл</label>
            <input
              ref={fileRef}
              id="puzzle-upload-file"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={e => onFile(e.target.files?.[0] ?? null)}
              className="min-w-0 max-w-full text-[13px] text-ink file:mr-3 file:h-8 file:cursor-pointer file:rounded-lg file:border file:border-card-border file:bg-card file:px-3 file:text-[13px] file:text-ink"
            />
            <span className="text-[11px] text-ink-dim">Не больше около {mbDown(maxFileBytes("", ""))} МБ.</span>
          </div>
        </div>
        {fileError && <InlineError>{fileError}</InlineError>}
        {formError && <InlineError>{formError}</InlineError>}
        <div>
          <Button type="submit" variant="primary" className={WRAP} disabled={busy || fileError !== ""}>{busy ? "Загружаю…" : "Добавить в библиотеку"}</Button>
        </div>
      </form>
      {result?.kind === "error" && <InlineError>{result.text}</InlineError>}
      {result?.kind === "ok" && (
        <Facts>
          <Row label={result.title} value={`${result.variants} ${plural(result.variants, "вариант", "варианта", "вариантов")} сложности`} />
        </Facts>
      )}
    </section>
  );
}
