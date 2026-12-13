/** Адрес ручки Админки для сервиса: `/api/services/<id>/<rest>`. rest — без ведущего «/». Общий для инструментов любых сервисов. */
export const svcPath = (serviceId: string, rest: string) => `/api/services/${encodeURIComponent(serviceId)}/${rest}`;

/** Кнопка с длинной подписью: переносит текст, а не вылезает за карточку (рядом может быть узкая колонка). Общая для кнопок инструментов сервиса. */
export const WRAP = "h-auto min-h-8 max-w-full whitespace-normal py-1 text-left";
