"use strict";
/**
 * Чистые функции слияния для сводных ручек (/api/logs, /api/moderation,
 * /api/pulse). Принимают УЖЕ полученные ответы сервисов и возвращают
 * результат: ни fetch, ни DOM, ни обращения к ctx — чтобы их можно было
 * вызывать без сервера и позже покрыть тестами. Поход в сеть и обработка
 * отказов (кто упал, как это записать) — в server/routes/*.js; сюда
 * приходит уже готовый «источник»:
 *
 *   лог:      { serviceId, logs }  — logs: сырое поле ответа /internal/logs
 *             (как пришло: массив или что угодно) либо { serviceId, error }
 *   очередь:  { serviceId, type, data } либо { serviceId, type, error }
 *             либо { serviceId, type, missing: true } (сервис такой очереди
 *             не ведёт — не отказ, просто нечего показывать)
 *
 * Источник с error или с ответом неверной формы не роняет слияние — он
 * попадает в failed, остальные обрабатываются как обычно.
 */

const QUEUE_TYPES = ["room-uploads", "photos", "categories"];
// В каком поле ответа /internal/moderation/<type> лежит список.
const QUEUE_FIELD = { "room-uploads": "photos", photos: "photos", categories: "categories" };

/** Тип значения для текста ошибки: «массив», «null», «string»… */
function typeName(v) {
  return v === null ? "null" : Array.isArray(v) ? "массив" : typeof v;
}

/**
 * Делит источники на пригодные и отказавшие.
 * @returns {{ok: Array<{serviceId: string, logs: any[]}>, failed: Array<{serviceId: string, error: string}>}}
 */
function splitLogSources(sources) {
  const ok = [], failed = [];
  for (const s of sources || []) {
    if (!s) continue;
    if (s.error !== undefined) failed.push({ serviceId: s.serviceId, error: String(s.error) });
    else if (!Array.isArray(s.logs)) failed.push({ serviceId: s.serviceId, error: `неожиданный ответ /internal/logs: ожидалось поле logs (массив), пришло ${typeName(s.logs)}` });
    else ok.push({ serviceId: s.serviceId, logs: s.logs });
  }
  return { ok, failed };
}

/** Запись источника → запись ответа; нечисловой ts даёт 0 (уйдёт в конец), нет level — «info», нет meta — null. */
function normalizeEntry(raw, serviceId) {
  const ts = Number(raw.ts);
  return {
    ts: Number.isFinite(ts) ? ts : 0,
    level: typeof raw.level === "string" && raw.level ? raw.level : "info",
    message: raw.message === undefined || raw.message === null ? "" : String(raw.message),
    meta: raw.meta === undefined ? null : raw.meta,
    serviceId,
  };
}

/** Все записи всех пригодных источников, по порядку источников (в каждом — как пришло). */
function collectEntries(okSources) {
  const out = [];
  for (const s of okSources) {
    for (const raw of s.logs) {
      if (raw && typeof raw === "object") out.push(normalizeEntry(raw, s.serviceId));
    }
  }
  return out;
}

/** Список уровней из строки «error,warn», массива или пусто → null (не фильтровать). */
function levelSet(level) {
  const list = Array.isArray(level) ? level : typeof level === "string" ? level.split(",") : [];
  const set = new Set(list.map(l => String(l).trim().toLowerCase()).filter(Boolean));
  return set.size ? set : null;
}

/**
 * Сливает логи сервисов в один список, новее — первыми.
 *
 * @param {Array<{serviceId: string, logs?: any, error?: string}>} sources
 * @param {{since?: number, limit?: number, level?: string|string[]}} [opts]
 *   since — только записи с ts строго больше (как у /internal/logs);
 *   level — один уровень или несколько («error,warn»), без учёта регистра:
 *           сервисы по уровню не фильтруют, отбор — здесь;
 *   limit — не больше стольки записей; 0 даёт пустой список, не задан — без предела.
 * @returns {{entries: Array<{ts: number, level: string, message: string, meta: any, serviceId: string}>,
 *            failed: Array<{serviceId: string, error: string}>}}
 *
 * При равных ts порядок стабилен: сначала источники в том порядке, в каком
 * их передали, внутри источника — как он их отдал (сервисы отдают новее-первыми).
 */
function mergeLogs(sources, opts = {}) {
  const { ok, failed } = splitLogSources(sources);
  const levels = levelSet(opts.level);
  const since = Number(opts.since);
  let entries = collectEntries(ok);
  if (Number.isFinite(since) && opts.since !== null && opts.since !== "") entries = entries.filter(e => e.ts > since);
  if (levels) entries = entries.filter(e => levels.has(e.level.toLowerCase()));
  entries.sort((a, b) => b.ts - a.ts);
  const limit = Number(opts.limit);
  if (opts.limit !== undefined && opts.limit !== null && Number.isFinite(limit)) entries = entries.slice(0, Math.max(0, Math.floor(limit)));
  return { entries, failed };
}

/** Какие из источников лога отказали — для вызывающего, которому нужны только отказы. */
function logFailures(sources) {
  return splitLogSources(sources).failed;
}

/**
 * Сколько записей с level "error" и ts строго больше since — среди ТОГО,
 * ЧТО ПРИШЛО от сервисов.
 *
 * Это не точное число ошибок за период. /internal/logs хранит у каждого
 * сервиса только последние 1000 записей (createAdminLog(db, { limit: 1000 })
 * в Shared/admin-internal.js) и по уровню не фильтрует: ошибки лежат в
 * одной куче с info и warn. На загруженном сервисе 1000 записей могут
 * покрывать меньше суток — тогда старые ошибки уже вытеснены, и реальных
 * ошибок за 24 часа больше, чем здесь. Цифра — нижняя оценка «ошибок в
 * доступном окне лога», годится для индикатора «сегодня неспокойно», но не
 * для отчёта и не для сравнения двух сервисов между собой. Отказавшие
 * источники в счёт не входят, так что при сбое сервиса число тоже занижено.
 *
 * @param {Array<{serviceId: string, logs?: any, error?: string}>} sources
 * @param {number} since мс-таймстамп
 * @returns {number}
 */
function countErrorsSince(sources, since) {
  const t = Number(since);
  const { ok } = splitLogSources(sources);
  return collectEntries(ok).filter(e => e.level.toLowerCase() === "error" && (!Number.isFinite(t) || e.ts > t)).length;
}

/**
 * Лента событий для «Пульса»: только warn и error из логов всех сервисов,
 * новее — первыми. kind — уровень записи в нижнем регистре, text — её сообщение.
 * Отбор по уровню идёт ДО отсечения по limit (так устроен mergeLogs): иначе 20
 * свежих info закрыли бы собой все предупреждения и ошибки.
 *
 * Поступлений в модерацию в ленте нет — сознательно. Две из трёх очередей
 * (photos, room-uploads) отдают элементы без даты (id, title, imageUrl), датировать
 * их нельзя, не меняя /internal/* чужого сервиса, а это запрещено ограничением
 * сильнее требования «ленты с модерацией». Не «доделывать» ленту без правки
 * тех ручек. Число ожидающих несёт totals.pendingModeration.
 *
 * @param {Array<{serviceId: string, logs?: any, error?: string}>} sources
 * @param {{limit?: number}} [opts] по умолчанию 20
 * @returns {Array<{ts: number, serviceId: string, kind: string, text: string}>}
 */
function buildFeed(sources, opts = {}) {
  const limit = opts.limit === undefined ? 20 : opts.limit;
  return mergeLogs(sources, { limit, level: ["error", "warn"] }).entries.map(e => ({ ts: e.ts, serviceId: e.serviceId, kind: e.level.toLowerCase(), text: e.message }));
}

/**
 * Очереди модерации из ответов сервисов.
 *
 * @param {Array<{serviceId: string, type: string, data?: any, error?: string, missing?: boolean}>} sources
 * @returns {{queues: Array<{type: string, serviceId: string, items: any[]}>,
 *            failed: Array<{serviceId: string, error: string, types: string[]}>}}
 *   queues — сперва по типам (room-uploads, photos, categories), внутри — в порядке источников;
 *   failed — один сервис с одной и той же ошибкой по нескольким типам попадает одной записью (types).
 */
function buildQueues(sources) {
  const queues = [], failed = [];
  const addFailure = (s, error) => {
    const same = failed.find(f => f.serviceId === s.serviceId && f.error === error);
    if (same) same.types.push(s.type); else failed.push({ serviceId: s.serviceId, error, types: [s.type] });
  };
  for (const s of sources || []) {
    if (!s || s.missing) continue;
    if (s.error !== undefined) { addFailure(s, String(s.error)); continue; }
    const field = QUEUE_FIELD[s.type];
    const items = field && s.data && typeof s.data === "object" ? s.data[field] : undefined;
    if (!Array.isArray(items)) {
      addFailure(s, `неожиданный ответ /internal/moderation/${s.type}: ожидалось поле ${field} (массив), пришло ${typeName(items)}`);
      continue;
    }
    queues.push({ type: s.type, serviceId: s.serviceId, items });
  }
  queues.sort((a, b) => QUEUE_TYPES.indexOf(a.type) - QUEUE_TYPES.indexOf(b.type));
  return { queues, failed };
}

/**
 * Возраст ответа сводной ручки: САМЫЙ СТАРЫЙ из моментов, когда данные взяты у сервисов (fetchedAt из
 * callServiceAged), то есть «данные не новее чем». Источники без данных (отказ, собственный лог)
 * не учитываются; нет ни одного — now: нечего считать устаревшим.
 * @param {Array<number|undefined>} times
 */
function oldestAt(times, now = Date.now()) {
  const t = times.filter(Number.isFinite);
  return t.length ? Math.min(...t) : now;
}

module.exports = { oldestAt, QUEUE_TYPES, mergeLogs, logFailures, countErrorsSince, buildFeed, buildQueues };
