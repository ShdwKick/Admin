import { ServiceMark } from "../../components/ServiceMark";
import { isServiceId } from "../../lib/types";

export const card = "rounded-xl border border-card-border bg-card";
export const sectionTitle = "m-0 text-[11px] font-semibold uppercase tracking-wider text-ink-dim";

/** Знак сервиса; у чужого id (нет среди пяти семейных) — пустое место того же размера, чтобы строки не ехали. */
export function Mark({ id }: { id: string }) {
  return isServiceId(id) ? <ServiceMark id={id} /> : <span className="h-[1.25em] w-[1.25em] flex-none" />;
}
