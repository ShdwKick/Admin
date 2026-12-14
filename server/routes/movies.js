"use strict";
/** Библиотека фильмов: скан, карточка, очередь деталей, ключи poiskkino, подборки, импорт по параметрам. */
const { json, withDataAt, BodyTooLargeError, readJsonBody } = require("../http");
const { UpstreamError } = require("../services");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { path: p, method, admin, services, callService, callServiceAged, logSelf } = ctx;

  // Расширение библиотеки диапазоном kinopoisk_id (сейчас реализовано
  // только у Movies, см. её server.js /internal/library/scan) — тот же
  // принцип, что у /rooms выше: не все сервисы это умеют, тогда просто
  // 404 от сервиса уходит наверх как upstream-ошибка, фронт прячет блок.
  const scanMatch = p.match(/^\/api\/services\/([\w-]+)\/library\/scan$/);
  if (scanMatch && (method === "GET" || method === "POST")) {
    const service = services.find(s => s.id === scanMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      // cache: false — единственное место файла с обходом кэша. Экран опрашивает прогресс скана каждые 5 с, а кэш
      // GET в callService живёт 10 с: через него до сервиса доходил бы каждый второй запрос. Это наблюдение реальности,
      // а не снимок для экрана (см. описание cache: false в services.js), и до редизайна кэша не было вовсе.
      // У очереди докачки и ключей автообновления нет — им кэш не мешает.
      if (method === "GET") return json(res, 200, await callService(service, "/internal/library/scan", { cache: false }));
      const body = await readJsonBody(req);
      const data = await callService(service, "/internal/library/scan", { method: "POST", body });
      logSelf("info", "Admin-действие: запуск скана библиотеки", { service: service.id, by: admin.username, from: body.from, to: body.to });
      return json(res, 200, data);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const scanStopMatch = p.match(/^\/api\/services\/([\w-]+)\/library\/scan\/stop$/);
  if (scanStopMatch && method === "POST") {
    const service = services.find(s => s.id === scanStopMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, "/internal/library/scan/stop", { method: "POST" });
      logSelf("info", "Admin-действие: остановка скана библиотеки", { service: service.id, by: admin.username });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Карточка фильма + удаление из библиотеки (сейчас реализовано только
  // у Movies, см. её server.js /internal/movies/:id) — тот же принцип,
  // что у library/scan выше: не все сервисы это умеют (но 404 здесь —
  // «фильма нет», см. catch ниже). GET — посмотреть, что удаляем
  // (название + счётчики использования), DELETE — сама отдача может
  // прийти 409 «используется», это не баг прокси — см. callService,
  // причина долетает в e.message.
  const movieMatch = p.match(/^\/api\/services\/([\w-]+)\/movies\/(\d+)$/);
  if (movieMatch && (method === "GET" || method === "DELETE")) {
    const service = services.find(s => s.id === movieMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const kpId = movieMatch[2];
    try {
      const data = await callService(service, `/internal/movies/${kpId}`, { method });
      if (method === "DELETE") logSelf("info", "Admin-действие: удаление фильма из библиотеки", { service: service.id, by: admin.username, kinopoiskId: kpId });
      return json(res, 200, data);
    } catch (e) {
      // 404 сервиса («фильма с таким kinopoisk_id нет в кэше») — обычный исход поиска по id, а не авария:
      // наружу как 404 {error:"not_found"}, остальное (сервис лежит, таймаут, 409, 500) — прежним 502.
      // Экран различает по СТАТУСУ. Остальные обработчики файла так НЕ делают: там 404 сервиса значит
      // «сервис не умеет эту ручку», а библиотека показывается только у Movies, где все ручки есть.
      if (e instanceof UpstreamError && e.status === 404) return json(res, 404, { error: "not_found" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Очередь докачки деталей фильмов от импорта из расширения (см.
  // Movies server.js /internal/movies/detail-queue) — только видимость,
  // управлять тут нечем, очередь дренится сама по тику.
  const detailQueueMatch = p.match(/^\/api\/services\/([\w-]+)\/movies\/detail-queue$/);
  if (detailQueueMatch && method === "GET") {
    const service = services.find(s => s.id === detailQueueMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const { data, fetchedAt } = await callServiceAged(service, "/internal/movies/detail-queue");
      return json(res, 200, withDataAt(data, fetchedAt));
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Расход квоты по ключам poiskkino.dev (см. Movies server.js
  // /internal/poiskkino/keys) — несколько ключей через запятую,
  // автопереключение при исчерпании одного.
  const poiskkinoKeysMatch = p.match(/^\/api\/services\/([\w-]+)\/poiskkino\/keys$/);
  if (poiskkinoKeysMatch && method === "GET") {
    const service = services.find(s => s.id === poiskkinoKeysMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const { data, fetchedAt } = await callServiceAged(service, "/internal/poiskkino/keys");
      return json(res, 200, withDataAt(data, fetchedAt));
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  // Подборки (см. Movies server.js /internal/collections*) — импорт с
  // Кинопоиска целиком, список уже заведённых, удаление.
  const collectionsMatch = p.match(/^\/api\/services\/([\w-]+)\/collections$/);
  if (collectionsMatch && method === "GET") {
    const service = services.find(s => s.id === collectionsMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      return json(res, 200, await callService(service, "/internal/collections"));
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const collectionsImportMatch = p.match(/^\/api\/services\/([\w-]+)\/collections\/import$/);
  if (collectionsImportMatch && method === "POST") {
    const service = services.find(s => s.id === collectionsImportMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const body = await readJsonBody(req);
      // Собирает всю подборку синхронно (постранично, но недорого — до
      // 250 фильмов за вызов) — таймаут дефолтных 5с у callService мал
      // для этого конкретного вызова, поднимаем отдельно.
      const data = await callService(service, "/internal/collections/import", { method: "POST", body, timeout: 20000 });
      logSelf("info", "Admin-действие: импорт подборки", { service: service.id, by: admin.username, slug: body.slug });
      return json(res, 200, data);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  const collectionDeleteMatch = p.match(/^\/api\/services\/([\w-]+)\/collections\/([\w-]+)$/);
  if (collectionDeleteMatch && method === "DELETE") {
    const service = services.find(s => s.id === collectionDeleteMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const data = await callService(service, `/internal/collections/${encodeURIComponent(collectionDeleteMatch[2])}`, { method: "DELETE" });
      logSelf("info", "Admin-действие: удаление подборки", { service: service.id, by: admin.username, collectionId: collectionDeleteMatch[2] });
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }
  // Импорт по параметрам (год/рейтинг/голоса), не по диапазону
  // kinopoisk_id — см. Movies/server.js importMoviesByFilter про то,
  // почему диапазон id для этого не годится. Тот же повышенный таймаут,
  // что и у импорта подборки — тоже синхронно собирает список постранично.
  const importByFilterMatch = p.match(/^\/api\/services\/([\w-]+)\/movies\/import-by-filter$/);
  if (importByFilterMatch && method === "POST") {
    const service = services.find(s => s.id === importByFilterMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    try {
      const body = await readJsonBody(req);
      const data = await callService(service, "/internal/movies/import-by-filter", { method: "POST", body, timeout: 20000 });
      logSelf("info", "Admin-действие: импорт фильмов по параметрам", { service: service.id, by: admin.username, ...body });
      return json(res, 200, data);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  return false;
}

module.exports = { handle };
