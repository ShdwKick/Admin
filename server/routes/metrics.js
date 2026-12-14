"use strict";
/** История /internal/stats по времени из своей metrics.db (/api/metrics). */
const { json } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { url, path: p, method, services: serviceList, metricsDb } = ctx;

  // История /internal/stats по времени (см. план «Метрики») — из своей
  // metrics.db, без похода к самим сервисам: копится раз в час в
  // runHealthCheck. Тот же {services:[{id,name,…}]} формат массива, что
  // и /api/overview — фронт уже умеет такой перебирать. points — это
  // ts + весь снимок stats_json, включая нечисловые поля (см.
  // metricsSnapshotsSince); ключ ts внутри самого снимка метку не
  // затирает: она ставится последней. Что рисовать графиком, а что просто
  // значением, решает фронт (MetricsScreen).
  if (p === "/api/metrics" && method === "GET") {
    const days = Math.min(365, Math.max(1, parseInt(url.searchParams.get("days") || "30", 10) || 30));
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const services = serviceList.map(s => ({
      id: s.id, name: s.name,
      points: metricsDb.metricsSnapshotsSince(s.id, since).map(row => {
        let stats = {};
        try { stats = JSON.parse(row.stats_json); } catch { /* повреждённая строка — пропускаем как пустой снимок */ }
        // Массив, строка, число, null — не снимок: {...[7,8]} дал бы ключи «0» и «1». Пустой снимок, как у битой строки.
        if (stats === null || typeof stats !== "object" || Array.isArray(stats)) stats = {};
        return { ...stats, ts: row.ts };
      }),
    }));
    // Кэша между БД и ответом нет: данные взяты сейчас, это и есть dataAt (когда снимок записан в БД — отдельный вопрос,
    // у каждой точки есть свой ts).
    return json(res, 200, { days, services, dataAt: Date.now() });
  }

  return false;
}

module.exports = { handle };
