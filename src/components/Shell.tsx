import { createContext, useContext, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { ForbiddenGate } from "../screens/Gate";
import { ForbiddenError, api } from "../lib/api";
import { usePoll } from "../lib/poll";
import type { Overview } from "../lib/types";

const REFRESH_MS = 30_000;

const OverviewContext = createContext<Overview | null>(null);

/** Свежая сводка /api/overview, которую оболочка обновляет сама. */
export function useOverview(): Overview {
  const overview = useContext(OverviewContext);
  if (!overview) throw new Error("useOverview вне <Shell>");
  return overview;
}

/**
 * Оболочка залогиненного админа: меню слева, экран справа. Список сервисов для
 * меню берёт из /api/overview и обновляет в фоне. Права могли снять посреди
 * сессии — тогда тот же опрос получит 403 и покажет «нет доступа».
 */
export function Shell({ initial }: { initial: Overview }) {
  const [overview, setOverview] = useState(initial);
  const [forbidden, setForbidden] = useState(false);

  // Первую сводку App уже получил (она же была проверкой claim admin).
  usePoll(
    async () => {
      try {
        setOverview(await api<Overview>("/api/overview"));
      } catch (e) {
        if (e instanceof ForbiddenError) setForbidden(true);
        else throw e;
      }
    },
    REFRESH_MS,
    { immediate: false },
  );

  if (forbidden) return <ForbiddenGate />;

  return (
    <OverviewContext.Provider value={overview}>
      <div className="flex h-full">
        <Sidebar services={overview.services} />
        <main className="min-w-0 flex-1 overflow-y-auto p-8">
          <Outlet />
        </main>
      </div>
    </OverviewContext.Provider>
  );
}
