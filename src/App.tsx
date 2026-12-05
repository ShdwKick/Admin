import { useEffect, useMemo, useState } from "react";
import { RouterProvider } from "react-router-dom";
import { ErrorGate, ForbiddenGate, LoadingGate, LoginGate } from "./screens/Gate";
import { ForbiddenError, AuthRequiredError, api } from "./lib/api";
import { getAuth, initAuth, takeReturnTo } from "./lib/auth";
import { createRouter } from "./router";
import type { Pulse } from "./lib/types";

type State =
  | { kind: "loading" }
  | { kind: "login" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; pulse: Pulse };

/**
 * Вход: config → разбор возврата с SSO → проба /api/pulse. Проба заодно
 * проверка claim admin (403 → «нет доступа») и источник списка сервисов для меню.
 */
export default function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const set = (s: State) => { if (!cancelled) setState(s); };
    (async () => {
      setState({ kind: "loading" });
      try {
        await initAuth();
        // Ключ удаляется сразу, при любом исходе: иначе после отказа в доступе
        // он остался бы в sessionStorage до следующего входа.
        const to = takeReturnTo();
        if (!getAuth().isAuthenticated()) return set({ kind: "login" });
        const pulse = await api<Pulse>("/api/pulse");
        // Вернулись с SSO на «/» — ставим адрес, с которого уходили, до того
        // как маршрутизатор прочитает location. Только с корня: на глубокой
        // ссылке старый ключ (ушли на SSO и не дошли) не должен её перебить.
        if (to && location.pathname === "/") history.replaceState(null, "", to);
        set({ kind: "ready", pulse });
      } catch (e) {
        if (e instanceof ForbiddenError) set({ kind: "forbidden" });
        else if (e instanceof AuthRequiredError) set({ kind: "login" });
        else set({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  if (state.kind === "loading") return <LoadingGate />;
  if (state.kind === "login") return <LoginGate />;
  if (state.kind === "forbidden") return <ForbiddenGate />;
  if (state.kind === "error") return <ErrorGate message={state.message} onRetry={() => setAttempt(n => n + 1)} />;
  return <Routed pulse={state.pulse} />;
}

function Routed({ pulse }: { pulse: Pulse }) {
  // Маршрутизатор создаётся один раз на сессию: пересоздание сбросило бы экран.
  const router = useMemo(() => createRouter(pulse), []);
  return <RouterProvider router={router} />;
}
