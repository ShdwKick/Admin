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
}

/** Сервис в ответе /api/pulse. id — строка из SERVICES_JSON: сужать через isServiceId, а не приводить типом. */
export interface PulseService {
  id: string;
  name: string;
  ok: boolean;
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
