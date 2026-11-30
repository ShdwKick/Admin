import { useCallback, useState } from "react";

export type Theme = "dark" | "light";

// Тот же ключ, что и у прежней админки: в браузере владельца там уже лежит выбор.
const KEY = "admin.theme";

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "light" ? v : null;
  } catch {
    return null;
  }
}

/** Выбор из localStorage, а пока его нет — системная настройка. */
function resolve(): Theme {
  return stored() ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

function save(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch { /* без хранилища тема живёт до перезагрузки */ }
}

/**
 * До первой отрисовки (main.tsx): чтобы тема встала на первом кадре, а не после
 * загрузки. Как и в прежней админке, выбор закрепляется сразу — на первом же
 * заходе системная тема попадает в localStorage.
 */
export function initTheme(): void {
  const theme = resolve();
  document.documentElement.dataset.theme = theme;
  save(theme);
}

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const toggle = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    save(next);
    setTheme(next);
  }, [theme]);
  return [theme, toggle];
}
