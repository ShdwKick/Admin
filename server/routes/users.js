"use strict";
/** Пользователи (/api/users*) и бан устройства (/api/devices/:id/banned) — всё через Auth. */
const { json, readJsonBody } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, admin, authService, callService, logSelf } = ctx;

  // Управление пользователями — только через auth, остальные сервисы своих не ведут.
  if (p === "/api/users" && method === "GET") {
    if (!authService) return json(res, 501, { error: "auth_not_configured" });
    try { return json(res, 200, await callService(authService, "/internal/users")); }
    catch (e) { return json(res, 502, { error: "upstream", message: e.message }); }
  }

  const roleMatch = p.match(/^\/api\/users\/([\w-]+)\/(admin|disabled|logout-all|ban-devices)$/);
  if (roleMatch && method === "POST") {
    if (!authService) return json(res, 501, { error: "auth_not_configured" });
    const [, userId, action] = roleMatch;
    // Самому себе доступ отзывать через эту же кнопку — верный способ
    // остаться снаружи закрытой двери без второго админа под рукой.
    // ban-devices сюда тоже подпадает (action !== "logout-all") — забанить
    // самому себе все свои устройства из этой же вкладки было бы так же
    // неприятно, как самобан аккаунта.
    if (action !== "logout-all" && userId === admin.id) {
      return json(res, 400, { error: "self_action", message: "Нельзя менять роль самому себе отсюда — используйте CLI на сервере" });
    }
    const body = action === "logout-all" ? {} : await readJsonBody(req);
    if (action === "ban-devices") body.by = admin.username;
    try {
      const data = await callService(authService, `/internal/users/${encodeURIComponent(userId)}/${action}`, { method: "POST", body });
      logSelf("info", `Admin-действие: ${action}`, { userId, by: admin.username, on: action === "logout-all" ? undefined : !!body.on });
      return json(res, 200, action === "ban-devices" ? data : { ok: true });
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Устройства конкретного аккаунта (см. Auth server.js user_devices) —
  // для показа перед массовым баном (roleMatch выше, action=ban-devices).
  const userDevicesMatch = p.match(/^\/api\/users\/([\w-]+)\/devices$/);
  if (userDevicesMatch && method === "GET") {
    if (!authService) return json(res, 501, { error: "auth_not_configured" });
    try { return json(res, 200, await callService(authService, `/internal/users/${encodeURIComponent(userDevicesMatch[1])}/devices`)); }
    catch (e) { return json(res, 502, { error: "upstream", message: e.message }); }
  }

  // Бан ОДНОГО конкретного устройства — из вкладки «Модерация» Puzzle,
  // по uploadDevice конкретного фото (не обязательно все устройства
  // владельца, см. ban-devices выше — это более узкое, точечное
  // действие). Звонит не в service, а в сам Auth: устройства — его
  // реестр (см. план «Модерация загруженных фото», часть 0).
  const deviceBanMatch = p.match(/^\/api\/devices\/([\w-]+)\/banned$/);
  if (deviceBanMatch && method === "POST") {
    if (!authService) return json(res, 501, { error: "auth_not_configured" });
    const body = await readJsonBody(req);
    try {
      await callService(authService, `/internal/devices/${encodeURIComponent(deviceBanMatch[1])}/banned`, { method: "POST", body: { ...body, by: admin.username } });
      logSelf("warn", `Admin-действие: ${body.on ? "бан" : "разбан"} устройства`, { deviceId: deviceBanMatch[1], by: admin.username });
      return json(res, 200, { ok: true });
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  const deleteMatch = p.match(/^\/api\/users\/([\w-]+)$/);
  if (deleteMatch && method === "DELETE") {
    if (!authService) return json(res, 501, { error: "auth_not_configured" });
    const userId = deleteMatch[1];
    if (userId === admin.id) {
      return json(res, 400, { error: "self_action", message: "Нельзя удалить самого себя отсюда — используйте CLI на сервере" });
    }
    try {
      await callService(authService, `/internal/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
      logSelf("warn", "Admin-действие: delete", { userId, by: admin.username });
      return json(res, 200, { ok: true });
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  return false;
}

module.exports = { handle };
