"use strict";
/**
 * Health-check по расписанию — раз в HEALTH_CHECK_INTERVAL_MS дёргает
 * /internal/stats у каждого сервиса из SERVICES_JSON (та же проверка, что у
 * /api/overview) и, если хоть один не ответил, шлёт письмо всем админам (см.
 * Auth /internal/users, поле admin). Пока все живы — писем нет вовсе. Тот же
 * самый вызов заодно кормит метрики (см. metrics-db.js) — снимок стата уже в
 * руках, лишний HTTP-запрос к сервису ради истории не нужен.
 *
 * Флаг acknowledged («проблема известна, чинится») НИКОГДА не сбрасывается
 * сам при восстановлении сервисов — только вручную через /api/health-check/
 * acknowledge. Так и просили (см. README.md, раздел про health-check).
 */
const fs = require("fs");
const path = require("path");
const mailer = require("../mailer");
const { logSelf } = require("./self-log");
const { getServices, getAuthService, callService, fetchServiceStats } = require("./services");

/**
 * @param {object} opts
 * @param {string} opts.dataDir      каталог данных (health-state.json лежит тут)
 * @param {object} opts.metricsDb    см. metrics-db.js
 * @param {number} opts.intervalMs   HEALTH_CHECK_INTERVAL_MS
 * @param {number} opts.retentionDays METRICS_RETENTION_DAYS
 * @param {string} opts.publicUrl    PUBLIC_URL без хвостового слэша ("" — без ссылки в письме)
 * @returns {{state: object, run: () => Promise<void>, save: () => void, schedule: () => void}}
 */
function createHealthCheck({ dataDir, metricsDb, intervalMs, retentionDays, publicUrl }) {
  const HEALTH_STATE_PATH = path.join(dataDir, "health-state.json");
  const HEALTH_CHECK_INTERVAL_MS = intervalMs;
  const METRICS_RETENTION_DAYS = retentionDays;
  const PUBLIC_URL = publicUrl;
  const authService = getAuthService();

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Флаг acknowledged переживает рестарт/редеплой контейнера (иначе Watchtower
  // молча сбрасывал бы его при каждом обновлении образа, а обновления у Admin
  // частые) — единственное, что Admin пишет на диск. Формат простой настолько,
  // что для него не стали заводить SQLite ради одного объекта.
  let healthState = {
    acknowledged: false, acknowledgedBy: null, acknowledgedAt: null,
    lastCheckAt: null, lastResults: [], lastAlertSentAt: null,
  };
  try {
    healthState = { ...healthState, ...JSON.parse(fs.readFileSync(HEALTH_STATE_PATH, "utf8")) };
  } catch { /* первый запуск или файл повреждён — остаёмся на дефолте */ }

  function saveHealthState() {
    try { fs.writeFileSync(HEALTH_STATE_PATH, JSON.stringify(healthState)); }
    catch (e) { logSelf("error", "Не удалось сохранить health-state.json", { message: e.message }); }
  }

  async function sendHealthAlert(down) {
    if (!authService) { logSelf("error", "Health-check: не задан AUTH_SERVICE, письмо о недоступности не отправлено"); return; }
    let admins;
    try {
      const data = await callService(authService, "/internal/users");
      admins = (data.users || []).filter(u => u.admin && !u.disabled && u.email);
    } catch (e) {
      logSelf("error", "Health-check: не удалось получить список админов для письма", { message: e.message });
      return;
    }
    if (!admins.length) { logSelf("warn", "Health-check: недоступные сервисы есть, но ни одного админа с email — письмо некому слать"); return; }

    const overviewLink = PUBLIC_URL ? `${PUBLIC_URL}/#overview` : null;
    const rows = down.map(d => ({ name: d.name, reason: d.error || "недоступен" }));
    const subject = down.length === 1
      ? `BurningHouse: «${rows[0].name}» недоступен`
      : `BurningHouse: ${down.length} сервисов недоступны`;
    const html = `
      <p>Проверка сервисов BurningHouse обнаружила проблему:</p>
      <ul>${rows.map(r => `<li><b>${escapeHtml(r.name)}</b> — ${escapeHtml(r.reason)}</li>`).join("")}</ul>
      <p>Повторные письма приостановятся, если отметить проблему как известную в Admin${overviewLink ? ` (<a href="${escapeHtml(overviewLink)}">Обзор</a>)` : ""} — и возобновятся только когда кто-то из админов снимет эту отметку сам.</p>
    `;
    const text = `Проверка сервисов BurningHouse обнаружила проблему:\n${rows.map(r => `- ${r.name} — ${r.reason}`).join("\n")}\n\n` +
      `Повторные письма приостановятся, если отметить проблему как известную в Admin${overviewLink ? ` (${overviewLink})` : ""} — и возобновятся только когда админ снимет эту отметку сам.`;

    await Promise.all(admins.map(a => mailer.send({ to: a.email, subject, html, text })));
    healthState.lastAlertSentAt = Date.now();
    saveHealthState();
    logSelf("warn", "Health-check: письмо о недоступности отправлено", { down: down.map(d => d.id), to: admins.map(a => a.email) });
  }

  // Проверка (и по расписанию, и вручную) и снимок метрик смотрят в сеть, а не
  // в кэш callService: наблюдаем реальное состояние, а не обслуживаем экран.
  async function runHealthCheck() {
    const results = await Promise.all(getServices().map(s => fetchServiceStats(s, { cache: false })));
    const down = results.filter(r => !r.ok);
    const ts = Date.now();

    // Метрики (см. план «Метрики») — тот же results, что уже дёрнут для
    // health-check, второй сетевой поход к сервисам не нужен. Недоступный
    // сервис просто не оставляет снимка за этот час (r.ok === false) — дыра в
    // графике честнее, чем протащить в историю выдуманный ноль.
    for (const r of results) {
      if (r.ok) metricsDb.insertMetricsSnapshot(r.id, ts, JSON.stringify(r.stats));
    }
    metricsDb.pruneOldMetrics(ts - METRICS_RETENTION_DAYS * 24 * 60 * 60 * 1000);

    healthState.lastCheckAt = ts;
    healthState.lastResults = results.map(r => ({ id: r.id, name: r.name, ok: r.ok, error: r.error || null }));
    saveHealthState();
    if (!down.length) return;
    if (healthState.acknowledged) {
      logSelf("info", "Health-check: есть недоступные сервисы, но проблема отмечена как известная — письмо не шлём", { down: down.map(d => d.id) });
      return;
    }
    await sendHealthAlert(down);
  }

  function schedule() {
    // Первая проверка — вскоре после старта (не мгновенно: даём auth.warmup()
    // и самим сервисам время подняться при одновременном докатывании стека),
    // дальше — раз в HEALTH_CHECK_INTERVAL_MS. setInterval, не рекурсивный
    // setTimeout: карта дежурства не должна дрейфовать от времени самого
    // запроса — раз в час значит раз в час, а не «час после конца предыдущего».
    setTimeout(() => { runHealthCheck().catch(e => logSelf("error", "Health-check упал", { message: e.message, stack: e.stack })); }, 15000);
    setInterval(() => { runHealthCheck().catch(e => logSelf("error", "Health-check упал", { message: e.message, stack: e.stack })); }, HEALTH_CHECK_INTERVAL_MS);
  }

  // state — тот же объект, что мутируют роуты (health.state.acknowledged = …).
  return { state: healthState, run: runHealthCheck, save: saveHealthState, schedule };
}

module.exports = { createHealthCheck };
