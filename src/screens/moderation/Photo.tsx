import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/utils";
import { str } from "../../lib/format";

/** Статус заявки на публикацию: слово и точка (цвет — не единственный признак). */
export function StatusBadge({ status }: { status: unknown }) {
  switch (status) {
    case "pending": return <Badge>на модерации</Badge>;
    case "approved": return <Badge variant="admin">опубликовано</Badge>;
    case "rejected": return <Badge variant="danger">отклонено</Badge>;
    default: return <Badge>{str(status) || "—"}</Badge>;
  }
}

/**
 * Категория, в которую просится заявка. pending — автор предложил СВОЮ, она заведена и ждёт
 * отдельного одобрения: одобрив фото, модератор получает в придачу непроверенное название раздела.
 */
export function ProposedCategory({ name, status }: { name: unknown; status: unknown }) {
  const n = str(name);
  if (!n) return <>—</>;
  return (
    <>
      {n}
      {status === "pending" && <span className="ml-1.5 whitespace-nowrap rounded border border-warn-solid px-1 text-[10.5px] text-warn-text">новая</span>}
    </>
  );
}

/** Картинка по адресу сервиса. Не загрузилась или адреса нет — подпись вместо неё (обычный <img>, без токена). */
export function ServiceImage({ src, alt, className, placeholderClass }: { src: string | null; alt: string; className?: string; placeholderClass?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <span className={cn("flex items-center justify-center rounded border border-dashed border-card-border text-center text-[10.5px] leading-tight text-ink-dim", placeholderClass)}>
        {src ? "не загрузилась" : "нет картинки"}
      </span>
    );
  }
  return <img src={src} alt={alt} className={className} loading="lazy" onError={() => setFailedSrc(src)} />;
}
