import { usePulse } from "../../components/Shell";
import { ModerationView } from "../moderation/ModerationScreen";
import type { ToolProps } from "./tools";

/**
 * Модерация сервиса — тот же экран, что сводная «Модерация» (screens/moderation), суженный до одного сервиса:
 * своего кода очередей нет. 403 здесь заменяет оболочку (как у остальных инструментов страницы сервиса); после
 * действия страница перечитывает статистику сервиса, а счётчик в оболочке обновляет сам экран.
 */
export default function ModerationTool({ service, onStatsChanged }: ToolProps) {
  const { onForbidden } = usePulse();
  return <ModerationView serviceId={service.id} onForbidden={onForbidden} onStatsChanged={onStatsChanged} />;
}
