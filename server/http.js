"use strict";
/**
 * Транспорт: JSON-ответы, чтение тела запроса, отдача собранного фронта
 * (dist/), каталога assets/ и бандлов Vite. Бизнес-логики тут нет.
 */
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "..");
// Фронт — собранный Vite (npm run build) в dist/: index.html + хешированные
// бандлы в dist/static/. Каталог assets/ (brand.css, brand.js, favicon,
// auth-client-browser.js) лежит рядом и отдаётся как есть.
const DIST_DIR = path.join(ROOT_DIR, "dist");
const APP_HTML = path.join(DIST_DIR, "index.html");
const ASSETS_DIR = path.join(ROOT_DIR, "assets");
const STATIC_DIR = path.join(DIST_DIR, "static");

// Возвращает true — роуты пишут `return json(...)`, и это же значение
// «маршрут обработан» для handle(req, res, ctx).
function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
  return true;
}
/**
 * Ответ сервиса как есть + dataAt (мс, когда данные взяты у сервиса): им подписывается «Обновлено» на экране.
 * Только для объекта: у null или массива поля не бывает, их отдаём без изменений (экран тогда берёт время сам).
 */
function withDataAt(data, dataAt) {
  return data && typeof data === "object" && !Array.isArray(data) ? { ...data, dataAt } : data;
}
/** Тело больше предела. Роут отвечает 413 {error:"too_large"}; не пойманная роутом, она доходит до общего catch в server.js. */
class BodyTooLargeError extends Error {
  constructor(limit) {
    super(`тело запроса больше ${limit} байт`);
    this.name = "BodyTooLargeError";
  }
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "", size = 0, over = false;
    req.on("data", c => {
      size += c.length;
      if (size > limit) { over = true; data = ""; } // остаток дочитываем и выбрасываем, а не рвём соединение:
      else if (!over) data += c;                    // иначе клиент получает ECONNRESET вместо ответа
    });
    req.on("end", () => (over ? reject(new BodyTooLargeError(limit)) : resolve(data)));
    req.on("error", reject);
  });
}
/** Тело как объект; битый JSON — {}. Больше предела — бросает BodyTooLargeError (читать дальше не нужно, остаток уже слит). */
async function readJsonBody(req, limit) {
  try { return JSON.parse((await readBody(req, limit)) || "{}"); } catch (e) {
    if (e instanceof BodyTooLargeError) throw e;
    return {};
  }
}

function serveApp(res) {
  try {
    const html = fs.readFileSync(APP_HTML);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
    res.end(html);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("dist/index.html не найден — сначала npm run build");
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
function sendFile(res, file, cache) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": cache });
  fs.createReadStream(file).pipe(res);
  return true;
}
function serveStatic(res, pathname) {
  if (!pathname.startsWith("/assets/")) return false;
  const file = path.join(ROOT_DIR, path.normalize(pathname).replace(/^([\\/])+/, ""));
  if (!(file === ASSETS_DIR || file.startsWith(ASSETS_DIR + path.sep))) return false;
  return sendFile(res, file, "no-cache");
}
// Бандлы Vite: dist/static/<имя>-<хеш>.js|css — имя меняется с содержимым,
// поэтому кэш «навсегда». Отдельный префикс /static/, а не /assets/: тот
// целиком отдан каталогу assets/ выше.
function serveBundle(res, pathname) {
  if (!pathname.startsWith("/static/")) return false;
  const file = path.join(DIST_DIR, path.normalize(pathname).replace(/^([\\/])+/, ""));
  if (!file.startsWith(STATIC_DIR + path.sep)) return false;
  return sendFile(res, file, "public, max-age=31536000, immutable");
}

module.exports = { json, withDataAt, BodyTooLargeError, readBody, readJsonBody, serveApp, serveStatic, serveBundle };
