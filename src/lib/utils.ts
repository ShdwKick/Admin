import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Склейка классов для компонентов shadcn: последний из конфликтующих выигрывает. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
