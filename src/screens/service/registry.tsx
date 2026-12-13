import type { ComponentType } from "react";
import LibraryTool from "./LibraryTool";
import ModerationTool from "./ModerationTool";
import FeedbackTool from "./puzzle/FeedbackTool";
import PexelsImport from "./puzzle/PexelsImport";
import RoomsTool from "./RoomsTool";
import ServiceLogsTool from "./ServiceLogsTool";
import type { ToolId, ToolProps } from "./tools";

/**
 * Экран каждого инструмента. Задача, которая пишет свой инструмент, заменяет СВОЮ строку; набор вкладок
 * у сервиса при этом определяет только TOOLS (tools.ts).
 */
export const TOOL_VIEW: Record<ToolId, ComponentType<ToolProps>> = {
  rooms: RoomsTool,
  library: LibraryTool,
  import: PexelsImport,
  moderation: ModerationTool,
  feedback: FeedbackTool,
  logs: ServiceLogsTool,
};
