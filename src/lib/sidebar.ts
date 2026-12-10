import { useCallback, useState } from "react";

// Как и тема, это настройка самого человека, а не состояние сеанса: свёрнутое меню
// должно пережить закрытие вкладки, поэтому localStorage. (Автообновление логов — в
// sessionStorage, потому что оно намеренно сбрасывается между сеансами.)
const KEY = "admin.sidebar";

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === "collapsed";
  } catch {
    return false;
  }
}

function save(collapsed: boolean): void {
  try {
    localStorage.setItem(KEY, collapsed ? "collapsed" : "expanded");
  } catch { /* без хранилища выбор живёт до перезагрузки */ }
}

/** Свёрнуто ли боковое меню и переключатель. Выбор помнится между визитами. */
export function useSidebarCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(stored);
  const toggle = useCallback(() => {
    save(!collapsed);
    setCollapsed(!collapsed);
  }, [collapsed]);
  return [collapsed, toggle];
}
