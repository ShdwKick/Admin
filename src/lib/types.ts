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
 * Снимок одного сервиса из /api/overview (см. fetchServiceStats в
 * server/services.js). id здесь — строка из SERVICES_JSON: в конфиге может
 * оказаться сервис, которого нет среди ServiceId, поэтому сужать через
 * isServiceId, а не приводить типом.
 */
export interface ServiceSnapshot {
  id: string;
  name: string;
  ok: boolean;
  /** Только при ok: публичный адрес сервиса. */
  baseUrl?: string;
  /** Только при ok: тело /internal/stats сервиса как есть. */
  stats?: unknown;
  /** Только при !ok: почему не ответил. */
  error?: string;
}

/** Запись собственного лога Админки (server/self-log.js). */
export interface SelfLogEntry {
  id: number;
  ts: number;
  level: "info" | "warn" | "error";
  message: string;
  meta: Record<string, unknown> | null;
}

/** GET /api/overview — заодно проверка claim admin: не админу ответ 403. */
export interface Overview {
  services: ServiceSnapshot[];
  self: { logs: SelfLogEntry[] };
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
