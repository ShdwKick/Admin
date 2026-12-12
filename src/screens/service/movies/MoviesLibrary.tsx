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

/**
 * Порядок и подписи — как секции старой панели. `active` в пропсах — открыт ли инструмент сейчас: скрытый (но
 * смонтированный) ничего не опрашивает; используют его не все шесть, остальные пропс просто игнорируют.
 */
const TOOLS: { id: MovieTool; label: string; View: ComponentType<ToolProps & { active: boolean }> }[] = [
  { id: "scan", label: "Скан по id", View: LibraryScan },
  { id: "queue", label: "Очередь деталей", View: DetailQueue },
  { id: "keys", label: "Ключи poiskkino.dev", View: PoiskkinoKeys },
  { id: "collection", label: "Импорт подборки", View: CollectionImport },
  { id: "filter", label: "Импорт по параметрам", View: ImportByFilter },
  { id: "delete", label: "Удаление фильма", View: MovieDelete },
];

/**
 * Библиотека Movies: шесть инструментов, один открыт за раз (вместо шести секций стопкой). По умолчанию — скан:
 * он первый в старой панели и единственный с живым состоянием.
 *
 * Монтирование ленивое и необратимое: инструмент монтируется при первом заходе на него и дальше остаётся живым,
 * неактивные скрыты (`hidden`: вне потока, не берут фокус и не читаются скринридером). Так при открытии вкладки
 * уходит один запрос (скана), а не шесть, и при этом отчёт о завершившемся импорте (он идёт до 20 с, человек
 * успевает уйти на другую пилюлю) не пропадает вместе с размонтированным компонентом: взять его повторно неоткуда.
 * Опрос скана снимает не размонтирование, а `auto: running && active` внутри LibraryScan.
 */
export default function MoviesLibrary(props: ToolProps) {
  const [tool, setTool] = useState<MovieTool>("scan");
  const [opened, setOpened] = useState<ReadonlySet<MovieTool>>(() => new Set<MovieTool>(["scan"]));
  const open = (id: MovieTool) => {
    setOpened(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    setTool(id);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Инструменты библиотеки">
        {TOOLS.map(t => (
          <button key={t.id} type="button" aria-pressed={t.id === tool} onClick={() => open(t.id)} className={pill(t.id === tool)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="rounded-2xl border border-card-border bg-card p-4">
        {TOOLS.filter(t => opened.has(t.id)).map(t => (
          <div key={t.id} hidden={t.id !== tool}>
            <t.View {...props} active={t.id === tool} />
          </div>
        ))}
      </div>
    </div>
  );
}
