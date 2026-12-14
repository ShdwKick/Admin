"use strict";
/** Сводка по всем сервисам (/api/overview), «Пульс» (/api/pulse) и снимок одного сервиса (/api/services/:id/stats). */
const { json } = require("../http");
const { countErrorsSince, buildFeed, buildQueues, logFailures, oldestAt } = require("../aggregate");
const { fetchLogSources } = require("./logs");
const { fetchModerationSources } = require("./moderation");

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const FEED_LIMIT = 20;
const LOG_FETCH_LIMIT = 1000; // всё, что сервис хранит (см. aggregate.js)

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, services, authService, fetchServiceStats, recent, health } = ctx;

  // Сводка по всем сервисам разом — параллельно, каждый может упасть отдельно.
  if (p === "/api/overview" && method === "GET") {
    const results = await Promise.all(services.map(s => fetchServiceStats(s)));
    return json(res, 200, { services: results, self: { logs: recent(20) } });
  }

  // «Пульс» и боковая панель одним запросом: состояние сервисов, счётчики, лента
  // событий, состояние health-check. Статистика, логи и очереди модерации
  // собираются параллельно (один зависший сервис держит ответ не дольше
  // таймаута callService, а не втрое). Отказ любой части — в failed, ответ 200.
  if (p === "/api/pulse" && method === "GET") {
    const since = Date.now() - DAY_MS;
    const [results, logSources, modSources] = await Promise.all([
      Promise.all(services.map(s => fetchServiceStats(s))),
      // since у сервисов — с точностью до минуты: иначе ключ кэша менялся бы
      // каждую миллисекунду и кэш не срабатывал бы никогда. Точная граница
      // суток применяется уже при подсчёте ниже.
      fetchLogSources(ctx, { since: Math.floor(since / MINUTE_MS) * MINUTE_MS, limit: LOG_FETCH_LIMIT }),
      fetchModerationSources(ctx),
    ]);
    const mod = buildQueues(modSources);
    const auth = authService && results.find(r => r.id === authService.id && r.ok && r.stats);
    const failed = [
      ...logFailures(logSources).map(f => ({ ...f, part: "logs" })),
      ...mod.failed.map(f => ({ serviceId: f.serviceId, error: f.error, part: "moderation" })),
    ];
    return json(res, 200, {
      // baseUrl — публичный домен сервиса (см. fetchServiceStats): экран «Модерация» строит
      // из него <img src> для относительных /uploads/*, не делая второго веера запросов.
      // Берётся из конфигурации по индексу (results идёт в порядке services), а не из
      // результата: у недоступного по статистике сервиса его там нет, а картинки он может отдавать.
      services: results.map((r, i) => r.ok
        ? { id: r.id, name: r.name, ok: true, baseUrl: services[i].baseUrl }
        : { id: r.id, name: r.name, ok: false, baseUrl: services[i].baseUrl, error: r.error }),
      totals: {
        servicesOk: results.filter(r => r.ok).length,
        servicesTotal: results.length,
        // Сумма по очередям, что ответили; при отказе части — занижена (см. failed).
        pendingModeration: mod.queues.reduce((n, q) => n + q.items.length, 0),
        errorsLast24h: countErrorsSince(logSources, since),
        users: auth && Number.isFinite(auth.stats.users) ? auth.stats.users : null,
      },
      feed: buildFeed(logSources, { limit: FEED_LIMIT }),
      health: health.state,
      failed,
      // Самый старый из моментов, когда взяты статистика, логи и очереди: «данные не новее чем» (см. oldestAt).
      dataAt: oldestAt([...results, ...logSources, ...modSources].map(r => r.fetchedAt)),
    });
  }

  // Тот же снимок, но для одного сервиса — страница его подробностей.
  const statsMatch = p.match(/^\/api\/services\/([\w-]+)\/stats$/);
  if (statsMatch && method === "GET") {
    const service = services.find(s => s.id === statsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    // Лежащий сервис данных не дал, fetchedAt у него нет: ответ про «сейчас» (ошибка свежа), поэтому now.
    const r = await fetchServiceStats(service);
    const { fetchedAt, ...rest } = r;
    return json(res, 200, { ...rest, dataAt: oldestAt([fetchedAt]) });
  }

  return false;
}

module.exports = { handle };
