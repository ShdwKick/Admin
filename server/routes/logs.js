"use strict";
/** Логи: одного сервиса (/api/services/:id/logs) и сводные по всем + свой лог админки (/api/logs). */
const { json } = require("../http");
const { mergeLogs, oldestAt } = require("../aggregate");

// Сколько записей сервис отдаёт максимум: он хранит последние 1000 (см. aggregate.js).
const SERVICE_LOG_CAP = 1000;
const DEFAULT_LIMIT = 200;
const ADMIN_ID = "admin"; // serviceId собственного лога; сервис с таким id из SERVICES_JSON в веер логов не попадает (см. fetchLogSources)

/**
 * Веер по /internal/logs. Каждый отказ (сеть, 403, 404, не JSON, таймаут)
 * остаётся внутри своего источника как { serviceId, error } — наружу не
 * летит; разбирается и сливается всё это в aggregate.js.
 *
 * ids — какие сервисы опрашивать (null — все; "admin" — собственный лог).
 * ctx берём как есть (services, callService, recent), поэтому из других
 * роутов (пульс) зовётся с тем же ctx.
 * fetchedAt — когда эти логи взяты у сервиса (из кэша — когда туда положены); у собственного лога и отказа его нет.
 * @returns {Promise<Array<{serviceId: string, logs?: any, error?: string, fetchedAt?: number}>>}
 */
async function fetchLogSources(ctx, { since, limit, ids = null } = {}) {
  const { services: serviceList, callServiceAged, recent } = ctx;
  const qs = new URLSearchParams();
  if (since) qs.set("since", String(since));
  if (limit !== undefined) qs.set("limit", String(limit));
  const query = qs.toString() ? "?" + qs : "";
  const want = id => !ids || ids.includes(id);

  const sources = await Promise.all(serviceList.filter(s => want(s.id) && s.id !== ADMIN_ID).map(async s => {
    try {
      const { data, fetchedAt } = await callServiceAged(s, "/internal/logs" + query);
      return { serviceId: s.id, logs: data && data.logs, fetchedAt };
    } catch (e) {
      return { serviceId: s.id, error: e.message };
    }
  }));
  if (want(ADMIN_ID)) {
    // recent() отдаёт старые первыми (копию буфера), остальные источники — новее-первыми;
    // разворачиваем, чтобы при равных ts порядок записей админки был тем же, что у сервисов.
    sources.push({ serviceId: ADMIN_ID, logs: recent(limit === undefined ? DEFAULT_LIMIT : limit).reverse() });
    // Сервис с id "admin" в SERVICES_JSON смешался бы с собственным логом: из веера логов
    // он исключён (выше) и показан здесь отказом; в пульсе/модерации/обзоре участвует как обычно.
    if (serviceList.some(s => s.id === ADMIN_ID)) {
      sources.push({ serviceId: ADMIN_ID, error: 'id "admin" занят собственным логом админки, логи сервиса с таким id не показываются — переименуйте его в SERVICES_JSON' });
    }
  }
  // Запрошенный id, которого нет среди сервисов, — не молчим, а сообщаем.
  for (const id of ids || []) {
    if (id !== ADMIN_ID && !serviceList.some(s => s.id === id)) sources.push({ serviceId: id, error: "неизвестный сервис" });
  }
  return sources;
}

/** limit из query: неотрицательное целое; не задан или мусор — по умолчанию; не больше предела сервиса. */
function parseLimit(raw) {
  if (raw === null || raw === "") return DEFAULT_LIMIT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, SERVICE_LOG_CAP) : DEFAULT_LIMIT;
}

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { url, path: p, method, services, callService } = ctx;

  // Сводный лог: все сервисы + собственный лог админки, слито по ts, новее — первыми.
  // Упавший сервис — в failed, ответ всё равно 200.
  if (p === "/api/logs" && method === "GET") {
    const q = url.searchParams;
    const limit = parseLimit(q.get("limit"));
    const level = q.get("level") || undefined;
    const since = Number(q.get("since")) || undefined;
    const ids = q.get("services") ? q.get("services").split(",").map(x => x.trim()).filter(Boolean) : null;
    // Сервисы по уровню не фильтруют: с level берём у них побольше, иначе после
    // отбора могло бы остаться меньше записей, чем есть на самом деле.
    const fetchLimit = level ? SERVICE_LOG_CAP : limit;
    const sources = await fetchLogSources(ctx, { since, limit: fetchLimit, ids });
    // dataAt — самый старый fetchedAt среди ответивших: «данные не новее чем» (см. oldestAt).
    return json(res, 200, { ...mergeLogs(sources, { since, limit, level }), dataAt: oldestAt(sources.map(s => s.fetchedAt)) });
  }

  const logsMatch = p.match(/^\/api\/services\/([\w-]+)\/logs$/);
  if (logsMatch && method === "GET") {
    const service = services.find(s => s.id === logsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const qs = new URLSearchParams();
    if (url.searchParams.get("since")) qs.set("since", url.searchParams.get("since"));
    if (url.searchParams.get("limit")) qs.set("limit", url.searchParams.get("limit"));
    try {
      const data = await callService(service, "/internal/logs" + (qs.toString() ? "?" + qs : ""));
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  return false;
}

module.exports = { handle, fetchLogSources };
