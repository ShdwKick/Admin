import { Navigate, createBrowserRouter, useParams } from "react-router-dom";
import { Shell } from "./components/Shell";
import PeopleScreen from "./screens/people/PeopleScreen";
import type { Overview } from "./lib/types";

// Экраны — в задачах 4 и 6–9, страницы сервисов — в 10 и далее. Пока везде
// заглушка с названием, чтобы меню и маршруты уже можно было проверить.
function Placeholder({ title }: { title: string }) {
  return (
    <>
      <h1 className="m-0 text-2xl font-semibold text-accent-text">{title}</h1>
      <p className="text-ink-dim">Раздел в разработке</p>
    </>
  );
}

function ServicePlaceholder() {
  const { id, tool } = useParams();
  return <Placeholder title={tool ? `Сервис ${id} · ${tool}` : `Сервис ${id}`} />;
}

/**
 * Таблица маршрутов. Следующие задачи заменяют element у своего пути; пути
 * и их порядок не меняют. `/` ведёт на Пульс — экран по умолчанию.
 * initial — сводка, уже полученная при проверке доступа (см. App).
 */
export function createRouter(initial: Overview) {
  return createBrowserRouter([
    {
      path: "/",
      element: <Shell initial={initial} />,
      children: [
        { index: true, element: <Navigate to="/pulse" replace /> },
        { path: "pulse", element: <Placeholder title="Пульс" /> },
        { path: "moderation", element: <Placeholder title="Модерация" /> },
        { path: "logs", element: <Placeholder title="Логи" /> },
        { path: "metrics", element: <Placeholder title="Метрики" /> },
        { path: "people", element: <PeopleScreen /> },
        { path: "services/:id", element: <ServicePlaceholder /> },
        { path: "services/:id/:tool", element: <ServicePlaceholder /> },
        { path: "*", element: <Placeholder title="Такой страницы нет" /> },
      ],
    },
  ]);
}
