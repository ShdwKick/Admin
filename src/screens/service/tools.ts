import { isServiceId, type ServiceId } from "../../lib/types";

/** Инструмент на странице сервиса; значение — вторая часть адреса: /services/<id>/<ToolId>. */
export type ToolId = "rooms" | "library" | "import" | "moderation" | "feedback" | "logs";

/** Порядок вкладок на странице сервиса (слева направо). Новый инструмент — сюда, в TOOL_LABEL и в registry.tsx. */
export const TOOL_ORDER: ToolId[] = ["rooms", "library", "import", "moderation", "feedback", "logs"];

export const TOOL_LABEL: Record<ToolId, string> = {
  rooms: "Комнаты",
  library: "Библиотека",
  import: "Импорт",
  moderation: "Модерация",
  feedback: "Обратная связь",
  logs: "Логи",
};

/** Инструменты, которые есть у любого сервиса и в TOOLS не перечисляются: комнаты (есть ли они на самом деле — решает ответ сервиса, а не список) и логи. */
const EVERYWHERE: readonly ToolId[] = ["rooms", "logs"];

/**
 * ЕДИНСТВЕННОЕ место, где решается «какие инструменты у какого сервиса» по его id. Здесь только те, что
 * включаются по id (rooms и logs есть у всех и сюда не пишутся). Задачи 11–14 дописывают сюда свои
 * строки и больше нигде условий по id не заводят. Это те же правила, что были на вкладках старого
 * экрана: библиотека — Movies и Puzzle; импорт, модерация и обратная связь — только Puzzle.
 */
export const TOOLS: Record<ServiceId, ToolId[]> = {
  auth: [],
  finance: [],
  movies: ["library"],
  trip: [],
  puzzle: ["library", "import", "moderation", "feedback"],
};

/** Вкладки сервиса по порядку. Сервис не из пяти семейных (id из SERVICES_JSON) получает только общие. */
export function toolsOf(id: string): ToolId[] {
  const own = isServiceId(id) ? TOOLS[id] : [];
  return TOOL_ORDER.filter(t => EVERYWHERE.includes(t) || own.includes(t));
}

export function isToolId(v: string): v is ToolId {
  return (TOOL_ORDER as readonly string[]).includes(v);
}

/** Подробности комнаты по клику на строку отдаёт только Puzzle (это знание по id, как и в старом экране; сам список комнат — по ответу сервиса). */
export function hasRoomDetail(id: string): boolean {
  return id === "puzzle";
}

/** Сервис, с которым работает инструмент. Берётся из пульса (он есть у любого сервиса, и лежащего тоже). */
export interface ToolService {
  id: string;
  name: string;
  /** Публичный адрес сервиса без «/» в конце; пустая строка, если не задан (тогда картинок не будет). */
  baseUrl: string;
  /** Отвечает ли сервис по последнему известному ответу. */
  ok: boolean;
}

/** Что получает инструмент от страницы сервиса. Остальное (права, пульс) — через usePulse(). */
export interface ToolProps {
  service: ToolService;
  /**
   * Инструмент зовёт это ПОСЛЕ действия, которое меняет статистику сервиса (одобрил/отклонил/удалил/
   * импортировал): страница перезапрашивает /stats, и бейдж «Модерация» на вкладке и плитки обновляются.
   * Без этого число осталось бы прежним: usePulse().adjustPending двигает только сводную сумму по всем
   * сервисам, к числу этого сервиса оно отношения не имеет. Таймера, как у старой панели, нет — только
   * обновление по действию. Свой запрос /stats инструменту заводить не нужно. Не отклоняется, ждать не обязательно.
   */
  onStatsChanged?: () => void;
}
