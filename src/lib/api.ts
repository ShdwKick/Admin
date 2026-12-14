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
 *
 * ── Правила для экрана, который сам зовёт api() ──
 * Обработчики кликов зовутся без await, поэтому НАРУЖУ из них не бросать
 * (необработанный отказ = тишина). Ловить так:
 *   AuthRequiredError → `login().catch(...)` из lib/auth. Само не случится: «молча
 *                       на вход» делает только usePoll, а не api();
 *   ForbiddenError    → гейт экрана. Образец — PeopleScreen: внешний компонент держит
 *                       `forbidden`, внутренний держит опрос и данные; при 403 он
 *                       размонтируется, и опрос умирает вместе с ним;
 *   HttpError         → `.status` решает, «так задумано» (404/501 → EmptyState
 *                       unsupported) или сбой; по тексту message не судить;
 *   TypeError         → обрыв связи, это НЕ HttpError; errorMessage() называет его
 *                       «нет связи с сервером»; на действии — тост, на первой
 *                       загрузке — EmptyState error;
 *   остальное         → toast("error", `Не получилось: ${errorMessage(e)}`).
 */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  // auth.fetch ставит Authorization: Bearer на любой url. Токен браузера
  // обязан уходить только в свой /api/*: чужой origin (напр. baseUrl сервиса
  // из PulseService) или чужой путь — ошибка вызывающего, а не запрос.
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
 * Init для GET, который человек запросил сам (usePoll передаёт fn признак manual): заголовок
 * Cache-Control: no-cache говорит серверу «читай сервисы заново, кэш на 10 с не годится» (server.js
 * переводит его в fresh для callService; записи моложе 2 с всё равно отдаются из кэша — это порог от
 * зажатой кнопки). Заголовок, а не параметр адреса: параметр менял бы ключ кэша браузера и светился бы в логах.
 * Автоматический тик (manual: false) получает undefined, то есть запрос как обычно.
 */
export const freshInit = (manual: boolean): RequestInit | undefined => (manual ? { headers: { "Cache-Control": "no-cache" } } : undefined);

/**
 * Когда данные в ответе взяты у сервиса (мс) — для подписи «Обновлено». Берётся из поля dataAt, которое
 * кладёт сервер; нет поля (ответ не объект, поле не число) — время сейчас: лучше показать время ответа,
 * чем ничего, и в этом единственном случае подпись снова значит «когда получено».
 *
 * Запасной путь намеренно шумит в разработке. Молча он означал бы, что роут, забывший положить dataAt,
 * возвращает подпись к прежнему вранью — и никто этого не заметит, потому что выглядит она точно так
 * же. Тот же приём, что у стража rowTint в DataTable: в проде ветка вырезается, в разработке кричит.
 */
export function dataAt(res: unknown): number {
  const v = res !== null && typeof res === "object" ? (res as { dataAt?: unknown }).dataAt : undefined;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (import.meta.env.DEV) {
    console.error(
      "dataAt(): в ответе нет числового поля dataAt, подпись «Обновлено» покажет время ответа, а не возраст данных. " +
        "Роут, обслуживающий экран с подписью, обязан его класть — см. withDataAt и oldestAt на сервере. Ответ: ",
      res,
    );
  }
  return Date.now();
}

/**
 * Запрос с JSON-телом: метод, Content-Type и сериализация собираются здесь и больше нигде. Запрос без
 * тела этой обвязки не получает — его пишут `{ method }` напрямую.
 *
 * В типе возврата `body` сужен до строки: загрузка пазла меряет то, что уйдёт на провод
 * (`bodyBytes`), и обязана брать уже собранное тело, а не сериализовать картинку второй раз. Без
 * сужения ей пришлось бы приводить тип руками.
 */
export const jsonInit = (method: string, body: unknown): RequestInit & { body: string } => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const post = (body: unknown): RequestInit & { body: string } => jsonInit("POST", body);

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
