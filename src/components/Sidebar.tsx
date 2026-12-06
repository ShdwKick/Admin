import { NavLink } from "react-router-dom";
import { Lockup } from "./Lockup";
import { ServiceMarkSlot } from "./ServiceMark";
import { accountUrl, currentUser, logout } from "../lib/auth";
import { useTheme } from "../lib/theme";
import type { PulseService } from "../lib/types";

// Дела. Порядок — как в меню из дизайн-документа (5.3).
const TASKS = [
  { to: "/pulse", label: "Пульс" },
  { to: "/moderation", label: "Модерация" },
  { to: "/logs", label: "Логи" },
  { to: "/metrics", label: "Метрики" },
  { to: "/people", label: "Люди" },
] as const;

// Цвета с прозрачностью — через color-mix: утилиты вида bg-flame-tip/15 на
// var()-цветах Tailwind не генерирует.
const itemBase =
  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-ink-dim no-underline transition-colors hover:bg-[color-mix(in_srgb,var(--flame-tip)_10%,transparent)] hover:text-ink";
const itemActive = "bg-[color-mix(in_srgb,var(--flame-tip)_15%,transparent)] text-ink font-medium";
const navClass = ({ isActive }: { isActive: boolean }) => `${itemBase} ${isActive ? itemActive : ""}`;

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-[color-mix(in_srgb,var(--flame-tip)_15%,transparent)] hover:text-ink";
const svgProps = {
  viewBox: "0 0 24 24",
  className: "h-[18px] w-[18px]",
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
function PendingBadge({ n, incomplete }: { n: number; incomplete: boolean }) {
  if (n === 0 && !incomplete) return null;
  const text = incomplete ? (n === 0 ? "?" : `${n}+`) : String(n);
  const full = incomplete
    ? `${n === 0 ? "Неизвестно" : `Не меньше ${n}`}: очередь части сервисов не получена`
    : `${n} в очередях модерации`;
  return (
    <span
      className={`ml-auto rounded-full border px-2 text-[11px] leading-[18px] ${incomplete ? "border-warn-solid text-warn-text" : "border-card-border text-accent-text"}`}
      title={full}
    >
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{full}</span>
    </span>
  );
}

/** Боковое меню: дела сверху, сервисы отдельной группой на тёмной подложке, внизу тема/аккаунт/выход. */
export function Sidebar({ services, pending, pendingIncomplete }: { services: PulseService[]; pending: number; pendingIncomplete: boolean }) {
  const [theme, toggleTheme] = useTheme();
  const user = currentUser();
  const who = user?.name || user?.username || "";

  return (
    <aside className="flex h-full w-[17rem] flex-none flex-col border-r border-card-border bg-[color-mix(in_srgb,var(--card-bg)_60%,transparent)]">
      <div className="px-4 py-4 text-[15px] text-ink">
        <Lockup />
      </div>

      <nav aria-label="Разделы" className="flex flex-col gap-0.5 px-2">
        {TASKS.map(t => (
          <NavLink key={t.to} to={t.to} className={navClass}>
            {t.label}
            {t.to === "/moderation" && <PendingBadge n={pending} incomplete={pendingIncomplete} />}
          </NavLink>
        ))}
      </nav>

      {/* Группа сервисов: линия и более тёмная подложка отделяют её от дел. */}
      <nav
        aria-label="Сервисы"
        className="mt-4 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-card-border bg-[var(--group-bg)] px-2 py-3"
      >
        <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-dim">Сервисы</div>
        {services.length === 0 && <div className="px-3 py-1 text-sm text-ink-dim">Пока нет</div>}
        {services.map(s => (
          <NavLink key={s.id} to={`/services/${encodeURIComponent(s.id)}`} className={navClass}>
            <ServiceMarkSlot id={s.id} />
            <span className="truncate">{s.name}</span>
            {!s.ok && <span className="ml-auto text-xs text-danger" title={s.error}>не отвечает</span>}
          </NavLink>
        ))}
      </nav>

      <div className="flex items-center gap-1 border-t border-card-border px-3 py-2.5">
        <span className="min-w-0 flex-1 truncate text-sm text-ink-dim" title={who}>{who}</span>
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
        <a className={iconBtn} href={accountUrl()} target="_blank" rel="noopener" title="Аккаунт BurningHouse" aria-label="Аккаунт BurningHouse">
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
