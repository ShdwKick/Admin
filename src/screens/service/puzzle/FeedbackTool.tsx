import { useMemo, useRef, useState } from "react";
import { DataTable, type DataColumn } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { usePulse } from "../../../components/Shell";
import { ToolHead } from "../../../components/ToolHead";
import { Button } from "../../../components/ui/button";
import { AuthRequiredError, ForbiddenError, HttpError, api, dataAt, errorMessage, freshInit } from "../../../lib/api";
import type { LoadState, Stamped, Unsupported } from "../../../lib/types";
import { formatDateTime, ms, num, obj, plural, str } from "../../../lib/format";
import { usePoll } from "../../../lib/poll";
import { svcPath } from "../shared";
import type { ToolProps } from "../tools";

/**
 * Оценка из виджета опроса: 1/2/3. Значения зафиксированы сервером Puzzle (в его базе уже лежат числа),
 * менять их нельзя. Подпись читается и без мыши: у лица роль img и имя, а не только title.
 */
const RATING = {
  1: { face: "🙁", label: "не понравилось" },
  2: { face: "😐", label: "так себе" },
  3: { face: "🙂", label: "понравилось" },
} as const;
const RATING_IDS = [1, 2, 3] as const;
type RatingId = (typeof RATING_IDS)[number];

const isRatingId = (n: number | null): n is RatingId => n === 1 || n === 2 || n === 3;

function Face({ rating }: { rating: number }) {
  if (!isRatingId(rating)) return <span title={`оценка ${rating}`}>{rating}</span>;
  const { face, label } = RATING[rating];
  return <span role="img" aria-label={label} title={label}>{face}</span>;
}

/** Оценка числом; число строкой («3») тоже принимаем, как str() принимает число, а ms() — строку: сервис вправе так отдать. */
/**
 * Оценка — только 1, 2 или 3: эти значения зафиксированы сервером Puzzle (см. его виджет опроса), и
 * ровно у них есть лицо в RATING. Всё прочее (0, «нет», мусор, дробное) — null, и строка идёт без
 * оценки. Сужение именно здесь, а не в сводке: тогда знаменатель «из N оценок» по построению не может
 * содержать то, чего нет ни в одной из трёх граней, и сводка всегда сходится.
 */
function ratingOf(v: unknown): 1 | 2 | 3 | null {
  const n = num(v) ?? (typeof v === "string" && v.trim() !== "" ? num(Number(v)) : null);
  return n === 1 || n === 2 || n === 3 ? n : null;
}

interface FeedbackRow {
  rowId: string;
  /** Непустая оценка (0 и «нет» — null): сводка считает по ней, а не по источнику. */
  rating: number | null;
  message: string;
  widget: boolean;
  contact: string;
  username: string;
  userId: string;
  pageUrl: string;
  createdAt: number | null;
}

/** Ответ сервиса → строки; поле другого типа — «пусто», а не падение экрана. */
function toRows(items: unknown[]): FeedbackRow[] {
  const seen = new Map<string, number>();
  return items.map((raw, i) => {
    const f = obj(raw);
    const id = str(f.id) || `#${i}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    const rating = ratingOf(f.rating);
    return {
      rowId: `${id}|${n}`,
      rating,
      message: str(f.message),
      widget: f.source === "widget",
      contact: str(f.contact),
      username: str(f.username),
      userId: str(f.userId),
      pageUrl: str(f.pageUrl),
      createdAt: ms(f.createdAt),
    };
  });
}

type View = LoadState<Stamped<{ rows: FeedbackRow[] }>, Unsupported>;

// Сортировка есть у оценки, источника, автора и даты: у них значение сравнимо. У сообщения, контакта и адреса
// страницы — свободный текст, порядок по нему ничего не говорит, поэтому там её нет намеренно.
const COLUMNS: DataColumn<FeedbackRow>[] = [
  { id: "rating", header: "Оценка", sort: "number", value: r => r.rating ?? 0, cell: r => (r.rating === null ? "—" : <span className="text-[18px] leading-none"><Face rating={r.rating} /></span>) },
  {
    id: "message",
    header: "Сообщение",
    cell: r => (r.message ? <span className="block min-w-[12rem] whitespace-pre-wrap [overflow-wrap:anywhere]">{r.message}</span> : <i className="text-ink-dim">без текста</i>),
  },
  { id: "source", header: "Откуда", value: r => (r.widget ? "виджет" : "форма"), cell: r => <span className="whitespace-nowrap">{r.widget ? "виджет" : "форма"}</span> },
  { id: "contact", header: "Контакт", cell: r => (r.contact ? <span className="block min-w-[8rem] [overflow-wrap:anywhere]">{r.contact}</span> : "—") },
  {
    id: "author",
    header: "От кого",
    value: r => r.username || r.userId || "Гость",
    cell: r => (r.username ? <span className="[overflow-wrap:anywhere]">{r.username}</span> : r.userId ? <code className="text-[12px] [overflow-wrap:anywhere]">{r.userId}</code> : "Гость"),
  },
  { id: "page", header: "Страница", cell: r => (r.pageUrl ? <code className="text-[12px] [overflow-wrap:anywhere]">{r.pageUrl}</code> : "—") },
  {
    id: "when",
    header: "Когда",
    sort: "number",
    value: r => r.createdAt ?? 0,
    cell: r => <span className="whitespace-nowrap">{r.createdAt === null ? "—" : formatDateTime(r.createdAt)}</span>,
  },
];

/**
 * Обращения из формы обратной связи Puzzle — ТОЛЬКО просмотр: это не очередь модерации, ответ автору идёт
 * вне сервиса (contact — то, что человек сам оставил для связи). Действий над записью здесь нет и не будет.
 */
export default function FeedbackTool({ service }: ToolProps) {
  const { onForbidden } = usePulse();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  const refresh = usePoll(
    async manual => {
      try {
        const res = await api<{ feedback?: unknown }>(svcPath(service.id, "feedback"), freshInit(manual));
        if (res?.feedback != null && !Array.isArray(res.feedback)) throw new Error("неожиданный ответ сервиса: feedback не список");
        setView({ kind: "ok", rows: toRows((res?.feedback as unknown[] | undefined) ?? []), at: dataAt(res) });
        loaded.current = true;
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        if (e instanceof ForbiddenError) return onForbidden();
        if (loaded.current) throw e;
        // «У сервиса такой ручки нет» (контракт ответов в README): решает статус, не текст. Сегодня сюда
        // доходит только 404 — прокси-роут пропускает наружу его одного, а прочие статусы сворачивает в 502,
        // и это правильно: настоящий 501 сервиса не должен маскироваться под «не ведёт». 501 оставлен, потому
        // что api() трактует его так же для необязательных разделов, и роут когда-нибудь может начать его
        // пропускать; лишняя ветка здесь ничего не стоит, а молчаливая авария стоила бы.
        if (e instanceof HttpError && (e.status === 404 || e.status === 501)) return setView({ kind: "unsupported" });
        setView({ kind: "error", text: e instanceof HttpError ? `${errorMessage(e)} (HTTP ${e.status})` : errorMessage(e) });
      }
    },
    0, // таймера нет (auto: false): обновление — кнопкой
    { auto: false },
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(true); // не отклоняется; о сбое уже сказал usePoll
    setRefreshing(false);
  };

  const rows = view.kind === "ok" ? view.rows : [];
  // Сводка — по непустой оценке, а не по source === "widget": оценка пока есть только у виджета, но если
  // она появится ещё где-то, прятать её от владельца хуже, чем показать. Одна строка — один ответ: текст
  // виджета дописывается PATCH-ем в ту же строку, второй записи нет, и сводка не кренится.
  const rated = useMemo(() => rows.filter(r => r.rating !== null), [rows]);

  if (view.kind === "loading") return <EmptyState kind="loading" />;
  if (view.kind === "unsupported") return <EmptyState kind="unsupported" text={`Сервис «${service.name}» обратную связь не ведёт — это не сбой.`} />;
  if (view.kind === "error") {
    return <EmptyState kind="error" title="Не получилось загрузить обратную связь" text={view.text} action={{ label: "Повторить", onClick: () => { setView({ kind: "loading" }); void refresh(true); } }} />;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <ToolHead title="Обратная связь">Обращения из формы в футере и оценки из виджета. Только просмотр.</ToolHead>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-xs text-ink-dim" title="Данные не новее этого времени: так давно они взяты у сервиса (ответ мог прийти из кэша Админки, он живёт 10 с)">Обновлено: {formatDateTime(view.at)}</span>
          <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить"}</Button>
        </span>
      </div>

      {rated.length > 0 && (
        <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[15px]">
          {RATING_IDS.map((v, i) => (
            <span key={v} className="inline-flex items-baseline gap-1.5">
              {i > 0 && <span aria-hidden="true" className="text-ink-dim">·</span>}
              <span className="text-[18px] leading-none"><Face rating={v} /></span>
              <span className="tabular-nums">{rated.filter(r => r.rating === v).length}</span>
            </span>
          ))}
          <span className="text-[13px] text-ink-dim">из {rated.length} {plural(rated.length, "оценки", "оценок", "оценок")}</span>
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState kind="empty" title="Пока пусто" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-card-border bg-card">
          <DataTable label="Обратная связь" columns={COLUMNS} rows={rows} getRowId={r => r.rowId} />
        </div>
      )}
    </div>
  );
}
