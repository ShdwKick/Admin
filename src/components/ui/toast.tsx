import * as React from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const ToastProvider = ToastPrimitive.Provider;

const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Viewport>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Viewport
    ref={ref}
    className={cn("fixed bottom-4 right-4 z-[100] m-0 flex w-96 max-w-[calc(100vw-2rem)] list-none flex-col gap-2 p-0 outline-none", className)}
    {...props}
  />
));
ToastViewport.displayName = "ToastViewport";

// Цвет сообщает вид (полоса слева + цвет значка), но не только он: текст всегда
// начинается с самого сообщения, а у ошибки значок «!» — другая форма, не другой оттенок.
const toastVariants = cva(
  "relative flex items-start gap-3 overflow-hidden rounded-xl border bg-card py-3 pl-4 pr-9 text-[13px] text-ink shadow-[0_14px_34px_rgba(0,0,0,0.4)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
  {
    variants: {
      kind: {
        success: "border-card-border before:bg-ok",
        error: "border-danger-solid before:bg-danger-solid",
        info: "border-card-border before:bg-flame-tip",
      },
    },
    defaultVariants: { kind: "info" },
  },
);

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Root> & VariantProps<typeof toastVariants>
>(({ className, kind, ...props }, ref) => (
  <ToastPrimitive.Root ref={ref} className={cn(toastVariants({ kind }), className)} {...props} />
));
Toast.displayName = "Toast";

const ToastClose = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Close
    ref={ref}
    aria-label="Закрыть"
    className={cn(
      "absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-ink-dim hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip",
      className,
    )}
    {...props}
  >
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M2 2l8 8M10 2l-8 8" />
    </svg>
  </ToastPrimitive.Close>
));
ToastClose.displayName = "ToastClose";

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Description ref={ref} className={cn("m-0 leading-snug", className)} {...props} />
));
ToastDescription.displayName = "ToastDescription";

export { ToastProvider, ToastViewport, Toast, ToastClose, ToastDescription };
