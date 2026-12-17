"use strict";
/**
 * Реестр сервисов из SERVICES_JSON и вызовы их /internal/* по общему секрету
 * ADMIN_INTERNAL_KEY (заголовок X-Admin-Key). Токен браузера сюда не
 * попадает: он подписан на аудиторию "admin", другие сервисы его не примут.
 */
const { logSelf } = require("./self-log");

const ADMIN_INTERNAL_KEY = process.env.ADMIN_INTERNAL_KEY || "";

let SERVICES = [];
try {
  SERVICES = JSON.parse(process.env.SERVICES_JSON || "[]").map(s => ({
    id: String(s.id), name: String(s.name || s.id), baseUrl: String(s.baseUrl || "").replace(/\/+$/, ""),
  }));
} catch (e) {
  console.error("SERVICES_JSON: не удалось разобрать —", e.message);
}
const AUTH_SERVICE = SERVICES.find(s => s.id === "auth") || null;

function getServices() {
  return SERVICES;
}

/** Сервис Auth (id "auth") или null — через него идёт управление пользователями. */
function getAuthService() {
  return AUTH_SERVICE;
}

// Кэш ответов на GET — общий на процесс, 10 секунд. Ключ — service.id + path
// (вместе с query), хранится как service.id → (path → запись), чтобы мутирующий
// вызов мог сбросить все записи одного сервиса разом. Кэшируются только успешные
// ответы: ошибка не должна «залипать» на 10 секунд.
const CACHE_TTL_MS = 10 * 1000;
// Нижний порог для fresh: запись моложе этого отдаётся из кэша, даже если человек просит свежее.
// Зажатый Enter на «Обновить» иначе стал бы веером запросов к чужим сервисам. Порог читается из
// самой записи (fetchedAt), отдельного учёта нажатий нет.
const FRESH_MIN_AGE_MS = 2 * 1000;
const cache = new Map();
// Поколение кэша сервиса: растёт при каждом сбросе. GET, начатый до мутации и
// закончившийся после неё, принёс уже устаревший ответ — в кэш его не кладём.
const generation = new Map();

function cacheGet(service, urlPath) {
  const entries = cache.get(service.id);
  const hit = entries && entries.get(urlPath);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) { entries.delete(urlPath); return undefined; }
  return hit;
}
function cacheSet(service, urlPath, data, now) {
  let entries = cache.get(service.id);
  if (!entries) { entries = new Map(); cache.set(service.id, entries); }
  // Ключи разные (query у logs меняется) — без подчистки протухшие копились бы вечно.
  for (const [k, v] of entries) if (v.expiresAt <= now) entries.delete(k);
  // fetchedAt — когда данные взяты у сервиса (момент получения ответа); expiresAt — когда запись протухнет.
  // Возраст данных для подписи «Обновлено» берётся из fetchedAt, а не из времени запроса к нам.
  entries.set(urlPath, { data, fetchedAt: now, expiresAt: now + CACHE_TTL_MS });
}
function cacheDrop(service) {
  cache.delete(service.id);
  generation.set(service.id, (generation.get(service.id) || 0) + 1);
}

/**
 * Server-to-server: заголовок X-Admin-Key вместо SSO-токена (см. заголовок файла).
 * Таймаут короткий — это дашборд, лучше показать один сервис как недоступный,
 * чем держать всю страницу висящей из-за одного медленного соседа.
 *
 * GET отвечает из кэша на 10 секунд; любой другой метод по этому сервису
 * сбрасывает все его записи (в том числе когда сам вызов упал — он мог
 * успеть что-то изменить). Два способа обойти чтение из кэша — оба для вызовов,
 * которые наблюдают реальность, а не обслуживают экран; свежий ответ при этом
 * всё равно кладётся в кэш:
 *  - cache: false — безусловно. Для внутренних вызовов: health-check, снимок
 *    метрик, прогресс скана. Они не от человека, порога у них нет.
 *  - fresh: true — «человек нажал Обновить» (server.js ставит его на весь запрос с
 *    заголовком Cache-Control: no-cache). Обходит кэш, КРОМЕ записи моложе
 *    FRESH_MIN_AGE_MS: её отдаём как есть, иначе кнопка стала бы рычагом на чужие сервисы.
 *
 * callService отдаёт только данные. Кому нужен ещё и возраст (экраны с подписью
 * «Обновлено») — callServiceAged: { data, fetchedAt }, fetchedAt — мс, когда данные
 * взяты у сервиса (для записи из кэша — когда её туда положили, а не «сейчас»).
 * Роутам, которым возраст не нужен, ничего менять не пришлось.
 */
async function callServiceAged(service, urlPath, { method = "GET", body, timeout = 5000, cache: useCache = true, fresh = false } = {}) {
  if (method !== "GET") {
    try { return { data: await fetchService(service, urlPath, { method, body, timeout }), fetchedAt: Date.now() }; }
    finally { cacheDrop(service); }
  }
  let hit = useCache ? cacheGet(service, urlPath) : undefined;
  if (hit && fresh && Date.now() - hit.fetchedAt >= FRESH_MIN_AGE_MS) hit = undefined;
  // Копия, а не сам объект из кэша: иначе мутация ответа (сортировка, дописывание)
  // в одном обработчике отравляла бы кэш всем остальным на 10 секунд, и кэш менял бы
  // поведение — без него каждый вызов получал свежий объект.
  if (hit) return { data: structuredClone(hit.data), fetchedAt: hit.fetchedAt };
  const gen = generation.get(service.id) || 0;
  const data = await fetchService(service, urlPath, { method, body, timeout });
  const fetchedAt = Date.now();
  if ((generation.get(service.id) || 0) === gen) cacheSet(service, urlPath, structuredClone(data), fetchedAt);
  return { data, fetchedAt };
}

/** Только данные: см. callServiceAged про опции и про возраст. */
async function callService(service, urlPath, opts) {
  return (await callServiceAged(service, urlPath, opts)).data;
}

/**
 * Ошибка ответа сервиса: либо не 2xx, либо 2xx с телом, которое не JSON. Статус —
 * отдельным полем: решения («у сервиса такой ручки нет») принимаются по нему, а не по
 * тексту сообщения, который можно менять свободно. Сетевые ошибки и таймаут — обычный
 * Error без status. Про notJson — fetchService и isMissingHandle ниже.
 */
class UpstreamError extends Error {
  constructor(message, status, { notJson = false } = {}) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
    this.notJson = notJson;
  }
}

/**
 * «У сервиса нет такой ручки» — одно место, где это решается, потому что говорят об
 * этом два РАЗНЫХ ответа:
 *   • 404 — сервис прямо отвечает, что маршрута нет (так делает Auth: страницу SPA он
 *     отдаёт только по списку своих адресов, остальное — 404);
 *   • 2xx с телом не-JSON — на неизвестный GET сервис отдал свою страницу (index.html,
 *     200). Так устроен Movies (ветка «остальное — SPA» в конце обработчика) и, судя по
 *     ответам, finance и trip: до веток /internal/* запрос не дошёл, под статику не
 *     подошёл, и его подобрал SPA.
 * Второй случай раньше молча превращался в null и всплывал у вызывающего как
 * «ожидалось поле photos (массив), пришло undefined» — девять строк отказов на экране
 * модерации от трёх сервисов, у которых модерации нет вовсе.
 */
function isMissingHandle(e) {
  return e instanceof UpstreamError && (e.status === 404 || e.notJson);
}

async function fetchService(service, urlPath, { method, body, timeout }) {
  let res, text;
  try {
    res = await fetch(service.baseUrl + urlPath, {
      method,
      headers: {
        "X-Admin-Key": ADMIN_INTERNAL_KEY,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    // Чтение тела — под тем же try: сервис мог отдать заголовки и зависнуть на теле,
    // таймаут тогда срабатывает здесь и тоже должен получить имя сервиса.
    text = await res.text();
  } catch (e) {
    // Голое «fetch failed» из undici ничего не говорит: причина лежит в e.cause
    // (ECONNREFUSED, ENOTFOUND…), а таймаут приходит без имени сервиса. Сводные
    // ручки показывают этот текст в failed — по нему владелец должен понять, что чинить.
    const reason = e.name === "TimeoutError" ? `нет ответа за ${timeout / 1000} с (таймаут)` : (e.cause && (e.cause.code || e.cause.message)) || e.message;
    throw new Error(`${service.id}: ${reason}`);
  }
  let data = null, notJson = false;
  if (text) { try { data = JSON.parse(text); } catch { notJson = true; } }
  // data.message — человекочитаемая причина (напр. «фильм используется в N
  // комнатах», см. Movies /internal/movies/:id) — без неё код ошибки
  // (data.error) долетал бы до админа голым, а сам текст, ради которого
  // сервис вообще прислал 4xx/5xx, терялся.
  if (!res.ok) {
    const detail = data && data.message ? " — " + data.message : (data && data.error ? " (" + data.error + ")" : "");
    throw new UpstreamError(`${service.id}: HTTP ${res.status}${detail}`, res.status);
  }
  // 2xx, но тело не JSON: по контракту /internal/* отвечают JSON, значит ручка не
  // отработала — почти всегда её просто нет и ответил SPA сервиса (см. isMissingHandle).
  // Пустое тело — не этот случай: так отвечают действия, которым нечего вернуть, и у них
  // data остаётся null, как было.
  if (notJson) throw new UpstreamError(`${service.id}: ответ не JSON (HTTP ${res.status})`, res.status, { notJson: true });
  return data;
}

/**
 * Системные уведомления Auth (см. план «Системные уведомления Auth →
 * Puzzle») — сервис-агностичный релей: если ответ approve/reject модерации
 * несёт {uploaderUserId, notify:{type,title,body?,url?}}, пересылаем это в
 * Auth по тому же X-Admin-Key (у Admin есть он, токена автора фото — нет и
 * быть не может). Работает для ЛЮБОГО сервиса, принявшего этот же контракт
 * ответа на своих модерационных роутах, не только для Puzzle — ничего
 * специфичного про конкретный сервис тут не знаем и не должны.
 * Намеренно не бросает исключение — сбой уведомления не должен откатывать
 * или показывать ошибкой уже подтверждённое модерационное действие.
 */
async function relayModerationNotification(service, data) {
  if (!AUTH_SERVICE || !data || !data.uploaderUserId || !data.notify) return;
  try {
    await callService(AUTH_SERVICE, "/internal/notifications", {
      method: "POST",
      body: { userId: data.uploaderUserId, source: service.id, ...data.notify },
    });
  } catch (e) {
    logSelf("warn", "Не удалось создать уведомление", { service: service.id, message: e.message });
  }
}

/** Общее для /api/overview (все сервисы разом) и /api/services/:id/stats (один). */
async function fetchServiceStats(service, { cache, fresh } = {}) {
  try {
    const { data: stats, fetchedAt } = await callServiceAged(service, "/internal/stats", { cache, fresh });
    // baseUrl уходит фронту не просто справочно: он публичный домен сервиса
    // и так, а вкладкам «Библиотека»/«Модерация» у Puzzle нужен, чтобы
    // достроить абсолютный <img src> — свои /uploads/* сервис отдаёт по
    // относительному пути, а картинка рисуется на странице Admin, у него
    // другой origin (см. imageSrc в src/screens/moderation/items.ts — её зовут RoomDialog, PuzzleTable, PuzzleEditDialog и экран «Модерация»).
    return { id: service.id, name: service.name, ok: true, baseUrl: service.baseUrl, stats, fetchedAt };
  } catch (e) {
    return { id: service.id, name: service.name, ok: false, error: e.message };
  }
}

/**
 * Те же вызовы для запроса, пришедшего с Cache-Control: no-cache (нажатие «Обновить»): каждый GET идёт
 * с fresh: true. Роуты берут их из ctx на месте обычных и ничего про заголовок не знают; server.js
 * подставляет их одним местом. Опции конкретного вызова поверх: cache: false по-прежнему обходит кэш без порога.
 */
const freshCalls = {
  callService: (service, urlPath, opts) => callService(service, urlPath, { fresh: true, ...opts }),
  callServiceAged: (service, urlPath, opts) => callServiceAged(service, urlPath, { fresh: true, ...opts }),
  fetchServiceStats: (service, opts) => fetchServiceStats(service, { fresh: true, ...opts }),
};

module.exports = { UpstreamError, isMissingHandle, getServices, getAuthService, callService, callServiceAged, freshCalls, fetchServiceStats, relayModerationNotification, ADMIN_INTERNAL_KEY };
