import { useState, type ComponentType } from "react";
import { pill } from "../../../components/pill";
import type { ToolProps } from "../tools";
import CollectionImport from "./CollectionImport";
import DetailQueue from "./DetailQueue";
import ImportByFilter from "./ImportByFilter";
import LibraryScan from "./LibraryScan";
import MovieDelete from "./MovieDelete";
import PoiskkinoKeys from "./PoiskkinoKeys";

type MovieTool = "scan" | "queue" | "keys" | "collection" | "filter" | "delete";

/** Порядок и подписи — как секции старой панели. */
const TOOLS: { id: MovieTool; label: string; View: ComponentType<ToolProps> }[] = [
  { id: "scan", label: "Скан по id", View: LibraryScan },
  { id: "queue", label: "Очередь деталей", View: DetailQueue },
  { id: "keys", label: "Ключи poiskkino.dev", View: PoiskkinoKeys },
  { id: "collection", label: "Импорт подборки", View: CollectionImport },
  { id: "filter", label: "Импорт по параметрам", View: ImportByFilter },
  { id: "delete", label: "Удаление фильма", View: MovieDelete },
];

/**
 * Библиотека Movies: шесть инструментов, один открыт за раз (вместо шести секций стопкой). По умолчанию — скан:
 * он первый в старой панели и единственный с живым состоянием. Открыт только один: остальные не смонтированы,
 * поэтому опрос скана снимается и при переключении, и при уходе с экрана.
 */
export default function MoviesLibrary(props: ToolProps) {
  const [tool, setTool] = useState<MovieTool>("scan");
  const active = TOOLS.find(t => t.id === tool) ?? TOOLS[0];
  const View = active.View;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Инструменты библиотеки">
        {TOOLS.map(t => (
          <button key={t.id} type="button" aria-pressed={t.id === active.id} onClick={() => setTool(t.id)} className={pill(t.id === active.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="rounded-2xl border border-card-border bg-card p-4">
        <View key={active.id} {...props} />
      </div>
    </div>
  );
}
