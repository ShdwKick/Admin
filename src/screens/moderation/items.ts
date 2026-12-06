import type { ModerationQueue, QueueItem, QueueType, UserRecord } from "../../lib/types";

/** Подписи разделов и счёт по типам очередей. Порядок разделов на экране — порядок QUEUE_TYPES. */
export const TYPE_INFO: Record<QueueType, { title: string; hint: string; one: string; few: string; many: string; nothing: string }> = {
  "room-uploads": {
    title: "Загрузки в комнату",
    hint: "Фото видно в комнате сразу, проверка постфактум. «Отклонить» удаляет фото.",
    one: "загрузка", few: "загрузки", many: "загрузок",
    nothing: "Загрузок на проверку нет.",
  },
  photos: {
    title: "Заявки на публикацию",
    hint: "Фото, отправленные в общую библиотеку. Решить можно только по ожидающим; удалить и забанить — по любой.",
    one: "заявка", few: "заявки", many: "заявок",
    nothing: "Заявок на публикацию нет.",
  },
  categories: {
    title: "Категории",
    hint: "Разделы библиотеки, которые предложили пользователи.",
    one: "категория", few: "категории", many: "категорий",
    nothing: "Категорий на модерации нет.",
  },
};

/** Строка таблицы: элемент очереди одного сервиса. */
export interface Row {
  /** Устойчивый ключ: сервис|тип|id (плюс номер повтора, если сервис отдал два одинаковых id). */
  key: string;
  type: QueueType;
  serviceId: string;
  /** Пустой, если сервис не прислал id: такой элемент показываем, но действия над ним невозможны. */
  id: string;
  item: QueueItem;
}

/** Поле сервиса как строка: строка или число; всё остальное (в том числе null) — пусто. */
export function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
}

/** Момент времени в мс; 0, пусто и мусор — null («не указано»). */
export function ms(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

export function toRows(queues: ModerationQueue[]): Row[] {
  const seen = new Map<string, number>();
  const rows: Row[] = [];
  for (const q of queues) {
    q.items.forEach((item, i) => {
      if (item === null || typeof item !== "object") return;
      const id = str(item.id);
      const base = `${q.serviceId}|${q.type}|${id || `#${i}`}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      rows.push({ key: n === 0 ? base : `${base}|${n}`, type: q.type, serviceId: q.serviceId, id, item });
    });
  }
  return rows;
}

/**
 * Элементы очереди, которые экран показать не может (не объект): сервер их в число считает
 * (`items.length`), а строки из них не получится, поэтому раздел помечает их отдельно.
 */
export function countUnreadable(queues: ModerationQueue[], type: QueueType, serviceId: string | null): number {
  let n = 0;
  for (const q of queues) {
    if (q.type !== type || (serviceId !== null && q.serviceId !== serviceId)) continue;
    n += q.items.filter(i => i === null || typeof i !== "object").length;
  }
  return n;
}

/** Элемент строки в текущих данных — по ключу строки (id у разных элементов может совпасть). */
export function findItem(queues: ModerationQueue[], row: Row): QueueItem | undefined {
  return toRows(queues).find(r => r.key === row.key)?.item;
}

export function rowTitle(r: Row): string {
  return str(r.type === "categories" ? r.item.name : r.item.title) || "без названия";
}

/**
 * Адрес картинки: домен сервиса + относительный путь. Принимаем только путь от корня
 * («/uploads/…»): абсолютный адрес в данных сервиса вёл бы загрузку картинки на
 * чужой хост. Нет домена или пути — null (рисуем заглушку).
 */
export function imageSrc(baseUrl: string | undefined, imageUrl: unknown): string | null {
  const path = str(imageUrl);
  if (!baseUrl || !path.startsWith("/") || path.startsWith("//")) return null;
  return baseUrl + path;
}

/** Логин по id из /api/users; нет в списке — undefined (показываем id как есть). */
export function loginOf(users: Map<string, UserRecord>, id: string): string | undefined {
  return id ? users.get(id)?.username : undefined;
}
