import { EmptyState } from "../../components/EmptyState";
import MoviesLibrary from "./movies/MoviesLibrary";
import type { ToolProps } from "./tools";

/**
 * Вкладка «Библиотека»: она есть у Movies и у Puzzle (TOOLS в tools.ts), а TOOL_VIEW даёт на ToolId один
 * компонент — поэтому это тонкий диспетчер по id сервиса. Библиотека Puzzle (задача 12) заменяет здесь
 * заглушку `case "puzzle"` своей веткой и больше нигде ничего не трогает.
 */
export default function LibraryTool(props: ToolProps) {
  switch (props.service.id) {
    case "movies":
      return <MoviesLibrary {...props} />;
    case "puzzle":
      // Есть в TOOLS, но ещё не написана; задача 12 заменит эту строку своей.
      return <EmptyState kind="empty" title="«Библиотека» — раздел в разработке" text="Скоро здесь появится этот инструмент." />;
    default:
      return <EmptyState kind="unsupported" text={`Для сервиса «${props.service.name}» библиотека не подключена.`} />;
  }
}
