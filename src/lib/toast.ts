// Тосты: toast(kind, text) можно звать откуда угодно — из обработчика, из
// usePoll, не из React. Рисует их <Toaster /> (components/ui/toaster.tsx),
// смонтированный один раз в main.tsx.

export type ToastKind = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());

/**
 * Показать тост. Исчезает сам (ошибки живут дольше); ошибка читается скринридером сразу.
 *
 * По умолчанию одинаковые не копятся: повтор того же текста, пока первый на экране, ничего не добавляет
 * (так фоновый опрос не плодит стопку). `repeat: true` — для ответа на действие, которое человек запросил
 * руками: старый такой же тост заменяется новым (новый id → он появляется заново и живёт свой срок
 * целиком), так что повторное нажатие заметно, а стопки всё равно нет.
 */
export function toast(kind: ToastKind, text: string, { repeat = false }: { repeat?: boolean } = {}): void {
  const same = (t: ToastItem) => t.kind === kind && t.text === text;
  if (items.some(same)) {
    if (!repeat) return;
    items = items.filter(t => !same(t));
  }
  items = [...items, { id: nextId++, kind, text }];
  emit();
}

export function dismissToast(id: number): void {
  items = items.filter(t => t.id !== id);
  emit();
}

/** Для useSyncExternalStore в <Toaster />. */
export function subscribeToasts(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getToasts(): ToastItem[] {
  return items;
}
