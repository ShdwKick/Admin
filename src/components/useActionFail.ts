import { useCallback } from "react";
import { actionFailText } from "../lib/actionFail";
import { usePulse } from "./Shell";

/** actionFailText с onForbidden из оболочки: `const fail = useActionFail(); const text = fail(e);`. */
export function useActionFail(): (e: unknown) => string | null {
  const { onForbidden } = usePulse();
  return useCallback((e: unknown) => actionFailText(e, onForbidden), [onForbidden]);
}
