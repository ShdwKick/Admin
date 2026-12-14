import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { CommandPalette, usePaletteHotkey } from "./CommandPalette";
import { Sidebar } from "./Sidebar";
import { ForbiddenGate } from "../screens/Gate";
import { ForbiddenError, api, dataAt, freshInit } from "../lib/api";
import { usePoll } from "../lib/poll";
import type { HealthState, Pulse } from "../lib/types";

const REFRESH_MS = 30_000;

interface PulseContextValue {
  pulse: Pulse;
  /** Возраст данных пульса (мс): самый старый из моментов, когда взяты статистика, логи и очереди, — «не новее чем» (при ответе из кэша это раньше, чем пульс запрошен). При сбое фонового обновления на экране остаются прошлые данные. */
  updatedAt: number;
  /** Обновить сейчас. manual: true — человек нажал кнопку (читать сервисы в обход кэша), false — программный вызов, например после действия. Не отклоняется: true — получилось, false — нет (тост уже показан usePoll). */
  refresh: (manual: boolean) => Promise<boolean>;
  /** Подставить свежее состояние health-check, пришедшее ответом на действие, не дожидаясь пульса. */
  setHealth: (health: HealthState) => void;
  /** Экран, поймавший 403 на своём действии, зовёт это: оболочка заменяется на «нет доступа». */
  onForbidden: () => void;
  /**
   * Сдвинуть счётчик модерации на delta сразу, не дожидаясь пульса (одобрили → −1).
   * Пульс, начатый ДО этого вызова, счётчика уже не затрёт.
   */
  adjustPending: (delta: number) => void;
  /**
   * Подтвердить счётчик после действия: пульс, гарантированно начатый после него.
   * Если refresh() присоединился к пульсу, летевшему с до-действия, — идёт ещё один.
   * Не отклоняется (как refresh): true — получилось.
   */
  refreshAfterAction: () => Promise<boolean>;
}

const PulseContext = createContext<PulseContextValue | null>(null);

/**
 * Свежий /api/pulse, который оболочка обновляет сама. Единственный опрос
 * пульса на весь фронт: меню и экран «Пульс» читают одни и те же данные.
 */
export function usePulse(): PulseContextValue {
  const value = useContext(PulseContext);
  if (!value) throw new Error("usePulse вне <Shell>");
  return value;
}

/**
 * Оболочка залогиненного админа: меню слева, экран справа. Права могли снять
 * посреди сессии — тогда фоновый опрос получит 403 и оболочка заменяется на
 * «нет доступа». Опрос при этом размонтируется вместе с ней; вернуться можно
 * только через «Выйти» и новый вход — claim живёт в токене, он всё равно
 * перевыпускается.
 */
export function Shell({ initial }: { initial: Pulse }) {
  const [forbidden, setForbidden] = useState(false);
  const onForbidden = useCallback(() => setForbidden(true), []);
  if (forbidden) return <ForbiddenGate />;
  return <LiveShell initial={initial} onForbidden={onForbidden} />;
}

function LiveShell({ initial, onForbidden }: { initial: Pulse; onForbidden: () => void }) {
  const [pulse, setPulse] = useState(initial);
  const [paletteOpen, setPaletteOpen] = useState(false);
  usePaletteHotkey(paletteOpen, setPaletteOpen);
  const [updatedAt, setUpdatedAt] = useState(() => dataAt(initial));
  // Сколько раз health подставлялся ответом на действие (setHealth). Пульс, начатый
  // ДО такой подстановки, содержит более старый health, чем ответ POST, и не должен
  // его затирать: иначе баннер на время (до 30 с) откатывается к тому, что человек
  // только что отменил. Ответ действия новее любого пульса, начатого раньше него.
  const healthEpoch = useRef(0);
  // То же для счётчика модерации (adjustPending): пульс, начатый до сдвига, показывает
  // очередь до действия и вернул бы число назад. Из такого пульса берём всё, кроме счётчика.
  const pendingEpoch = useRef(0);
  // Последний применённый пульс начался до сдвига счётчика: его число отброшено, нужен новый.
  const pendingStale = useRef(false);

  // Первый пульс App уже получил (он же была проверкой claim admin).
  const refresh = usePoll(
    async manual => {
      try {
        const startedAt = healthEpoch.current;
        const startedPending = pendingEpoch.current;
        const next = await api<Pulse>("/api/pulse", freshInit(manual));
        // Остальное (сервисы, счётчики, лента) из такого пульса годится; чужой health — нет.
        const healthStale = healthEpoch.current !== startedAt;
        const countStale = pendingEpoch.current !== startedPending;
        pendingStale.current = countStale;
        setPulse(p => {
          let out = next;
          if (healthStale) out = { ...out, health: p.health };
          if (countStale) out = { ...out, totals: { ...out.totals, pendingModeration: p.totals.pendingModeration } };
          return out;
        });
        setUpdatedAt(dataAt(next));
      } catch (e) {
        if (e instanceof ForbiddenError) return onForbidden();
        throw e;
      }
    },
    REFRESH_MS,
    { immediate: false },
  );

  const setHealth = useCallback((health: HealthState) => {
    healthEpoch.current += 1;
    setPulse(p => ({ ...p, health }));
  }, []);
  // Число — все элементы очередей, включая отклонённые (Puzzle/server.js:2472): сдвигаем только там, где элемент точно ушёл из очереди.
  const adjustPending = useCallback((delta: number) => {
    pendingEpoch.current += 1;
    setPulse(p => ({ ...p, totals: { ...p.totals, pendingModeration: Math.max(0, p.totals.pendingModeration + delta) } }));
  }, []);
  const refreshAfterAction = useCallback(async () => {
    let ok = await refresh(false);
    // refresh() мог присоединиться к пульсу, начатому до действия: его число отброшено, спросим заново.
    if (ok && pendingStale.current) ok = await refresh(false);
    return ok;
  }, [refresh]);
  const value = useMemo(
    () => ({ pulse, updatedAt, refresh, setHealth, onForbidden, adjustPending, refreshAfterAction }),
    [pulse, updatedAt, refresh, setHealth, onForbidden, adjustPending, refreshAfterAction],
  );

  return (
    <PulseContext.Provider value={value}>
      <div className="flex h-full">
        <Sidebar
          services={pulse.services}
          pending={pulse.totals.pendingModeration}
          pendingIncomplete={pulse.failed.some(f => f.part === "moderation")}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        {/* min-w-0 — обязательно: без него flex-ребёнок не сужается меньше своего содержимого (см. README, «Ширина окна»). */}
        <main tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto p-5 outline-none lg:p-8">
          <Outlet />
        </main>
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </div>
    </PulseContext.Provider>
  );
}
