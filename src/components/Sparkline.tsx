import { useId } from "react";
import { cn } from "../lib/utils";

/**
 * Одна точка ряда. value === null — «в этот момент значения нет» (снимок не
 * прочитан или поля в нём не было): это РАЗРЫВ линии, а не ноль.
 */
export interface SparkPoint {
  ts: number;
  value: number | null;
}

interface SparklineProps {
  /** Ряд по возрастанию ts. Нужно минимум две точки со значением — иначе рисовать нечего (вернётся null). */
  points: SparkPoint[];
  /** Если между соседними точками со значением больше gapMs — линия рвётся (сервис молчал, снимков нет). По умолчанию не рвётся. */
  gapMs?: number;
  /** Текстовая замена графика для чтения с экрана. */
  label: string;
  className?: string;
}

const W = 220;
const H = 56;
const PAD = 4;
/** Больше точек на отрезке, чем есть смысла показать в 220 единицах ширины: прореживаем шагом. */
const MAX_PER_SEGMENT = 400;

interface Pt { x: number; y: number }

/**
 * Спарклайн: свой SVG, без библиотеки графиков (точек мало, график — намёк на форму тренда, а не
 * инструмент точного чтения). Растягивается на ширину карточки (preserveAspectRatio="none"), поэтому
 * линия — vector-effect="non-scaling-stroke", а одиночная точка — нулевой отрезок с круглым
 * окончанием (кружок, а не эллипс). Цвет — --accent-text: на белой карточке flame-tip даёт ~2:1.
 *
 * По X — время (ts), а не номер точки: пропущенный час виден как разрыв. Диапазон X — от первой до
 * последней точки со значением; диапазон Y — от минимума до максимума ряда (нулевая отметка не
 * обязательна, как в старом экране). Постоянный ряд рисуется по центру.
 */
export function Sparkline({ points, gapMs = Infinity, label, className }: SparklineProps) {
  // id градиента уникален на странице: графиков много, общий id заставил бы их ссылаться друг на друга.
  const gid = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const valued = points.filter((p): p is { ts: number; value: number } => p.value !== null);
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
  const range = max - min;
  const x = (ts: number) => ((ts - t0) / span) * W;
  const y = (v: number) => (range === 0 ? H / 2 : H - PAD - ((v - min) / range) * (H - PAD * 2));

  // Отрезки: разрыв — пустая точка в ряду или слишком большой промежуток по времени.
  const segments: Pt[][] = [];
  let cur: Pt[] = [];
  let prevTs: number | null = null;
  for (const p of points) {
    if (p.value === null) {
      if (cur.length) segments.push(cur);
      cur = [];
      prevTs = null;
      continue;
    }
    if (prevTs !== null && p.ts - prevTs > gapMs && cur.length) {
      segments.push(cur);
      cur = [];
    }
    cur.push({ x: x(p.ts), y: y(p.value) });
    prevTs = p.ts;
  }
  if (cur.length) segments.push(cur);

  const f = (n: number) => n.toFixed(1);
  let line = "";
  let area = "";
  for (let seg of segments) {
    if (seg.length > MAX_PER_SEGMENT) {
      const step = Math.ceil(seg.length / MAX_PER_SEGMENT);
      const thin = seg.filter((_, i) => i % step === 0);
      if (thin[thin.length - 1] !== seg[seg.length - 1]) thin.push(seg[seg.length - 1]);
      seg = thin;
    }
    if (seg.length === 1) {
      line += `M ${f(seg[0].x)} ${f(seg[0].y)} h0 `; // нулевой отрезок + круглый конец = точка
      continue;
    }
    const d = seg.map((p, i) => `${i === 0 ? "M" : "L"} ${f(p.x)} ${f(p.y)}`).join(" ");
    line += `${d} `;
    area += `${d} L ${f(seg[seg.length - 1].x)} ${H} L ${f(seg[0].x)} ${H} Z `;
  }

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
      {area && <path d={area} fill={`url(#${gid})`} />}
      <path
        d={line}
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
