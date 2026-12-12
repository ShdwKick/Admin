import { Navigate, createBrowserRouter, useParams, useRouteError } from "react-router-dom";
import { EmptyState } from "./components/EmptyState";
import { Shell } from "./components/Shell";
import PeopleScreen from "./screens/people/PeopleScreen";
import LogsScreen from "./screens/logs/LogsScreen";
import ModerationScreen from "./screens/moderation/ModerationScreen";
import MetricsScreen from "./screens/metrics/MetricsScreen";
import PulseScreen from "./screens/pulse/PulseScreen";
import type { Pulse } from "./lib/types";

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
 * Граница ошибок экрана: исключение при отрисовке любого экрана (запись
 * неожиданной формы из чужого сервиса) гасит только область экрана, а не всё
 * приложение; меню остаётся, можно уйти на другой раздел.
 */
function RouteError() {
  const error = useRouteError();
  console.error("экран упал:", error);
  return (
    <EmptyState
      kind="error"
      title="Экран не смог отрисоваться"
      text={error instanceof Error ? error.message : String(error)}
      action={{ label: "Перезагрузить", onClick: () => location.reload() }}
    />
  );
}

/**
 * Граница на корне: оболочка сама разбирает /api/pulse, и неожиданный ответ
 * может уронить её саму — без этой границы показалась бы стандартная страница
 * React Router. Меню здесь уже нет, поэтому отдельная страница по центру.
 */
function RootError() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <RouteError />
    </div>
  );
}

/**
 * Таблица маршрутов. Следующие задачи заменяют element у своего пути; пути
 * и их порядок не меняют; новые пути — внутрь маршрута с errorElement. `/` ведёт
 * на Пульс — экран по умолчанию.
 * initial — пульс, уже полученный при проверке доступа (см. App).
 */
export function createRouter(initial: Pulse) {
  return createBrowserRouter([
    {
      path: "/",
      element: <Shell initial={initial} />,
      errorElement: <RootError />,
      children: [
        { index: true, element: <Navigate to="/pulse" replace /> },
        // Беспутевой маршрут-обёртка: ошибка экрана ловится здесь, внутри оболочки.
        {
          errorElement: <RouteError />,
          children: [
            { path: "pulse", element: <PulseScreen /> },
            { path: "moderation", element: <ModerationScreen /> },
            { path: "logs", element: <LogsScreen /> },
            { path: "metrics", element: <MetricsScreen /> },
            { path: "people", element: <PeopleScreen /> },
            { path: "services/:id", element: <ServicePlaceholder /> },
            { path: "services/:id/:tool", element: <ServicePlaceholder /> },
            { path: "*", element: <Placeholder title="Такой страницы нет" /> },
          ],
        },
      ],
    },
  ]);
}
