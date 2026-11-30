import { Link, useInRouterContext } from "react-router-dom";
import { FLAME_PATH } from "./ServiceMark";

/**
 * Локап семьи (Design/mark.md): знак + «BurningHouse» → каталог, разделитель,
 * название сервиса → Пульс. Два независимых <a>, не один: у них разные адреса.
 * Классы bh-* — из assets/brand.css.
 */
export function Lockup() {
  // Гейты рисуются до маршрутизатора — там вместо <Link> обычная ссылка.
  const inRouter = useInRouterContext();
  const label = "Админка — на Пульс";
  return (
    <div className="bh-lockup">
      <a className="bh-lockup-home" href="https://burninghouse.ru" aria-label="BurningHouse — каталог сервисов">
        <svg className="bh-mark" viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient id="bhFlameLockup" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--flame-base, #581c87)" />
              <stop offset="1" stopColor="var(--flame-tip, #c77dff)" />
            </linearGradient>
          </defs>
          <path
            className="bh-flame"
            fill="url(#bhFlameLockup)"
            fillRule="evenodd"
            d={FLAME_PATH}
          />
        </svg>
        <span className="bh-name">BurningHouse</span>
      </a>
      <span className="bh-sep" aria-hidden="true" />
      {inRouter ? (
        <Link className="bh-lockup-service" to="/pulse" aria-label={label}>
          <span className="bh-service">Админка</span>
        </Link>
      ) : (
        <a className="bh-lockup-service" href="/pulse" aria-label={label}>
          <span className="bh-service">Админка</span>
        </a>
      )}
    </div>
  );
}
