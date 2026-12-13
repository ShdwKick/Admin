"use strict";
/** Состояние health-check, ручной запуск и отметка «проблема известна» (/api/health-check*). */
const { json, readJsonBody } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, admin, health, logSelf } = ctx;

  // Состояние health-check для баннера на «Пульсе» — см. runHealthCheck.
  if (p === "/api/health-check" && method === "GET") {
    return json(res, 200, health.state);
  }
  // «Проверить сейчас» — та же runHealthCheck, что и по расписанию, просто
  // по кнопке: удобно проверить, что письмо реально уходит, не дожидаясь часа.
  if (p === "/api/health-check/run" && method === "POST") {
    try {
      await health.run();
      logSelf("info", "Admin-действие: health-check запущен вручную", { by: admin.username });
      return json(res, 200, health.state);
    } catch (e) {
      return json(res, 500, { error: "health_check_failed", message: e.message });
    }
  }
  // Отметка «проблема известна, чинится» — гасит письма, пока кто-то из
  // админов не снимет её сам (см. runHealthCheck: не авто-сбрасывается
  // при восстановлении сервисов — так и просили).
  if (p === "/api/health-check/acknowledge" && method === "POST") {
    const body = await readJsonBody(req);
    health.state.acknowledged = !!body.on;
    health.state.acknowledgedBy = health.state.acknowledged ? admin.username : null;
    health.state.acknowledgedAt = health.state.acknowledged ? Date.now() : null;
    health.save();
    logSelf("info", `Admin-действие: проблема ${health.state.acknowledged ? "отмечена как известная" : "снята с отметки"}`, { by: admin.username });
    return json(res, 200, health.state);
  }

  return false;
}

module.exports = { handle };
