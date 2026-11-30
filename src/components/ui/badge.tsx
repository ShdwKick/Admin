import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

// Статус в таблице: точка + слово, без заливки (как «админ» / «заблокирован» в макете).
const badgeVariants = cva("inline-flex items-center gap-1.5 text-[11.5px] before:h-1.5 before:w-1.5 before:rounded-full before:content-['']", {
  variants: {
    variant: {
      neutral: "text-ink-dim before:bg-[color-mix(in_srgb,var(--ink-dim)_60%,transparent)]",
      admin: "text-accent-text before:bg-flame-tip",
      danger: "text-danger-text before:bg-danger-solid",
    },
  },
  defaultVariants: { variant: "neutral" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
