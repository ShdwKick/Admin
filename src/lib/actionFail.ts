import { useCallback } from "react";
import { usePulse } from "../components/Shell";
import { AuthRequiredError, ForbiddenError, errorMessage } from "./api";
import { login } from "./auth";
import { toast } from "./toast";

/**
 * Разбор ошибки ДЕЙСТВИЯ (клик, не опрос; обработчики кликов зовутся без await, наружу не бросают — см. api.ts):
 * нет входа — на вход, 403 — гейт оболочки (onForbidden), остальное — текст ошибки, который экран показывает сам
 * (тостом или на месте результата). Для первых двух случаев возвращает null: экран уходит, показывать нечего.
 */
export function actionFailText(e: unknown, onForbidden: () => void): string | null {
  if (e instanceof AuthRequiredError) {
    login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`));
    return null;
  }
  if (e instanceof ForbiddenError) {
    onForbidden();
    return null;
  }
  return errorMessage(e);
}

/** actionFailText с onForbidden из оболочки: `const fail = useActionFail(); const text = fail(e);`. */
export function useActionFail(): (e: unknown) => string | null {
  const { onForbidden } = usePulse();
  return useCallback((e: unknown) => actionFailText(e, onForbidden), [onForbidden]);
}
