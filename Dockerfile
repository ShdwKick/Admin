# Слой сборки: фронт (React + Vite) собирается в dist/. node_modules и
# исходники src/ в рантайм-образ не попадают.
FROM node:24-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.mts tsconfig.json tailwind.config.ts postcss.config.js ./
COPY src/ ./src/
RUN npm run build

# Рантайм-слой: серверная часть по-прежнему без зависимостей.
FROM node:24-alpine

WORKDIR /app

# Копируем только то, что реально нужно в рантайме. Зависимостей нет вовсе —
# как и у остальных сервисов BurningHouse (SQLite — встроенный node:sqlite).
# На смонтированном /app/data (см. docker-compose volumes) теперь два файла:
# health-state.json (как раньше) и metrics.db (см. план «Метрики», server.js
# runHealthCheck) — история /internal/stats по времени, раз в час. Текущие
# цифры «сейчас» (Пульс/детали сервиса) по-прежнему не хранятся — дёргаются
# из /internal/* остальных сервисов на лету.
COPY server.js auth-client.js mailer.js ./
COPY server/ ./server/
COPY assets/ ./assets/
COPY --from=build /app/dist/ ./dist/

RUN set -e; \
    for f in server.js auth-client.js mailer.js dist/index.html; do \
      test -f "$f" || { echo "В образе нет $f — проверьте COPY в Dockerfile"; exit 1; }; \
    done; \
    node --check server.js && node --check auth-client.js && node --check mailer.js; \
    for f in server/*.js server/routes/*.js; do node --check "$f" || exit 1; done

# Страховка от забытого COPY: node --check не ловит отсутствующий файл, и без
# этого образ собрался бы зелёным, а упал уже при старте контейнера. Обходим
# *.js в /app и server/, берём локальные require("./…")
# и проверяем, что каждый резолвится от своего файла — без исполнения кода.
# Заодно: без assets/brand.css сервер на промах по /assets/* отдаёт HTML, а
# не 404, и страница молча теряет фирменный слой; пустой dist/static — то же
# самое для бандла.
RUN node -e ' \
  const fs = require("fs"), path = require("path"), { createRequire } = require("module"); \
  const files = fs.readdirSync(".").filter(f => f.endsWith(".js")); \
  if (fs.existsSync("server")) { \
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { \
      const p = path.join(d, e.name); \
      if (e.isDirectory()) walk(p); else if (e.name.endsWith(".js")) files.push(p); \
    }); \
    walk("server"); \
  } \
  const bad = []; \
  for (const f of files) { \
    const req = createRequire(path.resolve(f)); \
    for (const m of fs.readFileSync(f, "utf8").matchAll(/require\(\s*[\x22\x27](\.{1,2}\/[^\x22\x27]*)[\x22\x27]\s*\)/g)) { \
      try { req.resolve(m[1]); } catch { bad.push(f + ": require(" + m[1] + ") не резолвится"); } \
    } \
  } \
  if (!fs.existsSync("assets/brand.css")) bad.push("нет assets/brand.css"); \
  if (!fs.existsSync("dist/static") || fs.readdirSync("dist/static").length === 0) bad.push("dist/static пуст или отсутствует"); \
  if (bad.length) { console.error("Проверка образа не прошла:\n" + bad.join("\n") + "\nПроверьте COPY в Dockerfile"); process.exit(1); } \
  console.log("Проверка образа: " + files.length + " файлов, require резолвятся"); \
'

# Каталог данных: health-state.json (см. server.js). В контейнере он
# смонтирован томом — см. docker-compose.yml. Создаём и отдаём node:node
# ДО USER node — том создаётся на первом старте от рута и без этого
# mkdirSync в server.js падает EACCES (см. Puzzle/Dockerfile, тот же приём).
RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV HOST=0.0.0.0
ENV PORT=8793
ENV DATA_DIR=/app/data

EXPOSE 8793
VOLUME ["/app/data"]

CMD ["node", "server.js"]
