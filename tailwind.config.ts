import type { Config } from "tailwindcss";

// Цвета не хранятся здесь — только ссылки на CSS-переменные из
// src/styles/tokens.css, чтобы тема переключалась одним data-theme.
export default {
  // Vite вставляет свой CSS ВЫШЕ ссылки на assets/brand.css, поэтому при равной
  // специфичности (0,1,0) классы bh-* из brand.css перебивали бы утилиты.
  // Префикс :root даёт утилитам (0,2,0) и перебивает bh-*. Именно :root, а не
  // #app: селектор в important ограничивает утилиты потомками этого селектора,
  // а Radix (диалоги, тосты) рисует через порталы прямо в document.body, вне
  // #app, — там утилиты бы не применялись вовсе. :root охватывает весь документ.
  important: ":root",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        flame: { base: "var(--flame-base)", tip: "var(--flame-tip)" },
        night: { 1: "var(--night-1)", 2: "var(--night-2)" },
        dawn: { 1: "var(--dawn-1)", 2: "var(--dawn-2)" },
        ink: { DEFAULT: "var(--ink)", dim: "var(--ink-dim)" },
        card: { DEFAULT: "var(--card-bg)", border: "var(--card-border)" },
        "accent-text": "var(--accent-text)",
        ok: "var(--ok)",
        warn: "var(--warn)",
        danger: "var(--danger)",
        service: {
          auth: "var(--svc-auth)",
          finance: "var(--svc-finance)",
          movies: "var(--svc-movies)",
          trip: "var(--svc-trip)",
          puzzle: "var(--svc-puzzle)",
        },
      },
    },
  },
} satisfies Config;
