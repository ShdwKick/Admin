import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flame-tip disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        // Основное действие: заливка flame-tip, тёмный текст (как «Выдать доступ» в макете).
        primary: "bg-flame-tip text-night-1 hover:brightness-110",
        outline:
          "border border-card-border bg-[color-mix(in_srgb,var(--flame-tip)_6%,transparent)] text-ink hover:bg-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)]",
        ghost: "text-ink-dim hover:bg-[color-mix(in_srgb,var(--flame-tip)_14%,transparent)] hover:text-ink",
        danger: "bg-danger-solid text-on-danger hover:brightness-110",
      },
      size: {
        default: "h-8 px-3.5",
        sm: "h-7 px-2.5 text-xs",
        icon: "h-7 w-7",
      },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
