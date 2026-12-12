"use strict";
/** История /internal/stats по времени из своей metrics.db (/api/metrics). */
const { json } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { url, path: p, method, services: serviceList, metricsDb } = ctx;

  // История /internal/stats по времени (см. план «Метрики») — из своей
  // metrics.db, без похода к самим сервисам: копится раз в час в
  // runHealthCheck. Тот же {services:[{id,name,…}]} формат массива, что
  // и /api/overview — фронт уже умеет такой перебирать. points — ts +
  // весь снимок stats_json, включая нечисловые поля (ключ ts внутри снимка не затирает метку: она идёт последней) (см.
  // metricsSnapshotsSince) — фронт сам решает, что рисовать графиком, а
  // что просто значением (тот же приём, что statsAndChartHtml уже
  // делает для "сейчас").
  if (p === "/api/metrics" && method === "GET") {
    const days = Math.min(365, Math.max(1, parseInt(url.searchParams.get("days") || "30", 10) || 30));
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const services = serviceList.map(s => ({
      id: s.id, name: s.name,
      points: metricsDb.metricsSnapshotsSince(s.id, since).map(row => {
        let stats = {};
        try { stats = JSON.parse(row.stats_json); } catch { /* повреждённая строка — пропускаем как пустой снимок */ }
        return { ...stats, ts: row.ts };
      }),
    }));
    return json(res, 200, { days, services });
  }

  return false;
}

module.exports = { handle };
