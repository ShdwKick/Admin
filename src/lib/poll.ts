import { useCallback, useEffect, useRef } from "react";
import { AuthRequiredError, errorMessage } from "./api";
import { login } from "./auth";
import { toast } from "./toast";

interface PollOptions {
  /** Первый вызов сразу при монтировании — ОДИН РАЗ за жизнь компонента: смена `auto` или `intervalMs` на лету
   *  пересоздаёт эффект, но немедленный вызов при этом не повторяется (ref-страж `startedRef` переживает
   *  пересоздание). false — первый раз через intervalMs (когда данные для первого кадра экран уже получил сам). */
  immediate?: boolean;
  /** false — таймера и слежения за видимостью вкладки нет, живёт только refresh()
   *  (экран с переключателем «Автообновление»). По умолчанию true. При false `immediate` от видимости
   *  вкладки НЕ зависит: первый вызов идёт и на скрытой вкладке — слушателя нет, второго шанса не будет. */
  auto?: boolean;
}

/**
 * Единственное место во всём фронте, где что-то опрашивается по таймеру.
 *
 * Стоит, пока экран смонтирован и вкладка видна; со скрытой вкладки опрос
 * снимается, а при возврате делает вызов сразу и идёт дальше.
 *
 * ── Контракт фоновых ошибок (для всех экранов; решено один раз здесь) ──
 *
 * Кто показывает, что фоновое обновление не удалось: usePoll, и только он.
 * Экран отдельно ничего не ловит и не тостит ради «фонового» сбоя.
 *
 *  1. fn бросает — значит обновление не удалось. usePoll пишет в консоль и
 *     показывает тост «Не удалось обновить данные: …». Таймер идёт дальше, на
 *     экране остаются прошлые данные.
 *  2. Подряд идущие сбои тостят один раз: серия начинается с первого сбоя и
 *     кончается первым успехом. Иначе при упавшем сервисе раз в N секунд
 *     всплывал бы один и тот же тост.
 *  3. Ошибку, которую экран рисует сам (например, EmptyState kind="error"
 *     вместо ещё не загруженного списка), fn ловит у себя и НЕ пробрасывает —
 *     иначе пользователь получит и плашку, и тост.
 *  4. AuthRequiredError тоста не даёт никогда: токены кончились, usePoll молча
 *     останавливается и уходит в login() (экран запоминается и восстанавливается
 *     после возврата; если сам вход не удался — тост «Не удалось перейти ко входу»).
 *     Это работает ТОЛЬКО внутри usePoll: экран, который сам зовёт api() на
 *     действии, обязан поймать AuthRequiredError и позвать login() сам (см. api.ts). ForbiddenError, если fn её не поймала, — обычный сбой
 *     с текстом «нет доступа»; гейт «нет доступа» по ней показывает только Shell.
 *
 * refresh(manual) — обновление по требованию (аргумент и его смысл — в следующем разделе). Он НИКОГДА не отклоняется: резолвится
 * true, если fn отработала, и false, если упала (или нужен вход). Тост о сбое
 * уже показан самим usePoll — и для любого вызова refresh() всегда, даже если сбой
 * не первый в серии: кто-то явно попросил обновить и ждёт ответа. Кнопке остаётся только то, что
 * ей нужно самой (снять спиннер, оставить подсказку), без своего try/catch и
 * своего тоста.
 *
 * refresh() идёт через ту же защиту от наслоения, что и тик: пока предыдущий
 * вызов fn не кончился, новый не стартует, а refresh() ждёт уже летящий. Не
 * звать fn напрямую — наслоение защита не поймает.
 *
 * ── «Ручной» значит «человек нажал кнопку» ──
 * refresh(manual) — аргумент ОБЯЗАТЕЛЕН, умолчания нет: на месте вызова видно, чей это вызов.
 *   refresh(true)  — человек нажал «Обновить» или «Повторить»: он хочет видеть, что там сейчас.
 *   refresh(false) — программный вызов: перечитать после действия, при смене фильтра или периода,
 *                    при первой загрузке экрана. Свежесть тут ни к чему: мутация уже сбросила кэш
 *                    того сервиса, которого касалась, а остальным обход кэша только добавил бы запросов
 *                    (после каждого действия модерации веер по всем сервисам).
 * fn получает этот признак как manual; для тика таймера, возврата на вкладку и `immediate` он false.
 * Экран, который ходит в сервисы, передаёт его в запрос: `api(path, freshInit(manual))` — при true сервер
 * читает их в обход своего десятисекундного кэша (кроме записей моложе 2 с, это порог от зажатой кнопки).
 * Экраны, которым обход не нужен, признак не передают и принимают fn без него: «Люди» и импорт подборки
 * (ошибки не кэшируются, залипать нечему) и скан библиотеки (сервер и так читает его с cache: false).
 * На тосты и защиту от наслоения признак не влияет: любой refresh(), ручной или нет, ведёт себя как описано выше.
 *
 * Принимаемый случай: если refresh(true) присоединился к уже летящему вызову — тику таймера или, что
 * вероятнее, чужому refresh(false) после действия, — fn не вызывается второй раз —
 * ни второго запроса, ни своего manual: данные придут из того вызова, то есть при автоматическом тике
 * они могут быть из кэша. Подпись «Обновлено» при этом остаётся правдой (она берёт возраст данных из
 * ответа, а не время нажатия), просто человек получил не самое свежее.
 */
export function usePoll(
  fn: (manual: boolean) => Promise<void> | void,
  intervalMs: number,
  { immediate = true, auto = true }: PollOptions = {},
): (manual: boolean) => Promise<boolean> {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const tickRef = useRef<(requested: boolean, manual: boolean) => Promise<boolean>>(async () => false);
  // Летящий вызов живёт вне эффекта: при смене интервала или переключении auto
  // эффект пересоздаётся, а запрос ещё в пути — новый тик не должен стартовать поверх него.
  const inflightRef = useRef<Promise<boolean> | null>(null);
  // Состояние защиты целиком вне эффекта, рядом с inflightRef: иначе после пересоздания
  // эффекта тик новой копии и run() старой читали бы разные «failing»/«requestedJoined» —
  // кнопка на летящем запросе осталась бы без тоста, а серия сбоев тостила бы заново.
  const failingRef = useRef(false); // идёт серия сбоев: тост уже показан
  const requestedJoinedRef = useRef(false); // к летящему вызову присоединился refresh() — чей угодно, не только кнопки
  // Немедленный вызов (`immediate`) уже был: эффект пересоздаётся при смене auto/intervalMs, а «загрузить при
  // первом запуске» не значит «загружать при каждом пересоздании» — иначе скрытый экран, у которого auto стал
  // false, слал бы лишний запрос и мог бы тостить об ошибке на чужом экране.
  const startedRef = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;

    const run = async (manual: boolean): Promise<boolean> => {
      try {
        await fnRef.current(manual);
        failingRef.current = false;
        return true;
      } catch (e) {
        if (e instanceof AuthRequiredError) {
          stopped = true;
          stop();
          login().catch(e => toast("error", `Не удалось перейти ко входу: ${errorMessage(e)}`));
          return false;
        }
        console.error("poll:", e);
        // Вызов из refresh() тостит всегда и с repeat: иначе дедупликация тостов съела бы второе нажатие
        // на лежащем сервисе (текст сбоя тот же, ошибка живёт 9 с) — и кнопка молчала бы. Условие именно
        // «пришёл из refresh()», а не «человек нажал»: ждёт ответа и программная просьба тоже.
        if (!failingRef.current || requestedJoinedRef.current) {
          toast("error", `Не удалось обновить данные: ${errorMessage(e)}`, { repeat: requestedJoinedRef.current });
        }
        failingRef.current = true;
        return false;
      }
    };
    // requested — вызов пришёл из refresh() (тост о сбое всегда, присоединение к летящему); manual — человек нажал
    // кнопку (fn просит обход кэша). Это разные вопросы: refresh(false) тостит как просьба, но кэш не обходит.
    const tick = (requested: boolean, manual: boolean): Promise<boolean> => {
      if (stopped) return Promise.resolve(false);
      if (inflightRef.current) {
        if (requested) requestedJoinedRef.current = true;
        return inflightRef.current;
      }
      requestedJoinedRef.current = requested;
      const p: Promise<boolean> = run(manual).finally(() => {
        if (inflightRef.current === p) inflightRef.current = null;
        requestedJoinedRef.current = false;
      });
      inflightRef.current = p;
      return p;
    };
    tickRef.current = tick;

    const start = () => {
      stop();
      timer = setInterval(() => void tick(false, false), intervalMs);
    };
    function stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    }
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else if (!stopped) {
        void tick(false, false);
        start();
      }
    };

    if (auto) document.addEventListener("visibilitychange", onVisibility);
    // Видимость решает только для автообновления. Без него (auto: false) слушателя visibilitychange нет, и
    // если бы «сразу» ждало видимой вкладки, на скрытой оно не случилось бы НИКОГДА (страницу открыли
    // фоновой вкладкой): разовый запрос по требованию от видимости не зависит.
    if (immediate && !startedRef.current && (!document.hidden || !auto)) {
      startedRef.current = true;
      void tick(false, false);
    }
    if (auto && !document.hidden) start();
    return () => {
      stopped = true;
      stop();
      tickRef.current = async () => false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, immediate, auto]);

  return useCallback((manual: boolean) => tickRef.current(true, manual), []);
}
