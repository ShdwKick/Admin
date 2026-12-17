"use strict";
/** Puzzle: комнаты, библиотека картинок, категории, названия, обратная связь. */
const { json, withDataAt, BodyTooLargeError, readJsonBody } = require("../http");
const { UpstreamError, isMissingHandle } = require("../services");

/**
 * Ответ на сбой «комнатных» ручек. «У меня нет /internal/rooms» или «такой комнаты нет» уходит
 * наружу как 404 {error:"unsupported"}, всё остальное (сервис лежит, таймаут, 500) — прежним 502.
 * Экран различает их по СТАТУСУ, а не по тексту сообщения: первое — «у этого сервиса такого нет»
 * (спокойно), второе — ошибка с «Повторить». Первое узнаёт isMissingHandle: сервис говорит об
 * этом либо 404, либо своей страницей вместо JSON (см. services.js); сетевая ошибка и таймаут —
 * обычный Error, это всегда 502.
 * У роута два РАЗНЫХ 404: unknown_service (Admin не знает такого сервиса — отдают сами обработчики) и
 * unsupported (сервис не умеет ручку — отсюда). Экран по статусу их не различает; практически первый
 * недостижим: ServiceScreen раньше скажет «Такого сервиса нет» по пульсу.
 */
function roomsFailure(res, e) {
  if (isMissingHandle(e)) return json(res, 404, { error: "unsupported" });
  return json(res, 502, { error: "upstream", message: e.message });
}

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, admin, services, callService, callServiceAged, logSelf } = ctx;

  // Список "комнат" (общих групп с кодом приглашения — trips у Trip, rooms у
  // Movies, если появится). Не все сервисы это реализуют — тогда ответ на
  // /internal/rooms уйдёт наружу как 404 {error:"unsupported"} (см. roomsFailure).
  const roomsMatch = p.match(/^\/api\/services\/([\w-]+)\/rooms$/);
  if (roomsMatch && method === "GET") {
    const service = services.find(s => s.id === roomsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const { data, fetchedAt } = await callServiceAged(service, "/internal/rooms");
      return json(res, 200, withDataAt(data, fetchedAt));
    } catch (e) {
      return roomsFailure(res, e);
    }
  }

  // Подробности одной комнаты (клик по строке на вкладке «Комнаты», см.
  // Admin/src/screens/service/RoomDialog.tsx) — тот же принцип, что у /rooms
  // выше: не все сервисы это умеют (сейчас только Puzzle), тогда наверх
  // уходит 404 {error:"unsupported"} (см. roomsFailure).
  const roomDetailMatch = p.match(/^\/api\/services\/([\w-]+)\/rooms\/([\w-]+)$/);
  if (roomDetailMatch && method === "GET") {
    const service = services.find(s => s.id === roomDetailMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      return json(res, 200, await callService(service, `/internal/rooms/${encodeURIComponent(roomDetailMatch[2])}`));
    } catch (e) {
      return roomsFailure(res, e);
    }
  }

  // Библиотека картинок Puzzle (см. её server.js /internal/puzzles,
  // README «Загрузка через Admin») — новые дефолтные пазлы, доступные
  // без входа. Файл идёт как base64 внутри JSON, не FormData/multipart:
  // callService выше всегда JSON.stringify'ит body, поднимать бинарный
  // проброс под один этот вызов не стали. Лимит readJsonBody здесь
  // намного больше дефолтных 64 КиБ — 4 МиБ картинка в base64 весит
  // около 5.3 МиБ плюс обвязка JSON.
  const puzzlesMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles$/);
  if (puzzlesMatch && (method === "GET" || method === "POST")) {
    const service = services.find(s => s.id === puzzlesMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      if (method === "GET") return json(res, 200, await callService(service, "/internal/puzzles"));
      const body = await readJsonBody(req, 6 * 1024 * 1024);
      const data = await callService(service, "/internal/puzzles", { method: "POST", body, timeout: 20000 });
      logSelf("info", "Admin-действие: добавлена картинка в библиотеку", { service: service.id, by: admin.username, title: body.title });
      return json(res, 200, data);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json(res, 413, { error: "too_large" });
      // 413 сервиса — картинка больше его MAX_PHOTO_BYTES (переменная окружения Puzzle, через /internal/* её не
      // достать): идёт наружу как 413, экран говорит про размер словами. Остальное — прежним 502.
      if (e instanceof UpstreamError && e.status === 413) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const puzzleDeleteMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles\/([\w-]+)$/);
  if (puzzleDeleteMatch && method === "DELETE") {
    const service = services.find(s => s.id === puzzleDeleteMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/puzzles/${encodeURIComponent(puzzleDeleteMatch[2])}`, { method: "DELETE" });
      logSelf("info", "Admin-действие: удалена картинка из библиотеки", { service: service.id, by: admin.username, puzzleId: puzzleDeleteMatch[2] });
      return json(res, 200, data);
    } catch (e) {
      // 409 сервиса — «этим пазлом уже играли в комнате»: штатный отказ, а не сбой. Идёт наружу как 409
      // (экран решает по статусу), всё остальное — прежним 502. Сообщение сервиса — одна постоянная фраза,
      // смысл целиком в статусе, поэтому тело без message.
      if (e instanceof UpstreamError && e.status === 409) return json(res, 409, { error: "in_use" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Категории библиотеки (см. Puzzle server.js /internal/categories,
  // план «Категории пазлов в библиотеке»).
  const categoriesMatch = p.match(/^\/api\/services\/([\w-]+)\/categories$/);
  if (categoriesMatch && (method === "GET" || method === "POST")) {
    const service = services.find(s => s.id === categoriesMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      if (method === "GET") return json(res, 200, await callService(service, "/internal/categories"));
      const body = await readJsonBody(req);
      const data = await callService(service, "/internal/categories", { method: "POST", body });
      logSelf("info", "Admin-действие: создана категория", { service: service.id, by: admin.username, name: body.name, slug: body.slug });
      return json(res, 200, data);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const categoryDeleteMatch = p.match(/^\/api\/services\/([\w-]+)\/categories\/([\w-]+)$/);
  if (categoryDeleteMatch && method === "DELETE") {
    const service = services.find(s => s.id === categoryDeleteMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/categories/${encodeURIComponent(categoryDeleteMatch[2])}`, { method: "DELETE" });
      logSelf("info", "Admin-действие: удалена категория", { service: service.id, by: admin.username, categoryId: categoryDeleteMatch[2] });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  // Правка имени/алиаса категории (см. Puzzle server.js, план «Алиас и
  // публичное название категории») — тот же путь, что DELETE выше,
  // просто другой метод, тело {name?, slug?} прокидывается как есть.
  if (categoryDeleteMatch && method === "PATCH") {
    const service = services.find(s => s.id === categoryDeleteMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/categories/${encodeURIComponent(categoryDeleteMatch[2])}`, { method: "PATCH", body });
      logSelf("info", "Admin-действие: изменена категория", { service: service.id, by: admin.username, categoryId: categoryDeleteMatch[2], name: body.name, slug: body.slug });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  // Единственное число в пути — одна категория на пазл (см. план «Один
  // пазл — одна категория»), тело {categoryId} (может быть null/пусто).
  const puzzleCategoryMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles\/([\w-]+)\/category$/);
  if (puzzleCategoryMatch && method === "POST") {
    const service = services.find(s => s.id === puzzleCategoryMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/puzzles/${encodeURIComponent(puzzleCategoryMatch[2])}/category`, { method: "POST", body });
      logSelf("info", "Admin-действие: изменена категория пазла", { service: service.id, by: admin.username, puzzleId: puzzleCategoryMatch[2], categoryId: body.categoryId });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  // Переименование — та же кнопка «Сохранить», что и у категорий строкой
  // выше (см. сохранение строки в src/screens/service/puzzle/PuzzleTable.tsx и PuzzleLibrary.tsx): после импорта с Pexels без
  // alt-текста название иногда уходит болванкой, тут его можно поправить.
  // Пометка «не для детей» (см. правку «Возрастное подтверждение» в
  // Puzzle): решение модератора, поэтому идёт отдельным действием и
  // пишется в журнал — в отличие от галочки автора при публикации.
  const notForKidsMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles\/([\w-]+)\/not-for-kids$/);
  if (notForKidsMatch && method === "POST") {
    const service = services.find(s => s.id === notForKidsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/puzzles/${encodeURIComponent(notForKidsMatch[2])}/not-for-kids`, { method: "POST", body });
      logSelf("info", "Admin-действие: изменена пометка «не для детей»", { service: service.id, by: admin.username, puzzleId: notForKidsMatch[2], notForKids: !!body.notForKids });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const puzzleTitleMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles\/([\w-]+)\/title$/);
  if (puzzleTitleMatch && method === "POST") {
    const service = services.find(s => s.id === puzzleTitleMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/puzzles/${encodeURIComponent(puzzleTitleMatch[2])}/title`, { method: "POST", body });
      logSelf("info", "Admin-действие: переименован пазл", { service: service.id, by: admin.username, puzzleId: puzzleTitleMatch[2], title: body.title });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  // Предложить название через GigaChat, не применяя (см. Puzzle
  // server.js /internal/puzzles/:id/title/suggest, правка «GigaChat-
  // кнопка + bulk edit в Admin») — только читает, в лог не пишем: это
  // не действие над данными сервиса, а черновик, который админ ещё
  // может отклонить. body.mode прокидывается как есть (см. правку
  // «Кнопка GigaChat по фото + тексту в модалке пазла») — Admin не
  // знает, что означает "image", просто передаёт дальше.
  const puzzleSuggestMatch = p.match(/^\/api\/services\/([\w-]+)\/puzzles\/([\w-]+)\/title\/suggest$/);
  if (puzzleSuggestMatch && method === "POST") {
    const service = services.find(s => s.id === puzzleSuggestMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    try {
      const data = await callService(service, `/internal/puzzles/${encodeURIComponent(puzzleSuggestMatch[2])}/title/suggest`, { method: "POST", body, timeout: 20000 });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Обратная связь с футера (см. Puzzle server.js /internal/feedback,
  // правка «Форма обратной связи») — только на чтение, через callService;
  // «Такой ручки не веду» — наружу 404 {error:"unsupported"}, остальное 502 (roomsFailure).
  const feedbackMatch = p.match(/^\/api\/services\/([\w-]+)\/feedback$/);
  if (feedbackMatch && method === "GET") {
    const service = services.find(s => s.id === feedbackMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const { data, fetchedAt } = await callServiceAged(service, "/internal/feedback");
      return json(res, 200, withDataAt(data, fetchedAt));
    } catch (e) { return roomsFailure(res, e); }
  }

  return false;
}

module.exports = { handle };
