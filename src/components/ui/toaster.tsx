import { useSyncExternalStore } from "react";
import { dismissToast, getToasts, subscribeToasts, type ToastKind } from "../../lib/toast";
import { Toast, ToastClose, ToastDescription, ToastProvider, ToastViewport } from "./toast";

const DURATION: Record<ToastKind, number> = { success: 4000, info: 5000, error: 9000 };

const ICON: Record<ToastKind, React.ReactNode> = {
  success: <path d="M3 8.5l3.2 3.2L13 5" />,
  error: <path d="M8 3.5v5.5M8 12v.01" />,
  info: <path d="M8 7.5v4M8 4.6v.01" />,
};
const ICON_COLOR: Record<ToastKind, string> = {
  success: "text-ok",
  error: "text-danger-text",
  info: "text-accent-text",
};

/** Одна точка показа тостов; монтируется один раз (main.tsx). Сами тосты — lib/toast.ts. */
export function Toaster() {
  const items = useSyncExternalStore(subscribeToasts, getToasts);
  return (
    <ToastProvider swipeDirection="right">
      {items.map(t => (
        <Toast
          key={t.id}
          kind={t.kind}
          duration={DURATION[t.kind]}
          // Ошибка прерывает озвучку (assertive), остальное ждёт паузы (polite).
          type={t.kind === "error" ? "foreground" : "background"}
          onOpenChange={open => {
            // Radix сначала проигрывает уход, потом убираем из списка.
            if (!open) setTimeout(() => dismissToast(t.id), 300);
          }}
        >
          <svg
            width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`mt-px shrink-0 ${ICON_COLOR[t.kind]}`}
          >
            {ICON[t.kind]}
          </svg>
          <ToastDescription>{t.text}</ToastDescription>
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  );
}
