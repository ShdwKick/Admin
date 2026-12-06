import { useRef, type ReactNode, type RefObject } from "react";
import { ServiceMarkSlot } from "../../components/ServiceMark";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { formatDateTime } from "../../lib/format";
import type { UserRecord } from "../../lib/types";
import type { Act } from "./actions";
import { ProposedCategory, ServiceImage, StatusBadge } from "./Photo";
import { TYPE_INFO, imageSrc, loginOf, ms, rowTitle, str, type Row } from "./items";

/** Строка «подпись — значение». Пустое значение — «—». */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-dim">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </>
  );
}
const code = (v: string) => <code className="font-mono text-[12px]">{v}</code>;

/**
 * Фото целиком и всё, что сервис о нём сообщил. Кнопки — те же действия, что в строке
 * (одно место, где они описаны, — useRowActions), диалог только закрывается перед ними.
 */
export function PhotoDialog({ row, baseUrl, serviceName, users, busy, opener, onClose, onAct }: {
  /** null — диалог закрыт. */
  row: Row | null;
  /** Кто был в фокусе, когда диалог открывали (миниатюра): туда фокус возвращается при закрытии. */
  opener: RefObject<HTMLElement | null>;
  baseUrl: string | undefined;
  serviceName: string;
  users: Map<string, UserRecord>;
  busy: boolean;
  onClose: () => void;
  onAct: (act: Act, row: Row) => void;
}) {
  // Закрыли действием: следом открывается подтверждение, и фокус надо оставить ему, а не миниатюре.
  const acted = useRef(false);
  // Тип «категории» диалога фото не открывает (у раздела нет миниатюры); отбиваем, а не рисуем «Забанить» по пустому ownerUserId.
  if (row?.type === "categories") row = null;
  return (
    <Dialog open={row !== null} onOpenChange={open => { if (!open) onClose(); }}>
      {row && (
        <PhotoBody
          row={row} baseUrl={baseUrl} serviceName={serviceName} users={users} busy={busy}
          onClose={onClose}
          onAct={a => { acted.current = true; onClose(); onAct(a, row); }}
          returnFocus={() => {
            // У Radix-диалога без Trigger фокус при закрытии сам не возвращается (уходит на body).
            if (acted.current) { acted.current = false; return; }
            if (opener.current?.isConnected) opener.current.focus();
          }}
        />
      )}
    </Dialog>
  );
}

function PhotoBody({ row, baseUrl, serviceName, users, busy, onClose, onAct, returnFocus }: {
  row: Row; baseUrl: string | undefined; serviceName: string; users: Map<string, UserRecord>; busy: boolean;
  onClose: () => void; onAct: (a: Act) => void; returnFocus: () => void;
}) {
  const { item, type } = row;
  const title = rowTitle(row);
  const photos = type === "photos";
  const owner = str(item.ownerUserId);
  const login = loginOf(users, owner);
  const consentAt = ms(item.consentAt);
  const createdAt = ms(item.createdAt);
  const decidable = type === "room-uploads" || item.moderationStatus === "pending";
  const kids = item.notForKids === true;
  const content = useRef<HTMLDivElement>(null);

  return (
    <DialogContent
      ref={content}
      className="max-h-[92vh] max-w-3xl overflow-y-auto"
      // Фокус при открытии — на сам диалог, а не на первую кнопку: ею оказалась бы «Одобрить», а у загрузки в комнату это действие без подтверждения.
      onOpenAutoFocus={e => { e.preventDefault(); content.current?.focus(); }}
      onCloseAutoFocus={e => { e.preventDefault(); returnFocus(); }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {TYPE_INFO[type].title} · <span className="inline-flex items-center gap-1.5 align-middle"><span className="text-[14px]"><ServiceMarkSlot id={row.serviceId} /></span>{serviceName}</span>
        </DialogDescription>
      </DialogHeader>

      <div className="flex justify-center rounded-lg bg-[color-mix(in_srgb,var(--flame-tip)_6%,transparent)]">
        <ServiceImage
          src={imageSrc(baseUrl, item.imageUrl)}
          alt={`Фото «${title}»`}
          className="max-h-[52vh] max-w-full rounded-lg object-contain"
          placeholderClass="h-40 w-full text-xs"
        />
      </div>

      <dl className="m-0 grid grid-cols-[11rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
        <Field label="Загрузил">
          {owner ? (login ? <>{login} {code(owner)}</> : code(owner)) : code("—")}
        </Field>
        <Field label="Устройство">{code(str(item.uploadDevice) || "—")}</Field>
        <Field label="Комната">{str(item.roomTitle) || "—"}</Field>
        {photos && <Field label="Просится в категорию"><ProposedCategory name={item.categoryName} status={item.categoryStatus} /></Field>}
        {photos && <Field label="Не для детей">{kids ? "да, помечено" : "нет"}</Field>}
        <Field label="Согласие при загрузке">{consentAt ? formatDateTime(consentAt) : "не получено"}</Field>
        {photos && <Field label="Статус публикации"><StatusBadge status={item.moderationStatus} /></Field>}
        {photos && str(item.moderationReason) && <Field label="Причина">{str(item.moderationReason)}</Field>}
        <Field label="Загружено">{createdAt ? formatDateTime(createdAt) : "—"}</Field>
      </dl>

      <DialogFooter className="flex-wrap">
        <Button variant="ghost" className="mr-auto" onClick={onClose}>Закрыть</Button>
        {/* Порядок как в строке и в старом диалоге: «Одобрить» первым у обеих очередей (у загрузки в комнату оно без подтверждения). */}
        {decidable && <Button variant="primary" disabled={busy} onClick={() => onAct("approve")}>Одобрить</Button>}
        {decidable && <Button disabled={busy} onClick={() => onAct("reject")}>Отклонить</Button>}
        {photos && <Button disabled={busy} onClick={() => onAct("notForKids")}>{kids ? "✔ Не для детей: снять" : "Не для детей"}</Button>}
        {photos && <Button variant="danger" disabled={busy} onClick={() => onAct("delete")}>Удалить…</Button>}
        <Button variant="danger" disabled={busy} onClick={() => onAct("ban")}>Забанить…</Button>
      </DialogFooter>
    </DialogContent>
  );
}
