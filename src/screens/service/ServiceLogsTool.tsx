import { usePulse } from "../../components/Shell";
import { LogsView } from "../logs/LogsScreen";
import type { ToolProps } from "./tools";

/**
 * Логи сервиса — тот же экран, что сводные «Логи» (screens/logs), с предустановленным сервисом: свой код
 * не заводим. 403 здесь заменяет оболочку (как у остальных инструментов страницы сервиса).
 */
export default function ServiceLogsTool({ service }: ToolProps) {
  const { onForbidden } = usePulse();
  return <LogsView serviceId={service.id} onForbidden={onForbidden} />;
}
