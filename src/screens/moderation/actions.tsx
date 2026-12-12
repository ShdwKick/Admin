import { useCallback, useRef, type ReactNode } from "react";
import { confirm } from "../../components/ConfirmDialog";
import { AuthRequiredError, ForbiddenError, HttpError, api, errorMessage } from "../../lib/api";
import { login } from "../../lib/auth";
import { toast } from "../../lib/toast";
import { str } from "../../lib/format";
import { rowTitle, type Row } from "./items";
import type { Ask } from "./AskDialog";

export type Act = "approve" | "reject" | "delete" | "notForKids" | "ban";

/** Что экран даёт действиям: свои состояния и общий счётчик меню. */
export interface ActionHost {
  ask: Ask;
  onForbidden: () => void;
  setBusy: (key: string, on: boolean) => void;
  /** Экран меняет очереди действием: запоздавший ответ списка, начатый раньше, показывать нельзя. */
  touch: () => void;
  /** true — строка действительно была в данных и убрана. */
  removeRow: (row: Row) => boolean;
  setNotForKids: (row: Row, value: boolean) => void;
  /** Сдвинуть счётчик в меню сразу (одобрили → −1). */
  adjustPending: (delta: number) => void;
  /** Свежий список и свежий счётчик после действия (каждый — запросом, начатым после него). */
  settle: () => Promise<unknown>;
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Запрос и слова тоста по действию. null вместо запроса — человек передумал в диалоге. */
async function plan(act: Act, row: Row, host: ActionHost): Promise<{ request: () => Promise<unknown>; apply?: (res: unknown) => void; done: (res: unknown) => string; leavesQueue: boolean } | null> {
  const title = rowTitle(row);
  const name = `«${title}»`;
  const svc = encodeURIComponent(row.serviceId);
  const id = encodeURIComponent(row.id);
  const base = `/api/services/${svc}/moderation/${row.type}/${id}`;

  switch (act) {
    case "approve": {
      if (row.type === "photos") {
        // Как в старой панели: публикация спрашивает; одобрение загрузки в комнату и категории — нет (у категории своё поле — алиас).
        const ok = await confirm({ title: `Опубликовать ${name}?`, body: "Фото попадёт в общую библиотеку, его увидят без входа.", confirmLabel: "Опубликовать" });
        if (!ok) return null;
        return { request: () => api(`${base}/approve`, { method: "POST" }), done: () => `${name} опубликовано`, leavesQueue: true };
      }
      if (row.type === "categories") {
        const slug = await host.ask({
          title: `Одобрить категорию ${name}?`,
          body: "Алиас — технический, он идёт в путь /category/… Оставьте как есть или поправьте сразу, чтобы потом не править одобренную.",
          label: "Алиас",
          initial: str(row.item.slug),
          confirmLabel: "Одобрить",
        });
        if (slug === null) return null;
        const trimmed = slug.trim();
        return { request: () => api(`${base}/approve`, post(trimmed ? { slug: trimmed } : {})), done: () => `Категория ${name} одобрена`, leavesQueue: true };
      }
      return { request: () => api(`${base}/approve`, { method: "POST" }), done: () => `Загрузка ${name} одобрена`, leavesQueue: true };
    }

    case "reject": {
      const room = row.type === "room-uploads";
      const reason = await host.ask({
        title: room ? `Отклонить загрузку ${name}?` : row.type === "photos" ? `Отклонить заявку ${name}?` : `Отклонить категорию ${name}?`,
        body: room
          ? "Фото будет удалено."
          : row.type === "photos" ? "Причину увидит автор." : "Причина сейчас автору не показывается: своей вкладки заявок у пользователя пока нет.",
        label: "Причина отказа (можно не писать)",
        confirmLabel: room ? "Отклонить и удалить" : "Отклонить",
        danger: room,
      });
      if (reason === null) return null;
      return {
        request: () => api(`${base}/reject`, post({ reason })),
        done: () => (room ? `Загрузка ${name} отклонена, фото удалено` : row.type === "photos" ? `Заявка ${name} отклонена` : `Категория ${name} отклонена`),
        // Заявка с комнатой остаётся в очереди со статусом «отклонено» (без комнаты сервис удаляет группу): заранее не знаем.
        leavesQueue: row.type !== "photos",
      };
    }

    case "delete": {
      const ok = await confirm({
        title: `Удалить ${name}?`,
        body: "Удалится безвозвратно. Сработает, даже если пазл уже собирали в комнате.",
        confirmLabel: "Удалить",
        danger: true,
      });
      if (!ok) return null;
      return { request: () => api(base, { method: "DELETE" }), done: () => `${name} удалено`, leavesQueue: true };
    }

    case "notForKids": {
      const next = row.item.notForKids !== true;
      const confirmed = (res: unknown) => (typeof (res as { notForKids?: unknown } | null)?.notForKids === "boolean" ? (res as { notForKids: boolean }).notForKids : next);
      return {
        request: () => api<{ notForKids?: unknown }>(`/api/services/${svc}/puzzles/${id}/not-for-kids`, post({ notForKids: next })),
        // Подтверждённое сервисом значение (иначе то, что просили).
        apply: res => host.setNotForKids(row, confirmed(res)),
        done: res => (confirmed(res) ? `${name}: пометка «не для детей» поставлена` : `${name}: пометка «не для детей» снята`),
        leavesQueue: false,
      };
    }

    case "ban": {
      const owner = str(row.item.ownerUserId);
      const device = str(row.item.uploadDevice);
      if (!owner && !device) {
        toast("info", "У этого фото нет ни владельца-аккаунта, ни device-id (например, загружено анонимно) — банить нечего.");
        return null;
      }
      const body: ReactNode = (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {owner && <li>Аккаунт: блокирует вход во ВСЕХ сервисах BurningHouse, не только в этом.</li>}
          {device && <li>Устройство: следующая загрузка с той же cookie отобьётся.</li>}
        </ul>
      );
      const title = `Заблокировать того, кто загрузил ${name}?`;
      let reason = "";
      if (device) {
        const r = await host.ask({ title, body, label: "Причина бана устройства (для лога, можно не писать)", confirmLabel: "Забанить", danger: true });
        if (r === null) return null;
        reason = r;
      } else if (!(await confirm({ title, body, confirmLabel: "Забанить", danger: true }))) {
        return null;
      }
      return {
        request: async () => {
          // Сначала аккаунт, потом устройство, как в старой панели. Если устройство не удалось, а аккаунт уже заблокирован, об этом надо сказать.
          if (owner) await api(`/api/users/${encodeURIComponent(owner)}/disabled`, post({ on: true }));
          if (device) {
            try {
              await api(`/api/devices/${encodeURIComponent(device)}/banned`, post({ on: true, reason }));
            } catch (e) {
              if (owner && !(e instanceof AuthRequiredError) && !(e instanceof ForbiddenError)) {
                throw new Error(`аккаунт заблокирован, но устройство забанить не удалось: ${errorMessage(e)}`);
              }
              throw e;
            }
          }
          return null;
        },
        done: () => (owner && device ? "Забанены аккаунт и устройство" : owner ? "Аккаунт заблокирован" : "Устройство забанено"),
        leavesQueue: false,
      };
    }
  }
}

/**
 * Действия над строкой очереди. Зовутся без await (из обработчиков кликов), поэтому
 * наружу не бросают: вход → login(), 403 → гейт экрана, остальное → тост (контракт в api.ts).
 */
export function useRowActions(host: ActionHost): (act: Act, row: Row) => Promise<void> {
  const hostRef = useRef(host);
  hostRef.current = host;

  return useCallback(async (act, row) => {
    const h = hostRef.current;
    if (!row.id) return;
    let p: Awaited<ReturnType<typeof plan>>;
    try {
      p = await plan(act, row, h);
    } catch (e) {
      return fail(e, h);
    }
    if (!p) return;

    h.setBusy(row.key, true);
    h.touch(); // запрос пошёл: списки, начатые до этого момента, больше не показываем
    try {
      const res = await p.request();
      h.touch();
      p.apply?.(res);
      // Число двигаем только если строка и правда была в данных: иначе бейдж ушёл бы ниже суммы строк.
      if (p.leavesQueue && h.removeRow(row)) h.adjustPending(-1);
      toast("success", p.done(res));
    } catch (e) {
      h.touch();
      fail(e, h);
    } finally {
      h.setBusy(row.key, false);
    }
    // После любого исхода: при ошибке состояние сервиса могло отличаться от нашего (разобрали из другого места).
    void h.settle();
  }, []);
}

function fail(e: unknown, h: ActionHost) {
  if (e instanceof AuthRequiredError) login().catch(err => toast("error", `Не удалось перейти ко входу: ${errorMessage(err)}`));
  else if (e instanceof ForbiddenError) h.onForbidden();
  // 502 — Админка передала отказ самого сервиса; сообщение его.
  else if (e instanceof HttpError && e.status === 502) toast("error", `Сервис не принял действие: ${errorMessage(e)}`);
  else toast("error", `Не получилось: ${errorMessage(e)}`);
}
