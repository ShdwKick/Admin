import { getAuth } from "./auth";

/** 403: токен в порядке, но в нём нет claim admin (или его сняли). Показываем «нет доступа». */
export class ForbiddenError extends Error {
  constructor() {
    super("forbidden");
    this.name = "ForbiddenError";
  }
}

/** 401 или кончившиеся токены: нужен новый вход. */
export class AuthRequiredError extends Error {
  constructor() {
    super("auth required");
    this.name = "AuthRequiredError";
  }
}

/**
 * Любой другой не-2xx ответ. status — настоящий код HTTP: «так задумано»
 * (404/501 на необязательный раздел) от сбоя экран отличает по нему, а не по
 * тексту message, который сервер вправе менять. 401 и 403 сюда не попадают —
 * это AuthRequiredError и ForbiddenError.
 */
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "HttpError";
  }
}

/**
 * fetch к /api/* с токеном (auth.fetch сам обновит протухший и повторит один
 * раз). Ничего не показывает и никуда не уходит: что делать с
 * ForbiddenError/AuthRequiredError, решает экран (в фоновом опросе — usePoll).
 */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  // auth.fetch ставит Authorization: Bearer на любой url. Токен браузера
  // обязан уходить только в свой /api/*: чужой origin (напр. baseUrl сервиса
  // из ServiceSnapshot) или чужой путь — ошибка вызывающего, а не запрос.
  const target = new URL(path, location.origin);
  if (target.origin !== location.origin || !target.pathname.startsWith("/api/")) {
    throw new Error(`api(): путь должен быть своим /api/*, получено «${path}»`);
  }
  let res: Response;
  try {
    // Уходит именно проверенный адрес: относительный «api/x» без ведущего «/»
    // fetch разрешил бы от текущей страницы, а не от корня — «проверяем одно,
    // шлём другое».
    res = await getAuth().fetch(target.pathname + target.search, init);
  } catch (e) {
    // Класс из auth-client-browser.js не экспортируется — узнаём по имени.
    if (e instanceof Error && e.name === "AuthRequiredError") throw new AuthRequiredError();
    throw e;
  }
  if (res.status === 401) throw new AuthRequiredError();
  if (res.status === 403) throw new ForbiddenError();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HttpError(res.status, body.message || `HTTP ${res.status}`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

/**
 * Человеческий текст ошибки для тоста или строки состояния. fetch при обрыве
 * связи бросает TypeError с английским «Failed to fetch» — пользователю он
 * ничего не говорит.
 */
export function errorMessage(e: unknown): string {
  if (e instanceof ForbiddenError) return "нет доступа";
  if (e instanceof AuthRequiredError) return "нужно войти заново";
  if (e instanceof TypeError) return "нет связи с сервером";
  return e instanceof Error ? e.message : String(e);
}
