"use strict";
/** Сводка по всем сервисам (/api/overview) и снимок одного сервиса (/api/services/:id/stats). */
const { json } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, services, fetchServiceStats, recent } = ctx;

  // Сводка по всем сервисам разом — параллельно, каждый может упасть отдельно.
  if (p === "/api/overview" && method === "GET") {
    const results = await Promise.all(services.map(s => fetchServiceStats(s)));
    return json(res, 200, { services: results, self: { logs: recent(20) } });
  }

  // Тот же снимок, но для одного сервиса — страница его подробностей.
  const statsMatch = p.match(/^\/api\/services\/([\w-]+)\/stats$/);
  if (statsMatch && method === "GET") {
    const service = services.find(s => s.id === statsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    return json(res, 200, await fetchServiceStats(service));
  }

  return false;
}

module.exports = { handle };
