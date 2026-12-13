/**
 * ЕДИНСТВЕННОЕ место, где перечислены разделы админки (порядок — как в меню из дизайн-документа, 5.3). Меню
 * (Sidebar) добавляет к ним значки, командная палитра берёт их как есть: новый раздел дописывается сюда.
 */
export const SECTIONS = [
  { key: "pulse", to: "/pulse", label: "Пульс" },
  { key: "moderation", to: "/moderation", label: "Модерация" },
  { key: "logs", to: "/logs", label: "Логи" },
  { key: "metrics", to: "/metrics", label: "Метрики" },
  { key: "people", to: "/people", label: "Люди" },
] as const;

/** Параметр адреса «Людей» со строкой поиска: /people?q=<логин>. Пишет экран «Люди», ставит палитра. */
export const PEOPLE_QUERY_PARAM = "q";
