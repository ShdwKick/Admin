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
function cacheSet(service, urlPath, data) {
  let entries = cache.get(service.id);
  if (!entries) { entries = new Map(); cache.set(service.id, entries); }
  const now = Date.now();
  // Ключи разные (query у logs меняется) — без подчистки протухшие копились бы вечно.
  for (const [k, v] of entries) if (v.expiresAt <= now) entries.delete(k);
  entries.set(urlPath, { data, expiresAt: now + CACHE_TTL_MS });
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
 * успеть что-то изменить). cache: false — явный обход чтения из кэша для
 * вызовов, которые наблюдают реальность, а не обслуживают экран (health-check
 * и снимок метрик); свежий ответ при этом всё равно кладётся в кэш.
 */
async function callService(service, urlPath, { method = "GET", body, timeout = 5000, cache: useCache = true } = {}) {
  if (method !== "GET") {
    try { return await fetchService(service, urlPath, { method, body, timeout }); }
    finally { cacheDrop(service); }
  }
  const hit = useCache ? cacheGet(service, urlPath) : undefined;
  // Копия, а не сам объект из кэша: иначе мутация ответа (сортировка, дописывание)
  // в одном обработчике отравляла бы кэш всем остальным на 10 секунд, и кэш менял бы
  // поведение — без него каждый вызов получал свежий объект.
  if (hit) return structuredClone(hit.data);
  const gen = generation.get(service.id) || 0;
  const data = await fetchService(service, urlPath, { method, body, timeout });
  if ((generation.get(service.id) || 0) === gen) cacheSet(service, urlPath, structuredClone(data));
  return data;
}

/**
 * Ошибка ответа сервиса (не 2xx). Статус — отдельным полем: решения («у сервиса
 * такой ручки нет» при 404) принимаются по нему, а не по тексту сообщения, который
 * можно менять свободно. Сетевые ошибки и таймаут — обычный Error без status.
 */
class UpstreamError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
  }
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
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* сервис ответил не JSON-ом */ }
  // data.message — человекочитаемая причина (напр. «фильм используется в N
  // комнатах», см. Movies /internal/movies/:id) — без неё код ошибки
  // (data.error) долетал бы до админа голым, а сам текст, ради которого
  // сервис вообще прислал 4xx/5xx, терялся.
  if (!res.ok) {
    const detail = data && data.message ? " — " + data.message : (data && data.error ? " (" + data.error + ")" : "");
    throw new UpstreamError(`${service.id}: HTTP ${res.status}${detail}`, res.status);
  }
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
async function fetchServiceStats(service, { cache } = {}) {
  try {
    const stats = await callService(service, "/internal/stats", { cache });
    // baseUrl уходит фронту не просто справочно: он публичный домен сервиса
    // и так, а вкладкам «Библиотека»/«Модерация» у Puzzle нужен, чтобы
    // достроить абсолютный <img src> — свои /uploads/* сервис отдаёт по
    // относительному пути, а картинка рисуется на странице Admin, у него
    // другой origin (см. imageSrc в src/screens/moderation/items.ts — её зовут RoomDialog, PuzzleTable, PuzzleEditDialog и экран «Модерация»).
    return { id: service.id, name: service.name, ok: true, baseUrl: service.baseUrl, stats };
  } catch (e) {
    return { id: service.id, name: service.name, ok: false, error: e.message };
  }
}

module.exports = { UpstreamError, getServices, getAuthService, callService, fetchServiceStats, relayModerationNotification, ADMIN_INTERNAL_KEY };
