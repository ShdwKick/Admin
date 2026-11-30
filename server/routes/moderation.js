"use strict";
/** Модерация загруженных фото, загрузок в комнату и пользовательских категорий (/api/services/:id/moderation/*). */
const { json, readJsonBody } = require("../http");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, admin, services, callService, relayModerationNotification, logSelf } = ctx;

  // Модерация загруженных пользователями фото (см. Puzzle server.js
  // /internal/moderation/*, план «Модерация загруженных фото»).
  const modPhotosMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/photos$/);
  if (modPhotosMatch && method === "GET") {
    const service = services.find(s => s.id === modPhotosMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try { return json(res, 200, await callService(service, "/internal/moderation/photos")); }
    catch (e) { return json(res, 502, { error: "upstream", message: e.message }); }
  }
  const modApproveMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/photos\/([\w-]+)\/approve$/);
  if (modApproveMatch && method === "POST") {
    const service = services.find(s => s.id === modApproveMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/moderation/photos/${encodeURIComponent(modApproveMatch[2])}/approve`, { method: "POST" });
      logSelf("info", "Admin-действие: одобрена публикация фото", { service: service.id, by: admin.username, photoId: modApproveMatch[2] });
      await relayModerationNotification(service, data);
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const modRejectMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/photos\/([\w-]+)\/reject$/);
  if (modRejectMatch && method === "POST") {
    const service = services.find(s => s.id === modRejectMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/moderation/photos/${encodeURIComponent(modRejectMatch[2])}/reject`, { method: "POST", body });
      logSelf("info", "Admin-действие: отклонена публикация фото", { service: service.id, by: admin.username, photoId: modRejectMatch[2], reason: body.reason });
      await relayModerationNotification(service, data);
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const modDeleteMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/photos\/([\w-]+)$/);
  if (modDeleteMatch && method === "DELETE") {
    const service = services.find(s => s.id === modDeleteMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/moderation/photos/${encodeURIComponent(modDeleteMatch[2])}`, { method: "DELETE" });
      logSelf("warn", "Admin-действие: удалено загруженное фото (модерация)", { service: service.id, by: admin.username, photoId: modDeleteMatch[2] });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Фоновая модерация ЗАГРУЗКИ В КОМНАТУ (см. Puzzle server.js
  // /internal/moderation/room-uploads/*, план «Разделение модерации:
  // загрузка в комнату vs публикация + письма») — отдельная очередь от
  // заявок на публикацию выше, тот же паттерн проксирования.
  const roomUploadsMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/room-uploads$/);
  if (roomUploadsMatch && method === "GET") {
    const service = services.find(s => s.id === roomUploadsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try { return json(res, 200, await callService(service, "/internal/moderation/room-uploads")); }
    catch (e) { return json(res, 502, { error: "upstream", message: e.message }); }
  }
  const roomUploadApproveMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/room-uploads\/([\w-]+)\/approve$/);
  if (roomUploadApproveMatch && method === "POST") {
    const service = services.find(s => s.id === roomUploadApproveMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/moderation/room-uploads/${encodeURIComponent(roomUploadApproveMatch[2])}/approve`, { method: "POST" });
      logSelf("info", "Admin-действие: одобрена загрузка в комнату", { service: service.id, by: admin.username, photoId: roomUploadApproveMatch[2] });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const roomUploadRejectMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/room-uploads\/([\w-]+)\/reject$/);
  if (roomUploadRejectMatch && method === "POST") {
    const service = services.find(s => s.id === roomUploadRejectMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/moderation/room-uploads/${encodeURIComponent(roomUploadRejectMatch[2])}/reject`, { method: "POST", body });
      logSelf("warn", "Admin-действие: отклонена загрузка в комнату (удалено)", { service: service.id, by: admin.username, photoId: roomUploadRejectMatch[2], reason: body.reason });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Модерация пользовательских категорий (см. Puzzle server.js
  // /internal/moderation/categories/*, план «Категории many-to-many») —
  // тот же паттерн, что у модерации фото выше.
  const modCategoriesMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/categories$/);
  if (modCategoriesMatch && method === "GET") {
    const service = services.find(s => s.id === modCategoriesMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try { return json(res, 200, await callService(service, "/internal/moderation/categories")); }
    catch (e) { return json(res, 502, { error: "upstream", message: e.message }); }
  }
  const modCategoryApproveMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/categories\/([\w-]+)\/approve$/);
  if (modCategoryApproveMatch && method === "POST") {
    const service = services.find(s => s.id === modCategoryApproveMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    // body — необязательный {slug}: можно поправить алиас сразу при
    // одобрении, не заходя потом отдельно редактировать (см. app.js
    // wireCategoryModerationQueue). Без него сервис оставляет
    // автосгенерированный slug как есть.
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/moderation/categories/${encodeURIComponent(modCategoryApproveMatch[2])}/approve`, { method: "POST", body });
      logSelf("info", "Admin-действие: одобрена категория", { service: service.id, by: admin.username, categoryId: modCategoryApproveMatch[2], slug: body.slug });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const modCategoryRejectMatch = p.match(/^\/api\/services\/([\w-]+)\/moderation\/categories\/([\w-]+)\/reject$/);
  if (modCategoryRejectMatch && method === "POST") {
    const service = services.find(s => s.id === modCategoryRejectMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/moderation/categories/${encodeURIComponent(modCategoryRejectMatch[2])}/reject`, { method: "POST", body });
      logSelf("info", "Admin-действие: отклонена категория", { service: service.id, by: admin.username, categoryId: modCategoryRejectMatch[2], reason: body.reason });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  return false;
}

module.exports = { handle };
