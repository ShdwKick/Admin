import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { paletteHint } from "./CommandPalette";
import { Lockup } from "./Lockup";
import { ServiceMarkSlot } from "./ServiceMark";
import { accountUrl, currentUser, logout } from "../lib/auth";
import { useSidebarCollapsed } from "../lib/sidebar";
import { useTheme } from "../lib/theme";
import { cn } from "../lib/utils";
import type { PulseService } from "../lib/types";

// Значки дел — те же 24×24 и обводка, что у кнопок внизу. Они видны и в развёрнутом меню:
// колонка значков не «прыгает» при сворачивании, а в свёрнутом именно они и остаются.
const ICON = {
  pulse: <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />,
  moderation: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  logs: (
    <>
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </>
  ),
  metrics: (
    <>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </>
  ),
  people: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
} satisfies Record<string, ReactNode>;

// Дела. Порядок — как в меню из дизайн-документа (5.3).
const TASKS = [
  { to: "/pulse", label: "Пульс", icon: ICON.pulse },
  { to: "/moderation", label: "Модерация", icon: ICON.moderation },
  { to: "/logs", label: "Логи", icon: ICON.logs },
  { to: "/metrics", label: "Метрики", icon: ICON.metrics },
  { to: "/people", label: "Люди", icon: ICON.people },
] as const;

// Ширина меню. Развёрнутое — 17rem (названия сервисов и счётчик в одну строку). Свёрнутое — 3.5rem
// (56 px): по 8 px полей и 40 px на пункт — значок 18 px по центру, а углу остаётся место для
// счётчика и знака «не отвечает». Уже — знак локапа (26 px) и кнопки 36 px упираются в поля,
// шире — меню отнимает у содержимого то, ради чего его и сворачивают.
const WIDTH_EXPANDED = "w-[17rem]";
const WIDTH_COLLAPSED = "w-14";

// Цвета с прозрачностью — через color-mix: утилиты вида bg-flame-tip/15 на
// var()-цветах Tailwind не генерирует.
// relative — обязательно: в свёрнутом меню подпись становится sr-only (position: absolute), и без
// опорного предка она уплыла бы за пределы меню и растянула страницу.
const itemBase =
  "relative flex items-center gap-2.5 rounded-lg py-2 text-sm text-ink-dim no-underline transition-colors hover:bg-[color-mix(in_srgb,var(--flame-tip)_10%,transparent)] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip";
const itemActive = "bg-[color-mix(in_srgb,var(--flame-tip)_15%,transparent)] text-ink font-medium";
const navClass = (collapsed: boolean) => ({ isActive }: { isActive: boolean }) =>
  cn(itemBase, collapsed ? "justify-center px-0" : "px-3", isActive && itemActive);

const iconBtn =
  "flex h-9 w-9 flex-none items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-[color-mix(in_srgb,var(--flame-tip)_15%,transparent)] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-flame-tip";
const svgProps = {
  viewBox: "0 0 24 24",
  className: "h-[18px] w-[18px] flex-none",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/**
 * Число элементов в очередях у пункта «Модерация» — включая отклонённые заявки, которые остаются в очереди:
 * так считает и статистика самого Puzzle (Puzzle/server.js:2472); «исправлять» на одни ожидающие нельзя —
 * число разойдётся со статистикой сервиса. Подпись поэтому «в очередях», не «ждут решения». Если очередь части сервисов не получена, число
 * занижено: «6+» (и «?», когда известных нет вовсе) — смысл несёт знак «+», а не цвет.
 */
function PendingBadge({ n, incomplete, collapsed }: { n: number; incomplete: boolean; collapsed: boolean }) {
  if (n === 0 && !incomplete) return null;
  const text = incomplete ? (n === 0 ? "?" : `${n}+`) : String(n);
  const full = incomplete
    ? `${n === 0 ? "Неизвестно" : `Не меньше ${n}`}: очередь части сервисов не получена`
    : `${n} в очередях модерации`;
  return (
    <span
      className={cn(
        "rounded-full border text-center",
        // Свёрнутое: число на углу значка, а не вместо него. Непрозрачная подложка — чтобы цифры читались поверх линий значка.
        collapsed ? "absolute right-0.5 top-0.5 min-w-4 bg-[var(--card-bg)] px-1 text-[10px] leading-[14px]" : "ml-auto px-2 text-[11px] leading-[18px]",
        incomplete ? "border-warn-solid text-warn-text" : "border-card-border text-accent-text",
      )}
      title={full}
    >
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{full}</span>
    </span>
  );
}

/**
 * Боковое меню: дела сверху, сервисы отдельной группой на тёмной подложке, внизу тема/аккаунт/выход.
 * Сворачивается до колонки значков; выбор помнится (lib/sidebar). Одни и те же элементы живут в обоих
 * состояниях — меняются только классы, — поэтому фокус на кнопке сворачивания не теряется, а подписи
 * пунктов остаются в разметке (sr-only): у значка без подписи нет имени для скринридера.
 */
export function Sidebar({ services, pending, pendingIncomplete, onOpenPalette }: { services: PulseService[]; pending: number; pendingIncomplete: boolean; onOpenPalette: () => void }) {
  const [theme, toggleTheme] = useTheme();
  const [collapsed, toggleCollapsed] = useSidebarCollapsed();
  const user = currentUser();
  const who = user?.name || user?.username || "";
  const nav = navClass(collapsed);
  // Подпись пункта: видимая в развёрнутом меню, только для скринридера в свёрнутом.
  const labelClass = collapsed ? "sr-only" : "truncate";
  const collapseLabel = collapsed ? "Развернуть меню" : "Свернуть меню";

  return (
    <aside
      id="sidebar"
      className={cn(
        "flex h-full flex-none flex-col border-r border-card-border bg-[color-mix(in_srgb,var(--card-bg)_60%,transparent)] transition-[width] duration-150 motion-reduce:transition-none",
        collapsed ? WIDTH_COLLAPSED : WIDTH_EXPANDED,
      )}
    >
      {/* Свёрнутое: от локапа остаётся знак семьи (ссылка на каталог). Разметку локапа не трогаем (brand.css), скрываем лишнее своей обёрткой. */}
      <div className={cn("py-4 text-[15px] text-ink", collapsed ? "flex justify-center px-2" : "px-4")}>
        <div className={cn("min-w-0", collapsed && "[&_.bh-lockup-service]:hidden [&_.bh-name]:hidden [&_.bh-sep]:hidden")}>
          <Lockup />
        </div>
      </div>

      {/* Тот же вход, что и сочетание клавиш: палитра — ускоритель, мышью она доступна отсюда. */}
      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title={`Быстрый переход (${paletteHint()})`}
          aria-keyshortcuts="Control+K Meta+K"
          className={cn(itemBase, "w-full border border-card-border", collapsed ? "justify-center px-0" : "px-3")}
        >
          <svg {...svgProps}>
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <span className={labelClass}>Быстрый переход</span>
          {!collapsed && <kbd className="ml-auto rounded border border-card-border px-1.5 font-sans text-[11px] leading-[18px] text-ink-dim" aria-hidden="true">{paletteHint()}</kbd>}
        </button>
      </div>

      <nav aria-label="Разделы" className="flex flex-col gap-0.5 px-2">
        {TASKS.map(t => (
          <NavLink key={t.to} to={t.to} className={nav} title={collapsed ? t.label : undefined}>
            <svg {...svgProps}>{t.icon}</svg>
            <span className={labelClass}>{t.label}</span>
            {t.to === "/moderation" && <PendingBadge n={pending} incomplete={pendingIncomplete} collapsed={collapsed} />}
          </NavLink>
        ))}
      </nav>

      {/* Группа сервисов: линия и более тёмная подложка отделяют её от дел. */}
      <nav
        aria-label="Сервисы"
        className="relative mt-4 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden border-t border-card-border bg-[var(--group-bg)] px-2 py-3"
      >
        {!collapsed && <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-dim">Сервисы</div>}
        {services.length === 0 && <div className={cn("py-1 text-sm text-ink-dim", collapsed ? "sr-only" : "px-3")}>Пока нет</div>}
        {services.map(s => (
          <NavLink
            key={s.id}
            to={`/services/${encodeURIComponent(s.id)}`}
            className={nav}
            title={collapsed ? (s.ok ? s.name : `${s.name}: не отвечает`) : undefined}
          >
            <ServiceMarkSlot id={s.id} />
            <span className={labelClass}>{s.name}</span>
            {/* Состояние — словом (развёрнутое) или знаком ▲ на углу значка + словом для скринридера (свёрнутое): не одним цветом. */}
            {!s.ok && !collapsed && <span className="ml-auto flex-none text-xs text-danger" title={s.error}>не отвечает</span>}
            {!s.ok && collapsed && (
              <>
                <span aria-hidden="true" className="absolute bottom-0 right-0.5 rounded-sm bg-[var(--card-bg)] px-px text-[11px] leading-none text-danger-text">▲</span>
                <span className="sr-only">не отвечает</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className={cn("flex items-center gap-1 border-t border-card-border py-2.5", collapsed ? "flex-col px-2" : "px-3")}>
        <button
          type="button"
          className={iconBtn}
          onClick={toggleCollapsed}
          title={collapseLabel}
          aria-label={collapseLabel}
          aria-expanded={!collapsed}
          aria-controls="sidebar"
        >
          <svg {...svgProps}>
            {collapsed ? (
              <>
                <polyline points="13 17 18 12 13 7" />
                <polyline points="6 17 11 12 6 7" />
              </>
            ) : (
              <>
                <polyline points="11 17 6 12 11 7" />
                <polyline points="18 17 13 12 18 7" />
              </>
            )}
          </svg>
        </button>
        {!collapsed && <span className="min-w-0 flex-1 truncate text-sm text-ink-dim" title={who}>{who}</span>}
        <button
          type="button"
          className={iconBtn}
          onClick={toggleTheme}
          title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
        >
          {theme === "dark" ? (
            <svg {...svgProps}>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          ) : (
            <svg {...svgProps}>
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            </svg>
          )}
        </button>
        <a className={iconBtn} href={accountUrl()} target="_blank" rel="noopener" title={collapsed && who ? `Аккаунт BurningHouse: ${who}` : "Аккаунт BurningHouse"} aria-label="Аккаунт BurningHouse">
          <svg {...svgProps}>
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c0-4 3.5-7 8-7s8 3 8 7" />
          </svg>
        </a>
        <button type="button" className={iconBtn} onClick={() => void logout()} title="Выйти" aria-label="Выйти">
          <svg {...svgProps}>
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
        </button>
      </div>
    </aside>
  );
}
