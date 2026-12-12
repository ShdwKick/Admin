import { EmptyState } from "../../components/EmptyState";
import MoviesLibrary from "./movies/MoviesLibrary";
import PuzzleLibrary from "./puzzle/PuzzleLibrary";
import type { ToolProps } from "./tools";

/**
 * Вкладка «Библиотека»: она есть у Movies и у Puzzle (TOOLS в tools.ts), а TOOL_VIEW даёт на ToolId один
 * компонент — поэтому это тонкий диспетчер по id сервиса.
 */
export default function LibraryTool(props: ToolProps) {
  switch (props.service.id) {
    case "movies":
      return <MoviesLibrary {...props} />;
    case "puzzle":
      return <PuzzleLibrary {...props} />;
    default:
      return <EmptyState kind="unsupported" text={`Для сервиса «${props.service.name}» библиотека не подключена.`} />;
  }
}
