/** Адрес ручки Админки для сервиса: `/api/services/<id>/<rest>`. rest — без ведущего «/». Общий для инструментов любых сервисов. */
export const svcPath = (serviceId: string, rest: string) => `/api/services/${encodeURIComponent(serviceId)}/${rest}`;
