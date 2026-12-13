import type { ComponentType } from "react";
import { EmptyState } from "../../components/EmptyState";
import LibraryTool from "./LibraryTool";
import PexelsImport from "./puzzle/PexelsImport";
import RoomsTool from "./RoomsTool";
import ServiceLogsTool from "./ServiceLogsTool";
import { TOOL_LABEL, type ToolId, type ToolProps } from "./tools";

/** Пока инструмент не написан (задачи 11–14): место под него занято, вкладка и адрес уже работают. */
function inProgress(id: ToolId): ComponentType<ToolProps> {
  return function InProgress() {
    return <EmptyState kind="empty" title={`«${TOOL_LABEL[id]}» — раздел в разработке`} text="Скоро здесь появится этот инструмент." />;
  };
}

/**
 * Экран каждого инструмента. Задача, которая пишет свой инструмент, заменяет СВОЮ строку; набор вкладок
 * у сервиса при этом определяет только TOOLS (tools.ts).
 */
export const TOOL_VIEW: Record<ToolId, ComponentType<ToolProps>> = {
  rooms: RoomsTool,
  library: LibraryTool,
  import: PexelsImport,
  moderation: inProgress("moderation"),
  feedback: inProgress("feedback"),
  logs: ServiceLogsTool,
};
