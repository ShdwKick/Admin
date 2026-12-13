import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PEOPLE_QUERY_PARAM, SECTIONS } from "./sections";
import { ServiceMarkSlot } from "./ServiceMark";
import { usePulse } from "./Shell";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { actionFailText } from "../lib/actionFail";
import { api } from "../lib/api";
import type { UserRecord } from "../lib/types";
import { cn } from "../lib/utils";

/** Mac (⌘K) или остальные (Ctrl+K): показываем подсказку по системе, а принимаем оба сочетания всегда. */
export function isMacLike(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform || nav.platform || nav.userAgent || "");
}
export const paletteHint = () => (isMacLike() ? "⌘K" : "Ctrl+K");

/** Поля, в которые человек печатает текст: ⌘K в них не перехватываем (у Ctrl+K там своё значение). */
const NON_TEXT_INPUT = new Set(["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"]);
function isTextField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  if (t instanceof HTMLInputElement) return !NON_TEXT_INPUT.has(t.type);
  return t.isContentEditable;
}

/** Открыт ли какой-то другой модальный диалог (подтверждение, фото): поверх него палитру не открываем. */
const otherDialogOpen = () => document.querySelector('[role="dialog"][data-state="open"]:not([data-palette]), [role="alertdialog"][data-state="open"]') !== null;

/**
 * ⌘K / Ctrl+K: открыть палитру (закрыть, если уже открыта). Принимает оба сочетания на любой системе;
 * код клавиши KeyK, а не буква: при русской раскладке «k» приходит как «л». Не срабатывает, пока человек
 * печатает в обычном поле на странице, и поверх чужого диалога.
 */
export function usePaletteHotkey(open: boolean, setOpen: (v: boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.repeat) return;
      if (e.code !== "KeyK" && e.key.toLowerCase() !== "k") return;
      if (open) { e.preventDefault(); setOpen(false); return; }
      if (isTextField(e.target) || otherDialogOpen()) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
}

interface Item {
  id: string;
  group: "Разделы" | "Сервисы" | "Люди";
  label: string;
  /** Пояснение справа (почта, «не отвечает»). */
  note?: string;
  to: string;
  serviceId?: string;
}

const GROUPS = ["Разделы", "Сервисы", "Люди"] as const;
const PEOPLE_LIMIT = 8;
/** Люди меняются редко, а палитру открывают часто: список перечитываем при открытии не чаще раза в минуту и никогда по таймеру. */
const USERS_FRESH_MS = 60_000;

/** Совпадение без учёта регистра; начало слова выше, чем середина. */
function rank(text: string, q: string): number {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  return i < 0 ? -1 : i === 0 ? 0 : 1;
}

/**
 * Командная палитра — ускоритель: переход к разделу, сервису или человеку по логину. Всё это доступно и мышью
 * из меню, ничего не существует только здесь. Живёт в оболочке. Фокус уходит в поле и по закрытию возвращается
 * туда, откуда пришёл (Radix сам этого не делает без кнопки-триггера); Tab остаётся внутри окна, Esc закрывает.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { pulse, onForbidden } = usePulse();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [usersError, setUsersError] = useState<string | null>(null);
  const usersAt = useRef(0);
  const inflight = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const navigated = useRef(false);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    navigated.current = false;
    setQuery("");
    setActive(0);
  }, [open]);

  // Люди — один запрос при открытии (если список старше минуты), не опрос: палитра закрыта почти всегда.
  useEffect(() => {
    if (!open || inflight.current || Date.now() - usersAt.current < USERS_FRESH_MS) return;
    inflight.current = true;
    api<{ users?: UserRecord[] }>("/api/users")
      .then(res => {
        setUsers(Array.isArray(res?.users) ? res.users : []);
        setUsersError(null);
        usersAt.current = Date.now();
      })
      .catch(e => {
        const text = actionFailText(e, onForbidden);
        if (text !== null) setUsersError(text);
      })
      .finally(() => { inflight.current = false; });
  }, [open, onForbidden]);

  const { items, peopleHidden } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pick = <T extends { label: string }>(list: T[]) =>
      q === "" ? list : list.map(x => [x, rank(x.label, q)] as const).filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).map(([x]) => x);
    const sections = pick(SECTIONS.map(s => ({ ...s, id: `s:${s.to}`, group: "Разделы" as const })));
    const services = pick(pulse.services.map(s => ({ id: `v:${s.id}`, group: "Сервисы" as const, label: s.name, to: `/services/${encodeURIComponent(s.id)}`, serviceId: s.id, note: s.ok ? undefined : "не отвечает" })));
    const matched = q === "" || !users ? [] : users
      .map(u => ({ u, r: rank(u.username ?? "", q) }))
      .filter(x => x.r >= 0)
      .sort((a, b) => a.r - b.r);
    const people = matched
      .slice(0, PEOPLE_LIMIT)
      .map(({ u }) => ({ id: `u:${u.id}`, group: "Люди" as const, label: u.username, note: u.email ?? undefined, to: `/people?${PEOPLE_QUERY_PARAM}=${encodeURIComponent(u.username)}` }));
    return { items: [...sections, ...services, ...people] as Item[], peopleHidden: Math.max(0, matched.length - PEOPLE_LIMIT) };
  }, [query, pulse.services, users]);

  const cur = Math.min(active, Math.max(0, items.length - 1));
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [cur, items]);

  const go = useCallback((it: Item) => {
    navigated.current = true;
    onOpenChange(false);
    navigate(it.to);
  }, [navigate, onOpenChange]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (items.length) setActive((cur + 1) % items.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (items.length) setActive((cur - 1 + items.length) % items.length); }
    else if (e.key === "Home" && items.length) { e.preventDefault(); setActive(0); }
    else if (e.key === "End" && items.length) { e.preventDefault(); setActive(items.length - 1); }
    else if (e.key === "Enter" && items[cur] && !e.nativeEvent.isComposing) { e.preventDefault(); go(items[cur]); }
  };

  const optId = (it: Item) => `${listId}-${it.id}`;
  const hasPeopleHint = query.trim() === "" && !usersError;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-palette=""
        className="top-[16%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0"
        onCloseAutoFocus={e => {
          // Radix без кнопки-триггера увёл бы фокус на body. Вернуть туда, откуда пришли; после перехода прежнего
          // места может уже не быть — тогда на область экрана (она принимает фокус программно).
          e.preventDefault();
          const back = opener.current;
          const target = !navigated.current && back && back.isConnected ? back : document.querySelector<HTMLElement>("main");
          target?.focus({ preventScroll: true });
        }}
      >
        <DialogTitle className="sr-only">Командная палитра</DialogTitle>
        <DialogDescription className="sr-only">Переход к разделу, сервису или человеку по логину. Стрелки выбирают, Enter открывает, Esc закрывает.</DialogDescription>
        <div className="border-b border-card-border p-3">
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={items[cur] ? optId(items[cur]) : undefined}
            aria-autocomplete="list"
            aria-label="Куда перейти"
            placeholder="Раздел, сервис или логин человека"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            className="h-9 w-full rounded-lg border border-card-border bg-[color-mix(in_srgb,var(--flame-tip)_6%,transparent)] px-3 text-sm text-ink placeholder:text-ink-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-flame-tip"
          />
        </div>
        <ul id={listId} ref={listRef} role="listbox" aria-label="Результаты" className="m-0 max-h-[min(22rem,50vh)] list-none overflow-y-auto p-2">
          {GROUPS.map(g => {
            const inGroup = items.filter(i => i.group === g);
            if (inGroup.length === 0) return null;
            const headId = `${listId}-g-${g}`;
            return (
              <li key={g} role="presentation">
                <div id={headId} className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-dim">{g}</div>
                <ul role="group" aria-labelledby={headId} className="m-0 list-none p-0">
                  {inGroup.map(it => {
                    const on = items[cur]?.id === it.id;
                    return (
                      <li
                        key={it.id}
                        id={optId(it)}
                        role="option"
                        aria-selected={on}
                        onMouseMove={() => { const i = items.findIndex(x => x.id === it.id); if (i !== cur) setActive(i); }}
                        onClick={() => go(it)}
                        className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-ink", on && "bg-[color-mix(in_srgb,var(--flame-tip)_18%,transparent)]")}
                      >
                        {it.serviceId && <span className="text-[15px]"><ServiceMarkSlot id={it.serviceId} /></span>}
                        <span className="min-w-0 truncate">{it.label}</span>
                        {it.note && <span className="ml-auto min-w-0 truncate text-xs text-ink-dim">{it.note}</span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
        <div role="status" className={cn("px-4 pb-1 text-[13px] text-ink-dim", items.length > 0 && !usersError && !hasPeopleHint && peopleHidden === 0 && "sr-only")}>
          {items.length === 0
            ? "Ничего не нашлось"
            : usersError
              ? `Список людей не загрузился: ${usersError}`
              : hasPeopleHint
                ? "Начните вводить логин, чтобы найти человека."
                : `Найдено: ${items.length}${peopleHidden > 0 ? `. Людей совпало больше — показаны первые ${PEOPLE_LIMIT}, уточните логин` : ""}`}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-card-border px-4 py-2 text-[11px] text-ink-dim" aria-hidden="true">
          <span>↑↓ выбрать</span>
          <span>Enter открыть</span>
          <span>Esc закрыть</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
