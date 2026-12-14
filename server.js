#!/usr/bin/env node
/**
 * Админка — одно место, где смотреть аналитику и логи остальных сервисов
 * BurningHouse и управлять ролью админа.
 *
 * Чистый Node.js, без внешних зависимостей (SQLite — встроенный node:sqlite,
 * как и у остальных сервисов, отдельного пакета не требует). Текущие цифры
 * при каждом обращении дёргает /internal/* у настроенных сервисов и отдаёт
 * фронту, не храня — но с правки «Метрики» ещё и складывает эти же снимки
 * раз в час в свою маленькую SQLite (см. metrics.db, DB_PATH ниже), чтобы
 * рисовать графики по времени, а не только «сейчас». Это первая настоящая
 * база у Admin — раньше на диске лежал только health-state.json (см. ниже),
 * теперь рядом, в том же DATA_DIR/volume. Входит через общий auth так же,
 * как остальные сервисы (SSO), но пускает внутрь, только если в токене есть
 * claim admin — его проставляет Auth пользователю через `node server.js
 * make-admin`.
 *
 * Вызовы к другим сервисам (/internal/stats, /internal/logs, /internal/users…)
 * — это НЕ тот SSO-токен браузера, а отдельный server-to-server секрет
 * ADMIN_INTERNAL_KEY (см. admin-internal.js в каждом из них): токен браузера
 * подписан на аудиторию "admin" и другие сервисы его не примут, а гонять
 * пользователя через /authorize каждого сервиса по очереди было бы нелепо.
 *
 * Запуск: node server.js
 *
 * Переменные окружения:
 *   PORT            (по умолчанию 8793)
 *   HOST            (по умолчанию 127.0.0.1)
 *   AUTH_ISSUER     ОБЯЗАТЕЛЬНО — адрес auth-сервиса
 *   AUTH_CLIENT_ID  (по умолчанию admin)
 *   AUTH_BASE       (по умолчанию = AUTH_ISSUER)
 *   AUTH_JWKS_URL   (по умолчанию AUTH_ISSUER + /.well-known/jwks.json)
 *   AUTH_CLOCK_SKEW (по умолчанию 30)
 *   ADMIN_INTERNAL_KEY  ОБЯЗАТЕЛЬНО — общий секрет с /internal/* остальных сервисов
 *   SERVICES_JSON   ОБЯЗАТЕЛЬНО — какие сервисы показывать, JSON-массив:
 *     [{"id":"auth","name":"Вход","baseUrl":"https://auth.burninghouse.ru"}, …]
 *     Один из элементов должен иметь id "auth" — через него идёт управление
 *     пользователями (список, роль админа, блокировка, разлогин).
 *   PEXELS_API_KEY  необязательно — быстрое наполнение библиотеки Puzzle
 *     готовыми фото с pexels.com (вкладка «Импорт» на странице Puzzle).
 *     Без него вкладка отвечает 503, остальной Admin работает как обычно.
 *     Ключ живёт только тут: сама загрузка в Puzzle идёт через уже
 *     существующий POST /api/services/:id/puzzles (см. ниже), Puzzle про
 *     Pexels вообще не знает.
 *
 * Health-check по расписанию (см. runHealthCheck ниже) — раз в
 * HEALTH_CHECK_INTERVAL_MS дёргает /internal/stats у каждого сервиса из
 * SERVICES_JSON (та же проверка, что у /api/overview) и, если хоть один не
 * ответил, шлёт письмо всем админам (см. Auth /internal/users, поле admin).
 * Пока все живы — писем нет вовсе. Тот же самый вызов заодно кормит метрики
 * (см. ниже) — снимок стата уже в руках, лишний HTTP-запрос к сервису ради
 * истории не нужен.
 *
 *   DATA_DIR         (по умолчанию ./data) — health-state.json (флаг
 *     «проблема известна, чинится» и последний результат проверки) и
 *     metrics.db (см. план «Метрики» — история /internal/stats по времени,
 *     раз в час, retention METRICS_RETENTION_DAYS). Всё, что переживает
 *     рестарт/редеплой — остального Admin по-прежнему не хранит.
 *   METRICS_RETENTION_DAYS (по умолчанию 180) — старше этого снимки метрик
 *     удаляются при каждой записи новых (см. runHealthCheck).
 *   HEALTH_CHECK_INTERVAL_MS (по умолчанию 3600000 = 1 час)
 *   RESEND_API_KEY, MAIL_FROM — см. mailer.js. Без RESEND_API_KEY письма
 *     просто логируются, health-check при этом всё равно считается и
 *     хранится — только реальная отправка выключена.
 *   PUBLIC_URL       необязательно, напр. https://admin.burninghouse.ru —
 *     ссылка на «Пульс» (`/pulse`) внутри письма. Без него письмо просто без ссылки.

 *
 * Раскладка: server.js — только точка входа (сервер, ctx, порядок роутов).
 * Остальное лежит в server/: http.js (транспорт и отдача фронта), auth.js
 * (SSO-токен браузера), services.js (реестр сервисов, вызовы /internal/* с
 * кэшем GET на 10 секунд), self-log.js, health-check.js, metrics-db.js и
 * routes/*.js — по модулю на группу ручек, каждый экспортирует
 * handle(req, res, ctx) → Promise<boolean> (true — маршрут обработан).

 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const { json, BodyTooLargeError, serveApp, serveStatic, serveBundle } = require("./server/http");
const auth = require("./server/auth");
const { getServices, getAuthService, callService, callServiceAged, freshCalls, fetchServiceStats, relayModerationNotification, ADMIN_INTERNAL_KEY } = require("./server/services");
const { logSelf, recent } = require("./server/self-log");
const { openMetricsDb } = require("./server/metrics-db");
const { createHealthCheck } = require("./server/health-check");

const PORT = parseInt(process.env.PORT || "8793", 10);
const HOST = process.env.HOST || "127.0.0.1";

const PEXELS_API_KEY = process.env.PEXELS_API_KEY || "";
if (!PEXELS_API_KEY) console.warn("PEXELS_API_KEY не задан — вкладка «Импорт» у Puzzle отвечает 503.");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const HEALTH_CHECK_INTERVAL_MS = parseInt(process.env.HEALTH_CHECK_INTERVAL_MS || String(60 * 60 * 1000), 10);
const METRICS_RETENTION_DAYS = parseInt(process.env.METRICS_RETENTION_DAYS || "180", 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
fs.mkdirSync(DATA_DIR, { recursive: true });

const metricsDb = openMetricsDb(DATA_DIR);

if (!auth.AUTH_ISSUER) {
  console.error("Не задан AUTH_ISSUER — без него нечем проверять токены. Укажите адрес auth-сервиса, напр. AUTH_ISSUER=https://auth.burninghouse.ru");
  process.exit(1);
}
if (!ADMIN_INTERNAL_KEY) {
  console.error("Не задан ADMIN_INTERNAL_KEY — Admin не сможет ходить в /internal/* остальных сервисов. То же значение должно быть прописано и у них.");
  process.exit(1);
}
// Ключ уходит в HTTP-заголовок X-Admin-Key (см. callService в server/services.js), а заголовки —
// это ASCII/Latin1. Кириллица или любой юникод там технически невалидны и
// роняют fetch с нечитаемой ошибкой "Cannot convert argument to a ByteString…"
// на КАЖДЫЙ запрос, а не один раз при старте — проверяем сразу, чтобы не гадать.
if (!/^[\x21-\x7e]+$/.test(ADMIN_INTERNAL_KEY)) {
  console.error("ADMIN_INTERNAL_KEY должен состоять из ASCII-символов без пробелов (это значение HTTP-заголовка). Похоже, в переменной остался плейсхолдер или скопировался юникод. Сгенерировать: openssl rand -hex 32");
  process.exit(1);
}

const SERVICES = getServices();
if (!SERVICES.length) console.error("[!] SERVICES_JSON пуст — «Пульсу» и логам показывать нечего.");
// "admin" — serviceId собственного лога админки в /api/logs и /api/pulse. Сервис с таким
// же id смешался бы с ним в одной ленте. Не падаем: панель при этом работает целиком, двусмысленна
// только лента логов — logs.js исключает такой сервис из веера логов и показывает его в failed.
if (SERVICES.some(s => s.id === "admin")) {
  console.error('В SERVICES_JSON есть сервис с id "admin" — этот id занят собственным логом Admin в сводных ручках. Переименуйте сервис.');
}
const AUTH_SERVICE = getAuthService();
if (!AUTH_SERVICE) console.error("[!] В SERVICES_JSON нет сервиса с id \"auth\" — управление пользователями работать не будет.");

auth.init();

const health = createHealthCheck({
  dataDir: DATA_DIR,
  metricsDb,
  intervalMs: HEALTH_CHECK_INTERVAL_MS,
  retentionDays: METRICS_RETENTION_DAYS,
  publicUrl: PUBLIC_URL,
});
health.schedule();

// Всё, что роуты раньше брали из замыкания server.js. Один общий объект на
// процесс; на каждый запрос поверх него добавляются url, path, method, admin
// (см. ниже). Роуты берут из ctx только то, что им нужно.
const baseCtx = {
  services: SERVICES,                 // Service[] из SERVICES_JSON
  authService: AUTH_SERVICE,          // сервис с id "auth" или null
  callService,                        // (service, path, init?) → данные; GET кэшируется на 10 с
  callServiceAged,                    // то же → { data, fetchedAt }: когда данные взяты у сервиса (для подписи «Обновлено»)
  fetchServiceStats,                  // (service) → {id, name, ok, …, fetchedAt при ok}
  relayModerationNotification,        // (service, data) — релей уведомлений в Auth
  logSelf,                            // (level, message, meta?)
  recent,                             // (limit) → последние записи своего лога
  metricsDb: { metricsSnapshotsSince: metricsDb.metricsSnapshotsSince },  // только чтение: снимки пишет health-check
  health: { state: health.state, run: health.run, save: health.save },    // без schedule: таймер заводит только server.js
  pexelsApiKey: PEXELS_API_KEY,
};

// Порядок значения не имеет: у каждого роута свои якорные регулярки, пересечений
// по (путь, метод) нет. Ни один не обработал — ниже общий 404.
const routes = [
  require("./server/routes/overview"),
  require("./server/routes/health"),
  require("./server/routes/metrics"),
  require("./server/routes/logs"),
  require("./server/routes/movies"),
  require("./server/routes/puzzle"),
  require("./server/routes/pexels"),
  require("./server/routes/moderation"),
  require("./server/routes/users"),
];

// ---------- сервер ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const method = req.method;

  try {
    if (p === "/api/health") return json(res, 200, { ok: true });
    if (p === "/api/config") return json(res, 200, { authBase: auth.AUTH_BASE, clientId: auth.AUTH_CLIENT_ID });

    // Админка — не для поисковиков (см. meta robots в index.html и тот же
    // приём у Movies/server.js): дублируем запрет для краулеров, которые
    // robots.txt уважают, но meta-тег на странице не читают.
    if (p === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("User-agent: *\nDisallow: /\n");
    }

    if (p.startsWith("/api/")) {
      const admin = await auth.requireAdmin(req);
      if (!admin) return json(res, 403, { error: "forbidden", message: "Доступ только для админов BurningHouse" });

      // «Обновить» шлёт Cache-Control: no-cache (см. api.ts): все чтения сервисов этого запроса обходят
      // кэш (кроме записей моложе порога, см. fresh в services.js). Роутам про заголовок знать не нужно.
      const fresh = /(^|,)\s*no-cache\s*(,|$)/i.test(req.headers["cache-control"] || "");
      const ctx = { ...baseCtx, ...(fresh ? freshCalls : {}), url, path: p, method, admin };
      for (const route of routes) {
        // writableEnded: роут мог ответить сам (writeHead/end) и забыть вернуть true.
        if (await route.handle(req, res, ctx) || res.writableEnded) return;
      }
      return json(res, 404, { error: "not_found" });
    }

    if (method === "GET") {
      if (p !== "/" && (serveStatic(res, p) || serveBundle(res, p))) return;
      // Промах по /static/* — это устаревший или несуществующий бандл, а не
      // страница SPA: 404, иначе браузер получит index.html и пожалуется на MIME.
      if (p.startsWith("/static/")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not found");
      }
      return serveApp(res); // SPA — маршрутизация на фронте
    }
    res.writeHead(405); res.end();
  } catch (e) {
    // Роут не поймал переполнение тела сам — всё равно честный 413, а не 500.
    if (e instanceof BodyTooLargeError && !res.headersSent) return json(res, 413, { error: "too_large" });
    console.error("Необработанная ошибка:", e);
    logSelf("error", "Необработанная ошибка", { path: p, method, message: e.message });
    if (!res.headersSent) return json(res, 500, { error: "server_error" });
    res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Админка: http://${HOST}:${PORT}`);
  console.log(`Авторизация: ${auth.AUTH_BASE} (клиент «${auth.AUTH_CLIENT_ID}»)`);
  console.log(`Сервисы: ${SERVICES.map(s => s.id).join(", ") || "(не заданы)"}`);
});
