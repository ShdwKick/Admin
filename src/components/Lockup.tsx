import { Link, useInRouterContext } from "react-router-dom";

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
            d="M12 1.2C13.6 5 16.4 6.6 18.2 9.4C21.4 14.4 18.6 22.4 12 22.4C5.4 22.4 2.6 14.4 5.8 9.4C7.2 7.2 9.2 6 10.2 3.4C10.9 5.6 11.4 6.6 12 7.4C12.4 5.6 12.3 3.4 12 1.2ZM12 9.8 7.4 13.6V19.2H16.6V13.6Z"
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
