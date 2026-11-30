"use strict";
/**
 * Метрики: история /internal/stats по времени.
 *
 * Первая настоящая база у Admin — один снимок в час на сервис, тем же
 * вызовом, что уже делает health-check (см. health-check.js).
 * stats_json — весь ответ /internal/stats целиком, не разложен по колонкам:
 * набор полей у каждого сервиса свой и меняется (см. Puzzle/Auth/Movies/
 * Trip/Финансы — у каждого разные ключи), разбирать их тут заранее незачем —
 * JSON и фильтрация "что число, что нет" на фронте дешевле, чем ALTER TABLE
 * при каждой новой цифре в каком-то сервисе.
 */
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

/** Открывает (и при первом запуске создаёт) metrics.db в dataDir. */
function openMetricsDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, "metrics.db"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS metrics_snapshots (
      id          INTEGER PRIMARY KEY,
      service_id  TEXT NOT NULL,
      ts          INTEGER NOT NULL,
      stats_json  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_metrics_service_ts ON metrics_snapshots(service_id, ts);
  `);
  // Каждый вызов готовит свой db.prepare() заново, а не кэширует стейтмент на
  // весь процесс (в отличие от остальных сервисов семьи, см. Puzzle/server.js
  // stmt.*) — так надёжнее именно для этой таблицы: снимок пишется раз в час,
  // первое обращение приходит спустя добрый десяток секунд после старта
  // процесса, а стейтмент, подготовленный при старте модуля и ни разу не
  // использованный до этого момента, в связке с --experimental-sqlite на
  // практике зависал намертво на .run() безо всякой ошибки при первом же
  // обращении после такой паузы (воспроизведено вживую при отладке этой
  // правки — см. README.md, раздел «Метрики»). Раз в час —
  // не тот случай, где стоит держать стейтмент прогретым ради микросекунд
  // экономии, а вот зависшая история метрик — уже реальная цена.
  // Не выносить db.prepare() наружу этих функций.
  function insertMetricsSnapshot(serviceId, ts, statsJson) {
    db.prepare("INSERT INTO metrics_snapshots (service_id, ts, stats_json) VALUES (?, ?, ?)").run(serviceId, ts, statsJson);
  }
  function metricsSnapshotsSince(serviceId, since) {
    return db.prepare("SELECT ts, stats_json FROM metrics_snapshots WHERE service_id = ? AND ts >= ? ORDER BY ts").all(serviceId, since);
  }
  function pruneOldMetrics(before) {
    db.prepare("DELETE FROM metrics_snapshots WHERE ts < ?").run(before);
  }
  return { insertMetricsSnapshot, metricsSnapshotsSince, pruneOldMetrics };
}

module.exports = { openMetricsDb };
