"use strict";
/** Pexels: поиск фото и импорт выбранного в библиотеку Puzzle. */
const { json, readJsonBody } = require("../http");
const { UpstreamError } = require("../services");

/** @returns {Promise<boolean>} true, если маршрут обработан (json() возвращает true). */
async function handle(req, res, ctx) {
  const { url, path: p, method, admin, services, callService, logSelf, pexelsApiKey } = ctx;

  // Поиск на Pexels — быстрое наполнение дефолтной библиотеки Puzzle (см.
  // PEXELS_API_KEY в server.js). Не привязан к конкретному сервису: это ключ
  // самого Admin, Puzzle про Pexels не знает вовсе.
  if (p === "/api/pexels/search" && method === "GET") {
    if (!pexelsApiKey) return json(res, 503, { error: "not_configured", message: "PEXELS_API_KEY не задан." });
    const query = (url.searchParams.get("query") || "").trim();
    if (!query) return json(res, 400, { error: "missing_query" });
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    try {
      const pxRes = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=24&page=${page}`, {
        headers: { Authorization: pexelsApiKey },
        signal: AbortSignal.timeout(10000),
      });
      const pxData = await pxRes.json().catch(() => ({}));
      if (!pxRes.ok) return json(res, 502, { error: "pexels", message: (pxData && pxData.error) || `HTTP ${pxRes.status}` });
      // Лимит — не отдельная ручка (у Pexels её и нет), а заголовки на
      // КАЖДОМ ответе /search; отдаём фронту, чтобы админ видел остаток
      // и не улетел в 429 посреди массового импорта не глядя.
      const rlLimit = parseInt(pxRes.headers.get("x-ratelimit-limit"), 10);
      const rlRemaining = parseInt(pxRes.headers.get("x-ratelimit-remaining"), 10);
      const rlReset = parseInt(pxRes.headers.get("x-ratelimit-reset"), 10);
      return json(res, 200, {
        photos: (pxData.photos || []).map(ph => ({
          id: ph.id, width: ph.width, height: ph.height, alt: ph.alt || "",
          photographer: ph.photographer, thumbUrl: ph.src.medium, importUrl: ph.src.large2x,
        })),
        page: pxData.page, hasMore: !!pxData.next_page,
        rateLimit: Number.isFinite(rlLimit) && Number.isFinite(rlRemaining)
          ? { limit: rlLimit, remaining: rlRemaining, resetAt: Number.isFinite(rlReset) ? rlReset * 1000 : null }
          : null,
      });
    } catch (e) {
      return json(res, 502, { error: "pexels", message: e.message });
    }
  }

  // Сам импорт: картинка качается тут, на сервере Admin (быстрее, чем
  // тащить её в браузер админа и обратно, и без вопросов CORS у
  // images.pexels.com), а дальше уходит тем же путём, что и обычная
  // ручная загрузка — POST /internal/puzzles у Puzzle (см. puzzlesMatch
  // выше). Puzzle про Pexels ничего не знает, для него это просто ещё
  // один base64-аплоад.
  const pexelsImportMatch = p.match(/^\/api\/services\/([\w-]+)\/pexels\/import$/);
  if (pexelsImportMatch && method === "POST") {
    if (!pexelsApiKey) return json(res, 503, { error: "not_configured", message: "PEXELS_API_KEY не задан." });
    const service = services.find(s => s.id === pexelsImportMatch[1]);
    if (!service) return json(res, 404, { error: "unknown_service" });
    const body = await readJsonBody(req);
    const { importUrl, width, height, title, categoryId, pexelsAlt } = body || {};
    if (!importUrl || !title) return json(res, 400, { error: "missing_fields" });
    // Почему проверка есть: этот fetch идёт с сервера Admin, который стоит во внутренней сети и достаёт адреса, до
    // которых браузер админа не дотягивается (/internal/* сервисов). Без проверки importUrl из тела запроса превращал
    // его в оракул: статус и текст отказа («HTTP 403») отдаются наружу, и по ним видно, кто во внутренней сети
    // отвечает. Единственное, что сюда кладёт наш же поиск (src.large2x), — https://images.pexels.com/… без порта (у new URL порт по умолчанию — пустая строка), его и пускаем.
    // Разбор через URL и точное равенство protocol/hostname, не startsWith и не регулярка: «https://images.pexels.com.evil.tld/x»
    // проходит проверку подстрокой, но не проверку разбором. redirect:"manual" — иначе разрешённый хост мог бы
    // перенаправить fetch на внутренний адрес; 3xx распознаётся по статусу и отдаётся читаемым текстом. Чужой хост и невалидный URL — 400, не 502: это не отказ Pexels, а неверный запрос.
    let imgUrl = null;
    try { imgUrl = new URL(importUrl); } catch { /* невалидный URL (в т.ч. не строка) — отказ ниже */ }
    if (!imgUrl || imgUrl.protocol !== "https:" || imgUrl.hostname !== "images.pexels.com" || imgUrl.port !== "") return json(res, 400, { error: "bad_import_url", message: "Адрес фото не с images.pexels.com (или с лишним портом), поэтому загрузка не выполнялась. Если Pexels сменил хост выдачи, проверка в server/routes/pexels.js устарела." });
    try {
      const imgRes = await fetch(imgUrl.href, { redirect: "manual", signal: AbortSignal.timeout(20000) });
      // Перенаправление намеренно не следуем (см. выше). Сейчас images.pexels.com отдаёт файл напрямую; если сеть доставки
      // однажды начнёт редиректить, по этому тексту видно причину, а не безликий «upstream».
      if (imgRes.status >= 300 && imgRes.status < 400) return json(res, 502, { error: "pexels_redirect", message: `Pexels ответил перенаправлением (HTTP ${imgRes.status}), а Админка его намеренно не следует: так хост загрузки не подменить. Если это постоянно — сообщите владельцу.` });
      if (!imgRes.ok) return json(res, 502, { error: "pexels", message: `Не удалось скачать фото с Pexels: HTTP ${imgRes.status}` });
      const imageBase64 = Buffer.from(await imgRes.arrayBuffer()).toString("base64");
      // pexelsAlt (пустая строка — валидное значение, значит у фото
      // вообще нет alt-текста) — сигнал Puzzle попробовать придумать
      // короткое название через GigaChat (см. правку «Короткие названия
      // пазлов», Puzzle server.js). title остаётся прежней болванкой на
      // случай, если GigaChat не настроен или откажет.
      const data = await callService(service, "/internal/puzzles", {
        method: "POST", body: { title, imageBase64, width, height, categoryId, pexelsAlt }, timeout: 30000,
      });
      logSelf("info", "Admin-действие: импорт картинки с Pexels", { service: service.id, by: admin.username, title });
      return json(res, 200, data);
    } catch (e) {
      // 413 Puzzle — фото больше его MAX_PHOTO_BYTES (переменная окружения сервиса, через /internal/* её не достать, а размер
      // файла с Pexels неизвестен, пока он не скачан — предупредить заранее нечем): идёт наружу как 413, экран называет причину
      // словами. Остальное — прежним 502. Решает статус UpstreamError, не текст сообщения.
      if (e instanceof UpstreamError && e.status === 413) return json(res, 413, { error: "too_large" });
      return json(res, 502, { error: "upstream", message: e.message });
    }
  }

  return false;
}

module.exports = { handle };
