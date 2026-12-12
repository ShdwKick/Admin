import { HttpError, api } from "../../../lib/api";
import { ms, num, obj, str } from "../../../lib/format";
import { svcPath } from "../shared";

/** Картинка библиотеки (группа вариантов сложности одной загрузки): строка ответа `GET /puzzles`. */
export interface Puzzle {
  id: string;
  title: string;
  imageUrl: string;
  variants: number;
  /** Момент добавления в мс; null — сервис не прислал (или прислал мусор). */
  createdAt: number | null;
  categoryId: string | null;
}

export type CategoryStatus = "approved" | "pending" | "rejected" | string;

export interface Category {
  id: string;
  name: string;
  /** Английское название; пустая строка — не задано. */
  nameEn: string;
  slug: string;
  status: CategoryStatus;
}

/** Предложение GigaChat: русское и английское название. */
export interface Suggestion {
  title: string;
  titleEn: string;
}

export type SuggestMode = "text" | "image";

export const MODE_LABEL: Record<SuggestMode, string> = { text: "по тексту", image: "по фото" };

const JSON_HEADERS = { "Content-Type": "application/json" };

export function parsePuzzles(data: unknown): Puzzle[] {
  const list = obj(data).puzzles;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw): Puzzle[] => {
    const o = obj(raw);
    const id = str(o.id);
    if (!id) return [];
    return [{ id, title: str(o.title), imageUrl: str(o.imageUrl), variants: num(o.variants) ?? 0, createdAt: ms(o.createdAt), categoryId: str(o.categoryId) || null }];
  });
}

export function parseCategories(data: unknown): Category[] {
  const list = obj(data).categories;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw): Category[] => {
    const o = obj(raw);
    const id = str(o.id);
    if (!id) return [];
    return [{ id, name: str(o.name), nameEn: str(o.nameEn), slug: str(o.slug), status: str(o.status) || "approved" }];
  });
}

export const loadPuzzles = async (sid: string): Promise<Puzzle[]> => parsePuzzles(await api<unknown>(svcPath(sid, "puzzles")));
export const loadCategories = async (sid: string): Promise<Category[]> => parseCategories(await api<unknown>(svcPath(sid, "categories")));

/** Название и категория одним действием (два запроса): из строки таблицы, из модалки и из массового применения. titleEn — только при применении предложения GigaChat. */
export async function savePuzzle(sid: string, pid: string, title: string, categoryId: string, titleEn?: string): Promise<void> {
  const titleBody = titleEn !== undefined ? { title, titleEn } : { title };
  await Promise.all([
    api<unknown>(svcPath(sid, `puzzles/${encodeURIComponent(pid)}/title`), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(titleBody) }),
    api<unknown>(svcPath(sid, `puzzles/${encodeURIComponent(pid)}/category`), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ categoryId }) }),
  ]);
}

export async function setPuzzleCategory(sid: string, pid: string, categoryId: string): Promise<void> {
  await api<unknown>(svcPath(sid, `puzzles/${encodeURIComponent(pid)}/category`), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ categoryId }) });
}

/**
 * Одно предложение GigaChat — только читает, ничего не пишет. null — сервис ответил успехом, но названия нет
 * (пустой ответ): применять нечего, экран говорит об этом словами, а не показывает пустую строку.
 */
export async function suggestTitle(sid: string, pid: string, mode: SuggestMode): Promise<Suggestion | null> {
  const d = obj(await api<unknown>(svcPath(sid, `puzzles/${encodeURIComponent(pid)}/title/suggest`), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ mode }) }));
  const title = str(d.title).trim();
  return title ? { title, titleEn: str(d.titleEn).trim() } : null;
}

/**
 * Удаление картинки. «in_use» — сервис отказал, потому что пазлом уже играли в комнате: это штатный исход
 * (ruling 106), а не сбой, и решается он по СТАТУСУ 409, а не по тексту. Остальное — исключение как есть.
 */
export async function deletePuzzle(sid: string, pid: string): Promise<"ok" | "in_use"> {
  try {
    await api<unknown>(svcPath(sid, `puzzles/${encodeURIComponent(pid)}`), { method: "DELETE" });
    return "ok";
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) return "in_use";
    throw e;
  }
}

export const EMPTY_TITLE = "Название не может быть пустым.";

export const IN_USE_TEXT = "Этим пазлом уже играли в комнате — удалить нельзя.";

/** Тексты подтверждения удаления — дословно как в старой панели. */
export const confirmDeleteOne = (title: string) => `Удалить «${title}» из библиотеки? Если этим пазлом уже играли в какой-то комнате, сервис откажет.`;
export const confirmDeleteMany = (n: number) => `Удалить ${n} пазлов из библиотеки? Те, которыми уже играли в какой-то комнате, сервис откажется удалять.`;

/** Что осталось от строки при правке: введённое название и категория против сохранённых. */
export interface Draft {
  title?: string;
  categoryId?: string;
}

export function rowState(p: Puzzle, d: Draft | undefined) {
  const title = d?.title ?? p.title;
  const categoryId = d?.categoryId ?? (p.categoryId ?? "");
  const trimmed = title.trim();
  /** Есть расхождение с сохранённым (пусть и с пустым названием: такую строку сохранить нельзя, но она не «чистая»). */
  const changed = trimmed !== p.title || categoryId !== (p.categoryId ?? "");
  /** Можно сохранить: расхождение есть и название не пустое. Только такие строки считает счётчик. */
  const dirty = changed && trimmed !== "";
  return { title, categoryId, trimmed, changed, dirty };
}
