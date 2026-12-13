// Общее форматирование для всех экранов: даты и «когда» в одном виде.
// Не дублировать в экранах — иначе получатся четыре слегка разных «вчера».

export const DAY = 86_400_000;
/** Дальше этого срока «N дней назад» превращается в обычную дату. */
const RELATIVE_DAYS = 30;

/** 1 аккаунт, 2 аккаунта, 5 аккаунтов. */
export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function formatDate(ts: number | null): string {
  return ts ? new Date(ts).toLocaleDateString("ru-RU") : "—";
}

/** Полная дата и время для подсказки (title): «30.11.2026, 12:00:00». */
export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString("ru-RU");
}

export function formatLastSeen(ts: number | null, now: number): string {
  if (!ts) return "никогда";
  const diff = now - ts;
  if (diff < 5 * 60_000) return "сейчас";
  const d = new Date(ts);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (ts >= startOfToday) return `сегодня, ${time}`;
  if (ts >= startOfToday - DAY) return `вчера, ${time}`;
  const days = Math.floor((startOfToday - ts) / DAY) + 1;
  if (days < RELATIVE_DAYS) return `${days} ${plural(days, "день", "дня", "дней")} назад`;
  return d.toLocaleDateString("ru-RU");
}


const countNf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const tinyNf = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 2 });

/**
 * Число для показа: «1 234,5». До двух знаков после запятой; ненулевое, но меньше 0,01 по модулю —
 * двумя значащими цифрами («0,0034»), а не «0»: ненулевое значение нулём не показываем. Минус нуля — «0».
 */
export function formatNumber(n: number): string {
  if (n === 0) return "0";
  return Math.abs(n) < 0.01 ? tinyNf.format(n) : countNf.format(n);
}


/** Поле сервиса как строка: строка или число; всё остальное (в том числе null) — пусто. */
export function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
}

/**
 * Момент времени в мс из поля сервиса. Число (мс от эпохи) — как есть, если оно конечное и больше нуля;
 * строка — разбор Date.parse (ISO 8601 и то, что понимает браузер; строка без зоны читается как местное
 * время), результат тоже должен быть конечным и больше нуля. Нуль, отрицательное, пустая строка, «не дата»,
 * null, объект — null («не указано»). Старая панель делала везде `new Date(x)`, который съедал и число, и
 * строку: сервис, отдающий дату строкой, не должен превращаться в молчаливый прочерк.
 */
export function ms(v: unknown): number | null {
  const t = typeof v === "string" && v.trim() !== "" ? Date.parse(v) : v;
  return typeof t === "number" && Number.isFinite(t) && t > 0 ? t : null;
}

/** Число из поля сервиса: конечное число или null (строка, null, мусор — «нет данных», а не 0). */
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Значение — объект (не null, не массив). Type-guard: там, где «не объект» нужно отличить от «пустого объекта». */
export const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Ответ сервиса как объект: не объект (null, массив, строка) — пустой. */
export const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {});
