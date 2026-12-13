import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // assets/ (brand.css, brand.js, favicon, auth-client-browser.js) отдаёт
  // server.js как есть — в граф Vite они не входят, иначе brand.* получили
  // бы хеши в именах. Поэтому в index.html на них root-absolute ссылки.
  publicDir: false,
  build: {
    outDir: "dist",
    // Не "assets": server.js отдаёт /assets/* из каталога assets/ в корне
    // репозитория (serveStatic), хешированные бандлы там не нашлись бы.
    assetsDir: "static",
    // Один чанк ~675 кБ (gzip ~207 кБ) — решение, а не недосмотр: панель внутренняя, один человек, файл лежит под
    // immutable-кэшем и скачивается раз на релиз; разбиение на чанки добавило бы запросов и швов ради выигрыша,
    // которого здесь никто не заметит. Предел поднят выше нынешнего размера, чтобы предупреждение вернулось,
    // если бандл заметно вырастет (скажем, подключат тяжёлую библиотеку), а не висело на каждой сборке.
    chunkSizeWarningLimit: 800,
  },
  server: {
    port: 5173,
    // В dev фронт идёт с :5173, а API живёт в server.js — без прокси /api/*
    // до него не доходит.
    proxy: { "/api": "http://127.0.0.1:8793" },
  },
});
