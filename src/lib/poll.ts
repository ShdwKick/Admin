import { useCallback, useEffect, useRef } from "react";
import { AuthRequiredError } from "./api";
import { login } from "./auth";

interface PollOptions {
  /** Первый вызов сразу при монтировании. false — первый раз через intervalMs
   *  (когда данные для первого кадра экран уже получил сам). */
  immediate?: boolean;
}

/**
 * Единственное место во всём фронте, где что-то опрашивается по таймеру.
 *
 * Стоит, пока экран смонтирован и вкладка видна; со скрытой вкладки опрос
 * снимается, а при возврате делает вызов сразу и идёт дальше.
 *
 * Возвращает refresh() — обновление по требованию (кнопка «Обновить»). Оно идёт
 * через ту же защиту от наслоения, что и тик: пока предыдущий вызов fn не
 * кончился, новый не стартует, а refresh() ждёт уже летящий. Не звать fn
 * напрямую — наслоение защита не поймает.
 *
 * AuthRequiredError здесь глотается: токены кончились, показывать ошибку
 * незачем — молча уходим на повторный вход (текущий экран запоминается и
 * восстанавливается после возврата). Остальные ошибки fn обрабатывает сама;
 * что вылетело наружу — в консоль, таймер при этом не останавливается.
 */
export function usePoll(
  fn: () => Promise<void> | void,
  intervalMs: number,
  { immediate = true }: PollOptions = {},
): () => Promise<void> {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const tickRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let inflight: Promise<void> | null = null;
    let stopped = false;

    const run = async () => {
      try {
        await fnRef.current();
      } catch (e) {
        if (e instanceof AuthRequiredError) {
          stopped = true;
          stop();
          void login();
        } else {
          console.error("poll:", e);
        }
      }
    };
    const tick = (): Promise<void> => {
      if (stopped) return Promise.resolve();
      inflight ??= run().finally(() => { inflight = null; });
      return inflight;
    };
    tickRef.current = tick;

    const start = () => {
      stop();
      timer = setInterval(() => void tick(), intervalMs);
    };
    function stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    }
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else if (!stopped) {
        void tick();
        start();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) {
      if (immediate) void tick();
      start();
    }
    return () => {
      stopped = true;
      stop();
      tickRef.current = async () => {};
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, immediate]);

  return useCallback(() => tickRef.current(), []);
}
