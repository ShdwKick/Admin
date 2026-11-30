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
  },
  server: { port: 5173 },
});
