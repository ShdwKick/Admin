"use strict";
/** Логи сервиса через его /internal/logs (/api/services/:id/logs). */
const { json } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { url, path: p, method, services, callService } = ctx;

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

module.exports = { handle };
