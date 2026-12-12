import { useId, useMemo } from "react";
import { cn } from "../lib/utils";

/**
 * Одна точка ряда. value === null или неконечное число (NaN, ±Infinity) — «в этот момент значения
 * нет»: это РАЗРЫВ линии, а не ноль и не пропуск (линия не соединяет соседей через такую точку).
 */
export interface SparkPoint {
  ts: number;
  value: number | null;
}

/**
 * ── Контракт ──
 * points   Ряд по возрастанию ts, ЦЕЛИКОМ (с пустыми точками как null): по ним же считается «темп»
 *          снимков для разрывов по времени, поэтому передавать надо весь ряд сервиса, а не только
 *          те точки, где значение есть. Одинаковые и убывающие метки времени в расчёт темпа не идут.
 * gapFactor Если шаг между соседними точками ряда больше gapFactor × медианы шагов в окне ±10 шагов
 *          вокруг него (у краёв — сколько есть), линия рвётся: сервис молчал. Задать 2.5.
 *          По умолчанию (Infinity) по времени не рвёт, только по пустым точкам.
 *          ОГОВОРКА: порог локальный, но окно конечно. Если интервал снимков сменился внутри
 *          периода (скажем, час → шесть часов), пока новый темп занимает меньше порядка десяти шагов,
 *          в окне преобладает старый, и КАЖДЫЙ шаг нового читается как разрыв: сразу после смены на
 *          графике несколько снимков стоят оторванными точками, и так будет, пока новый темп не
 *          наполнит окно (по счёту: хвост из 3 шагов — 3 разрыва, из 5 — 5, из 8 — 2, из 10 и
 *          более — 0). Запретить разрыв при неполном окне нельзя: в коротком ряду настоящий пропуск
 *          и смена темпа неразличимы, и запрет спрятал бы настоящий пропуск.
 * label    Текстовая замена графика для чтения с экрана (svg role="img").
 *
 * Меньше двух конечных значений — компонент возвращает null: ветку «данные ещё копятся» держит
 * потребитель сам (он и так показывает значение рядом).
 *
 * Вырожденные случаи (проверены): все ts одинаковы → ширина ряда 0, все x = 0, вертикальная линия
 * у левого края; ряд из одинаковых значений рисуется по центру высоты (старый экран клал его на
 * нижнюю кромку — отклонение осознанное: нижняя кромка читалась как «ноль»).
 */
interface SparklineProps {
  points: SparkPoint[];
  gapFactor?: number;
  label: string;
  className?: string;
}

const W = 220;
const H = 56;
const PAD = 4;
/** Корзин на отрезок: в путь идёт минимум и максимум каждой + первая и последняя точки отрезка (≤ 2·N + 2 узлов). */
const BUCKETS = 200;
/** Отрезок короче этого рисуется как есть. */
const MAX_PER_SEGMENT = BUCKETS * 2;
const GAP_WINDOW = 10;

interface Pt { x: number; y: number }

const finite = (v: number | null): v is number => v !== null && Number.isFinite(v);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** gapAfter[i] — между точкой i и i+1 ряда разрыв по времени. */
function gapsAfter(points: SparkPoint[], factor: number): boolean[] {
  const n = points.length;
  const gaps = new Array<boolean>(Math.max(0, n - 1)).fill(false);
  if (!Number.isFinite(factor) || n < 3) return gaps; // с одним шагом сравнивать не с чем
  const steps = points.slice(1).map((p, i) => p.ts - points[i].ts); // steps[i] — шаг между i и i+1
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] <= 0) continue;
    const near: number[] = [];
    for (let j = Math.max(0, i - GAP_WINDOW); j <= Math.min(steps.length - 1, i + GAP_WINDOW); j++) if (steps[j] > 0) near.push(steps[j]);
    gaps[i] = steps[i] > median(near) * factor;
  }
  return gaps;
}

/** Прореживание отрезка корзинами: из каждой — минимум и максимум (в порядке появления), плюс края отрезка. Пики остаются на месте. */
function thin(seg: { x: number; y: number; v: number }[]): { x: number; y: number }[] {
  if (seg.length <= MAX_PER_SEGMENT) return seg;
  const keep = new Set<number>([0, seg.length - 1]);
  for (let b = 0; b < BUCKETS; b++) {
    const from = Math.floor((b * seg.length) / BUCKETS);
    const to = Math.floor(((b + 1) * seg.length) / BUCKETS);
    let lo = from;
    let hi = from;
    for (let i = from; i < to; i++) {
      if (seg[i].v < seg[lo].v) lo = i;
      if (seg[i].v > seg[hi].v) hi = i;
    }
    keep.add(lo);
    keep.add(hi);
  }
  return [...keep].sort((a, b) => a - b).map(i => seg[i]);
}

function build(points: SparkPoint[], gapFactor: number): { line: string; area: string } | null {
  const valued = points.filter((p): p is { ts: number; value: number } => finite(p.value));
  if (valued.length < 2) return null;
  const t0 = valued[0].ts;
  const t1 = valued[valued.length - 1].ts;
  let min = Infinity;
  let max = -Infinity;
  for (const p of valued) {
    if (p.value < min) min = p.value;
    if (p.value > max) max = p.value;
  }
  const span = t1 - t0 || 1;
  // Половинки: max - min у значений порядка ±1.7e308 переполнялся бы в Infinity.
  const half = max / 2 - min / 2;
  const x = (ts: number) => ((ts - t0) / span) * W;
  const y = (v: number) => (half === 0 ? H / 2 : H - PAD - ((v / 2 - min / 2) / half) * (H - PAD * 2));

  // Отрезки считаются ДО прореживания: корзина не может склеить два отрезка через разрыв.
  const gaps = gapsAfter(points, gapFactor);
  const segments: { x: number; y: number; v: number }[][] = [];
  let cur: { x: number; y: number; v: number }[] = [];
  points.forEach((p, i) => {
    if (!finite(p.value)) {
      if (cur.length) segments.push(cur);
      cur = [];
      return;
    }
    cur.push({ x: x(p.ts), y: y(p.value), v: p.value });
    if (gaps[i]) {
      segments.push(cur);
      cur = [];
    }
  });
  if (cur.length) segments.push(cur);

  const f = (n: number) => n.toFixed(1);
  let line = "";
  let area = "";
  for (const raw of segments) {
    const seg = thin(raw);
    if (seg.length === 1) {
      line += `M ${f(seg[0].x)} ${f(seg[0].y)} h0 `; // нулевой отрезок + круглый конец = точка
      continue;
    }
    const d = seg.map((p, i) => `${i === 0 ? "M" : "L"} ${f(p.x)} ${f(p.y)}`).join(" ");
    line += `${d} `;
    area += `${d} L ${f(seg[seg.length - 1].x)} ${H} L ${f(seg[0].x)} ${H} Z `;
  }
  return { line, area };
}

/**
 * Спарклайн: свой SVG, без библиотеки графиков (график — намёк на форму тренда, а не инструмент
 * точного чтения). Растягивается на ширину карточки (preserveAspectRatio="none"), поэтому линия —
 * vector-effect="non-scaling-stroke", а одиночная точка — нулевой отрезок с круглым окончанием
 * (кружок, а не эллипс). Цвет — --accent-text: на белой карточке flame-tip даёт ~2:1.
 *
 * По X — время (ts), а не номер точки: пропущенный час виден разрывом. Диапазон X — от первой до
 * последней точки со значением; Y — от минимума до максимума ряда (нулевая отметка не обязательна).
 * Длинный отрезок (> 400 точек) прореживается корзинами с сохранением минимума и максимума —
 * всплеск остаётся на графике и в масштабе.
 */
export function Sparkline({ points, gapFactor = Infinity, label, className }: SparklineProps) {
  // id градиента уникален на странице: графиков много, общий id заставил бы их ссылаться друг на друга.
  const gid = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const path = useMemo(() => build(points, gapFactor), [points, gapFactor]);
  if (!path) return null;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className={cn("block h-12 w-full", className)}
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent-text)" stopOpacity=".3" />
          <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {path.area && <path d={path.area} fill={`url(#${gid})`} />}
      <path
        d={path.line}
        fill="none"
        stroke="var(--accent-text)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
