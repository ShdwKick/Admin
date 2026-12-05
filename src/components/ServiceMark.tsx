import { isServiceId, type ServiceId } from "../lib/types";

// Контур пламени знака семьи (общий с локапом): здесь он залит цветом сервиса, а не градиентом сирени.
export const FLAME_PATH =
  "M12 1.2C13.6 5 16.4 6.6 18.2 9.4C21.4 14.4 18.6 22.4 12 22.4C5.4 22.4 2.6 14.4 5.8 9.4C7.2 7.2 9.2 6 10.2 3.4C10.9 5.6 11.4 6.6 12 7.4C12.4 5.6 12.3 3.4 12 1.2ZM12 9.8 7.4 13.6V19.2H16.6V13.6Z";

/** Знак сервиса в его цвете (--svc-<id>). Размер — от шрифта родителя: 1.25em. */
export function ServiceMark({ id, className = "" }: { id: ServiceId; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`h-[1.25em] w-[1.25em] flex-none ${className}`}
      style={{ fill: `var(--svc-${id})` }}
    >
      <path fillRule="evenodd" d={FLAME_PATH} />
    </svg>
  );
}

/**
 * Знак сервиса по произвольному id из SERVICES_JSON: у незнакомого (нет среди пяти
 * семейных) — пустое место того же размера, чтобы строки не ехали. inline-block:
 * у обычного span размеры игнорируются (в отличие от svg).
 */
export function ServiceMarkSlot({ id }: { id: string }) {
  return isServiceId(id) ? <ServiceMark id={id} /> : <span aria-hidden="true" className="inline-block h-[1.25em] w-[1.25em] flex-none" />;
}
