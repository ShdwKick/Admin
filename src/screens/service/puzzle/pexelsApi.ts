import { HttpError, api } from "../../../lib/api";
import { ms, num, obj, str } from "../../../lib/format";
import { svcPath } from "../shared";
import type { Category } from "./puzzleApi";

/** Фото из ответа поиска. width/height — из ответа Pexels (сами не меряются), alt — сырой, как пришёл (может быть пуст). */
export interface PexelsPhoto {
  id: string;
  width: number | null;
  height: number | null;
  alt: string;
  photographer: string;
  /** src.medium — его показываем. */
  thumbUrl: string;
  /** src.large2x — его качает сервер Admin при импорте. */
  importUrl: string;
}

/** Остаток лимита: из заголовков каждого ответа /search, отдельной ручки у Pexels нет. resetAt — мс или null. */
export interface RateLimit {
  limit: number;
  remaining: number;
  resetAt: number | null;
}

export interface SearchPage {
  photos: PexelsPhoto[];
  page: number;
  hasMore: boolean;
  /** null — заголовков лимита в ответе не было. */
  rateLimit: RateLimit | null;
}

/** Страница поиска; page — запрошенная (её же вернёт и сервер, но верим себе: от неё зависит «Назад»). */
export function parseSearch(data: unknown, page: number): SearchPage {
  const o = obj(data);
  const list = Array.isArray(o.photos) ? o.photos : [];
  const photos = list.flatMap((raw): PexelsPhoto[] => {
    const p = obj(raw);
    const id = str(p.id);
    const importUrl = str(p.importUrl);
    if (!id || !importUrl) return [];
    return [{ id, width: num(p.width), height: num(p.height), alt: str(p.alt), photographer: str(p.photographer), thumbUrl: str(p.thumbUrl), importUrl }];
  });
  const rl = obj(o.rateLimit);
  const limit = num(rl.limit);
  const remaining = num(rl.remaining);
  return {
    photos,
    page,
    hasMore: o.hasMore === true,
    rateLimit: limit !== null && remaining !== null ? { limit, remaining, resetAt: ms(rl.resetAt) } : null,
  };
}

/**
 * Поиск. Исход «ключ не задан» (503 Админки) — законное состояние сервиса, а не авария: решается по СТАТУСУ,
 * никогда по тексту. Остальные сбои (502 «pexels», обрыв связи, 401/403) — исключением как есть.
 */
export async function searchPexels(query: string, page: number): Promise<SearchPage | "not_configured"> {
  try {
    return parseSearch(await api<unknown>(`/api/pexels/search?query=${encodeURIComponent(query)}&page=${page}`), page);
  } catch (e) {
    if (e instanceof HttpError && e.status === 503) return "not_configured";
    throw e;
  }
}

export type ImportOutcome = "ok" | "not_configured" | "too_large";

/**
 * Один импорт. 503 — ключ пропал (законное состояние), 413 — фото больше предела Puzzle (штатный отказ, ruling 108):
 * оба по статусу. Остальное — исключением как есть, вызывающий считает это «ошибкой» этой фотографии.
 *
 * Тело — ровно шесть полей. Два из них нельзя «оптимизировать»:
 *  - title — болванка-страховка, ОБРЕЗАННАЯ до 80 символов здесь, до отправки: alt у Pexels часто длиннее, а Puzzle
 *    длинное название не обрезает, а целиком ОТБРАСЫВАЕТ (str(body.title, 80) в её server.js) и подставляет свою
 *    «Библиотека». В старой панели из-за этого однажды ошиблись в диагнозе (казалось, что болванка «Категория N» не
 *    работает). Снимете slice как «лишний» — вернётся то же самое;
 *  - pexelsAlt — сырой alt, ДАЖЕ пустой. Пустая строка здесь не «нет данных», а сигнал: Puzzle пробует придумать короткое
 *    название через GigaChat — текстом, если alt есть, и по самой фотографии, если пуст. Слать его только непустым —
 *    значит молча отключить именование по фото ровно там, где оно нужнее всего.
 */
export async function importPhoto(sid: string, photo: PexelsPhoto, title: string, categoryId: string): Promise<ImportOutcome> {
  try {
    await api<unknown>(svcPath(sid, "pexels/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        importUrl: photo.importUrl,
        width: photo.width,
        height: photo.height,
        title: title.slice(0, 80),
        categoryId,
        pexelsAlt: photo.alt.trim(),
      }),
    });
    return "ok";
  } catch (e) {
    if (e instanceof HttpError && e.status === 503) return "not_configured";
    if (e instanceof HttpError && e.status === 413) return "too_large";
    throw e;
  }
}

/**
 * Болванка названия: alt, если он есть, иначе «<имя выбранной категории> <N>» (N — порядковый номер ТОЛЬКО среди фото без alt
 * в этом импорте: counter.n растёт лишь когда болванка реально нужна), без категории — «Пазл с Pexels <N>». Имя категории —
 * человекочитаемое name по id из списка, не slug. Результат ещё режется до 80 в importPhoto.
 */
export function placeholderTitle(photo: PexelsPhoto, categories: Category[], categoryId: string, counter: { n: number }): string {
  const alt = photo.alt.trim();
  if (alt) return alt;
  const name = categoryId ? categories.find(c => c.id === categoryId)?.name : undefined;
  return `${name || "Пазл с Pexels"} ${++counter.n}`;
}
