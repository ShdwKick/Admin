import type { ReactNode } from "react";
import { Lockup } from "../components/Lockup";
import { currentUser, login, logout } from "../lib/auth";

const btn =
  "rounded-lg bg-flame-base px-5 py-2 text-sm font-medium text-white transition-colors hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flame-tip";

function GateCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col items-start gap-5 rounded-2xl border border-card-border bg-card p-8 text-ink">
        <div className="text-[15px]"><Lockup /></div>
        {children}
      </div>
    </div>
  );
}

/** Пока идут /api/config и разбор возврата с SSO. */
export function LoadingGate() {
  return (
    <GateCard>
      <p className="m-0 text-ink-dim">Загрузка…</p>
    </GateCard>
  );
}

/** «Нужен вход»: первый заход или токены кончились. */
export function LoginGate() {
  return (
    <GateCard>
      <p className="m-0 text-ink-dim">
        Аналитика, логи и управление ролями по сервисам BurningHouse. Вход — тем же аккаунтом, что и везде.
      </p>
      <button type="button" className={btn} onClick={() => void login()}>
        Войти
      </button>
    </GateCard>
  );
}

/** «Нет доступа»: вошли, но в токене нет claim admin (ответ 403 → ForbiddenError). */
export function ForbiddenGate() {
  const user = currentUser();
  const who = user?.name || user?.username;
  return (
    <GateCard>
      <p className="m-0 text-ink-dim">
        {who ? <>Вы вошли как «{who}», но у</> : <>У</>} этого аккаунта нет доступа в Админку: в токене нет claim{" "}
        <code className="text-accent-text">admin</code>. Его выдаёт владелец командой{" "}
        <code className="text-accent-text">make-admin</code> в сервисе входа. Если права только что выдали — выйдите и войдите заново.
      </p>
      <button type="button" className={btn} onClick={() => void logout()}>
        Выйти
      </button>
    </GateCard>
  );
}

/** Не получилось загрузить (сеть, 5xx) — не путать с отказом в доступе. */
export function ErrorGate({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <GateCard>
      <p className="m-0 text-ink-dim">Не удалось загрузить: {message}</p>
      <button type="button" className={btn} onClick={onRetry}>
        Повторить
      </button>
    </GateCard>
  );
}
