import type { AppConfig } from "./types";

// assets/auth-client-browser.js — классический скрипт из index.html: объявляет
// глобальный createAuthClient и не экспортирует ничего. Файл копируется как
// есть, поэтому тип описан здесь, по тому, что он возвращает.
interface AuthUser {
  id: string;
  username: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}
interface AuthClient {
  login(options?: { prompt?: string }): Promise<void>;
  logout(options?: { redirectTo?: string }): Promise<void>;
  handleRedirect(): Promise<boolean>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  isAuthenticated(): boolean;
  getUser(): AuthUser | null;
  accountUrl(): string;
}
declare function createAuthClient(options: {
  authBase: string;
  clientId: string;
  redirectUri?: string;
  storagePrefix?: string;
}): AuthClient;

/** Куда вернуться после SSO: путь с query, на время ухода лежит в sessionStorage. */
const RETURN_KEY = "admin.returnTo";

let client: AuthClient | null = null;
let starting: Promise<AuthClient> | null = null;

/**
 * Создаёт клиента и разбирает возврат с SSO (?code=…). Один раз на процесс —
 * StrictMode зовёт эффекты дважды, а код одноразовый.
 */
export function initAuth(): Promise<AuthClient> {
  starting ??= (async () => {
    // Единственный сырой fetch во фронте, и обойти его нельзя: api() зовёт getAuth(), а клиент создаётся как раз
    // из этого конфига — курицы и яйца. Токен тут не нужен и не отправляется, адрес свой (тот же origin).
    const res = await fetch("/api/config");
    if (!res.ok) throw new Error(`/api/config: HTTP ${res.status}`);
    const cfg: AppConfig = await res.json();
    const c = createAuthClient({
      authBase: cfg.authBase,
      clientId: cfg.clientId,
      // Ровно это зарегистрировано в Auth. Клиент по умолчанию взял бы
      // origin + pathname, и вход с глубокого URL ушёл бы с чужим redirect_uri.
      redirectUri: location.origin + "/",
      storagePrefix: "admin",
    });
    await c.handleRedirect();
    client = c;
    return c;
  })();
  // Неудачный старт не должен залипать: «Повторить» обязано сходить за конфигом заново.
  starting.catch(() => { starting = null; });
  return starting;
}

export function getAuth(): AuthClient {
  if (!client) throw new Error("auth: initAuth() ещё не завершился");
  return client;
}

/** Только свой путь: «//host», «/\\host» (в URL со схемой \\ равен /) и «http:…» дали бы открытый редирект. */
function isOwnPath(to: string | null): to is string {
  if (!to || !to.startsWith("/") || to.includes("\\")) return false;
  try {
    return new URL(to, location.origin).origin === location.origin;
  } catch {
    return false;
  }
}

let taken: { to: string | null } | null = null;

/**
 * Путь, с которого уходили на SSO; null, если уходили не отсюда. Ключ
 * удаляется при первом чтении, а ответ запоминается на загрузку страницы:
 * StrictMode зовёт эффект дважды, и второй вызов не должен получить null.
 */
export function takeReturnTo(): string | null {
  if (!taken) {
    let to: string | null = null;
    try {
      to = sessionStorage.getItem(RETURN_KEY);
      sessionStorage.removeItem(RETURN_KEY);
    } catch { /* sessionStorage недоступен — вернёмся на корень */ }
    taken = { to: isOwnPath(to) ? to : null };
  }
  return taken.to;
}

let loginInFlight: Promise<void> | null = null;
// Возврат кнопкой «назад» из bfcache оживляет страницу с застрявшим «вход идёт».
window.addEventListener("pageshow", e => { if (e.persisted) loginInFlight = null; });

/**
 * Уходит на SSO, запомнив текущий экран. Идемпотентен: пока один вход в
 * полёте, повторные вызовы получают тот же промис. Иначе действие и тик
 * опроса, одновременно получившие 401, писали бы в sessionStorage разные
 * verifier/state и делали бы по очереди переход — возврат с SSO давал бы
 * несовпадение state, то есть «вход не работает». При сбое (бросил клиент)
 * защита снимается, и можно пробовать снова.
 */
export function login(): Promise<void> {
  loginInFlight ??= (async () => {
    try {
      sessionStorage.setItem(RETURN_KEY, location.pathname + location.search);
    } catch { /* без ключа вернёмся на корень — не страшно */ }
    await getAuth().login();
  })().catch(e => {
    loginInFlight = null;
    throw e;
  });
  return loginInFlight;
}

/** Выход: токены чистятся, Auth разлогинивает и возвращает на корень (он зарегистрирован). */
export function logout(): Promise<void> {
  return getAuth().logout({ redirectTo: location.origin + "/" });
}

export function currentUser(): AuthUser | null {
  return client ? client.getUser() : null;
}

export function accountUrl(): string {
  return getAuth().accountUrl();
}
