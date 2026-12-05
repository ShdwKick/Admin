import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { ForbiddenGate } from "../screens/Gate";
import { ForbiddenError, api } from "../lib/api";
import { usePoll } from "../lib/poll";
import type { HealthState, Pulse } from "../lib/types";

const REFRESH_MS = 30_000;

interface PulseContextValue {
  pulse: Pulse;
  /** Когда пульс получен в последний раз (мс): при сбое фонового обновления на экране остаются прошлые данные. */
  updatedAt: number;
  /** Обновить сейчас. Не отклоняется: true — получилось, false — нет (тост уже показан usePoll). */
  refresh: () => Promise<boolean>;
  /** Подставить свежее состояние health-check, пришедшее ответом на действие, не дожидаясь пульса. */
  setHealth: (health: HealthState) => void;
  /** Экран, поймавший 403 на своём действии, зовёт это: оболочка заменяется на «нет доступа». */
  onForbidden: () => void;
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
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  // Сколько раз health подставлялся ответом на действие (setHealth). Пульс, начатый
  // ДО такой подстановки, содержит более старый health, чем ответ POST, и не должен
  // его затирать: иначе баннер на время (до 30 с) откатывается к тому, что человек
  // только что отменил. Ответ действия новее любого пульса, начатого раньше него.
  const healthEpoch = useRef(0);

  // Первый пульс App уже получил (он же была проверкой claim admin).
  const refresh = usePoll(
    async () => {
      try {
        const startedAt = healthEpoch.current;
        const next = await api<Pulse>("/api/pulse");
        // Остальное (сервисы, счётчики, лента) из такого пульса годится; чужой health — нет.
        setPulse(p => (healthEpoch.current === startedAt ? next : { ...next, health: p.health }));
        setUpdatedAt(Date.now());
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
  const value = useMemo(
    () => ({ pulse, updatedAt, refresh, setHealth, onForbidden }),
    [pulse, updatedAt, refresh, setHealth, onForbidden],
  );

  return (
    <PulseContext.Provider value={value}>
      <div className="flex h-full">
        <Sidebar services={pulse.services} />
        <main className="min-w-0 flex-1 overflow-y-auto p-8">
          <Outlet />
        </main>
      </div>
    </PulseContext.Provider>
  );
}
