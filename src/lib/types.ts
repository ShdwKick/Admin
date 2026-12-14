// Типы ответов /api/* и идентификаторы сервисов. Сюда же дописывают
// следующие задачи — по мере появления экранов и ручек.

/** Пять сервисов семьи; цвет знака у каждого свой (см. --svc-* в tokens.css). */
export const SERVICE_IDS = ["auth", "finance", "movies", "trip", "puzzle"] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

export function isServiceId(id: string): id is ServiceId {
  return (SERVICE_IDS as readonly string[]).includes(id);
}

/** GET /api/config — единственная ручка без проверки токена. */
export interface AppConfig {
  authBase: string;
  clientId: string;
}

/**
 * Запись сводного лога (GET /api/logs): строка лога сервиса или собственного лога
 * Админки (serviceId "admin"). Сервер нормализует: нет уровня → "info", нет meta →
 * null, нечисловой ts → 0. Уровень остаётся строкой: сервис вправе отдать и свой («debug»).
 */
export interface LogEntry {
  ts: number;
  level: string;
  message: string;
  meta: unknown;
  serviceId: string;
}

/** Источник, чьих записей в сводном логе нет (отказ, таймаут, неверная форма ответа, коллизия id «admin»). */
export interface LogFailure {
  serviceId: string;
  error: string;
}

/** GET /api/logs — записи по убыванию ts; отказ сервиса приходит в failed, ответ при этом 200. */
export interface LogsResponse {
  entries: LogEntry[];
  failed: LogFailure[];
  /** Самый старый из моментов, когда взяты логи сервисов: «данные не новее чем» (см. dataAt() в lib/api). */
  dataAt?: number;
}

/** Сервис в ответе /api/pulse. id — строка из SERVICES_JSON: сужать через isServiceId, а не приводить типом. */
export interface PulseService {
  id: string;
  name: string;
  ok: boolean;
  /** Публичный домен сервиса без хвостового «/» (пустая строка, если не задан): из него строится <img src> для относительных /uploads/*. */
  baseUrl: string;
  /** Только при !ok: почему не ответил. */
  error?: string;
}

/** Запись ленты /api/pulse: строка лога сервиса (до 20 за последние 24 часа, новее — первыми). */
export interface FeedEntry {
  ts: number;
  serviceId: string;
  /** Уровень записи лога в нижнем регистре: error / warn / info. */
  kind: string;
  text: string;
}

/** Состояние health-check (то же отдают GET /api/health-check и поле health пульса). */
export interface HealthState {
  acknowledged: boolean;
  acknowledgedBy: string | null;
  acknowledgedAt: number | null;
  lastCheckAt: number | null;
  lastResults: { id: string; name: string; ok: boolean; error: string | null }[];
  lastAlertSentAt: number | null;
}

/** Отказ части пульса: сервис мог ответить по статистике (ok: true), а логи или модерация — нет. */
export interface PulseFailure {
  serviceId: string;
  error: string;
  part: "logs" | "moderation";
}

/**
 * GET /api/pulse — заодно проверка claim admin (не админу 403) и источник
 * меню: services[].id/name/ok и totals.pendingModeration. Его опрашивает
 * оболочка (Shell), экраны читают через usePulse().
 */
export interface Pulse {
  services: PulseService[];
  totals: {
    servicesOk: number;
    servicesTotal: number;
    /** Занижено, если очередь части сервисов не ответила (см. failed). */
    pendingModeration: number;
    /** Нижняя оценка за 24 часа; занижена при отказе логов. */
    errorsLast24h: number;
    /** null — Auth не ответил или поля нет. Остальные поля всегда числа. */
    users: number | null;
  };
  feed: FeedEntry[];
  health: HealthState;
  failed: PulseFailure[];
  /** Самый старый из моментов, когда взяты статистика, логи и очереди: «данные не новее чем». */
  dataAt?: number;
}

/** Аккаунт из GET /api/users (Auth /internal/users). Время — мс; null — «никогда». */
export interface UserRecord {
  id: string;
  username: string;
  email: string | null;
  createdAt: number | null;
  disabled: boolean;
  admin: boolean;
  lastSeen: number | null;
}

// ───────────────────────── Модерация ─────────────────────────

/**
 * Три очереди, которые сервис может вести (порядок разделов на экране). Список дублирует
 * QUEUE_TYPES в server/aggregate.js: появится четвёртый тип — править оба места, иначе меню
 * его посчитает, а экран молча отфильтрует.
 */
export const QUEUE_TYPES = ["room-uploads", "photos", "categories"] as const;
export type QueueType = (typeof QUEUE_TYPES)[number];

/**
 * Элемент очереди — ответ сервиса как есть, формы у нас нет: поля может не быть,
 * а у чужого сервиса и иметь другой тип. Поэтому всё необязательно и читается через
 * проверку типа (см. screens/moderation/items.ts).
 */
export interface QueueItem {
  id?: unknown;
  title?: unknown;
  imageUrl?: unknown;
  ownerUserId?: unknown;
  uploadDevice?: unknown;
  roomId?: unknown;
  roomTitle?: unknown;
  createdAt?: unknown;
  consentAt?: unknown;
  /** Фото: заявка на публикацию (pending / rejected). */
  moderationStatus?: unknown;
  moderationReason?: unknown;
  categoryId?: unknown;
  categoryName?: unknown;
  /** pending — автор предложил свою категорию, она ещё ждёт одобрения. */
  categoryStatus?: unknown;
  notForKids?: unknown;
  /** Категория. */
  name?: unknown;
  slug?: unknown;
  createdBy?: unknown;
}

/** Очередь одного типа у одного сервиса: есть у каждого сервиса, ответившего 200 (items может быть пустым). */
export interface ModerationQueue {
  type: QueueType;
  serviceId: string;
  items: QueueItem[];
}

/** Одна и та же ошибка по нескольким типам схлопнута в запись: types — каких именно очередей она касается. */
export interface ModerationFailure {
  serviceId: string;
  error: string;
  types: string[];
}

/**
 * GET /api/moderation. Сервис, ответивший 404 («такой очереди у меня нет»), не
 * попадает ни в queues, ни в failed: «нет очереди» узнаётся по отсутствию. Список
 * сервисов здесь не приходит — он в /api/pulse.
 */
export interface ModerationResponse {
  queues: ModerationQueue[];
  failed: ModerationFailure[];
  /** Самый старый из моментов, когда взяты очереди сервисов: «данные не новее чем». */
  dataAt?: number;
}

// ───────────────────────── Страница сервиса ─────────────────────────

/**
 * GET /api/services/:id/stats. Лежащий сервис — НЕ ошибка HTTP: ответ 200 с ok:false и текстом
 * причины. baseUrl и stats есть только при ok:true; адрес сервиса для картинок на лежащем сервисе
 * берётся из пульса (PulseService.baseUrl приходит всегда).
 */
export type ServiceStatsResponse =
  | { id: string; name: string; ok: true; baseUrl: string; stats: Record<string, unknown>; dataAt?: number }
  | { id: string; name: string; ok: false; error: string; dataAt?: number };

/**
 * Комната из GET /api/services/:id/rooms ({ rooms: Room[] }) — ответ сервиса как есть, формы у нас
 * нет: поля читаются через проверку типа (screens/service/RoomsTool.tsx). Сервис, у которого нет
 * /internal/rooms, даёт 404 (не 502): «такого нет», а не сбой.
 */
export interface Room {
  id?: unknown;
  title?: unknown;
  destination?: unknown;
  status?: unknown;
  membersCount?: unknown;
  placesCount?: unknown;
  joinCode?: unknown;
  createdAt?: unknown;
}

/** GET /api/services/:id/rooms/:roomId (пока только Puzzle). Все поля — как отдал сервис. */
export interface RoomDetail {
  room?: { joinCode?: unknown; createdAt?: unknown };
  members?: { name?: unknown; username?: unknown; userId?: unknown; role?: unknown; joinedAt?: unknown }[];
  sessions?: { imageUrl?: unknown; title?: unknown; piecesPlaced?: unknown; piecesTotal?: unknown; completedAt?: unknown; startedAt?: unknown }[];
  addedPuzzles?: { imageUrl?: unknown; title?: unknown; addedAt?: unknown }[];
}

/**
 * Данные с подписью «Обновлено»: at — мс, когда они взяты у сервиса, а не когда мы их запросили
 * (ответ несёт это в dataAt, читать через dataAt() из lib/api). Поле живёт только здесь: экран с кнопкой
 * «Обновить» оборачивает свои данные в Stamped<…>, и подпись берёт at.
 */
export type Stamped<T extends object> = T & { at: number };

/** Вариант «сервис этого не умеет» (404/501 на необязательный раздел): подставляют вторым параметром LoadState только экраны, у которых он есть. */
export type Unsupported = { kind: "unsupported" };

/**
 * Состояние экрана, который грузит данные: загрузка, ошибка с текстом и «готово» с полезной нагрузкой
 * T (поля кладутся рядом с kind: «ok»). Без второго параметра ветки unsupported нет.
 */
export type LoadState<T extends object, U extends Unsupported = never> = { kind: "loading" } | { kind: "error"; text: string } | ({ kind: "ok" } & T) | U;
