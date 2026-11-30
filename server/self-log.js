"use strict";
/**
 * Свой лог — только последние события этого процесса, в памяти. Из
 * постоянных данных у Admin только health-state.json и metrics.db — историю
 * запросов/действий по-прежнему нигде не хранит, тут важно «что пошло не
 * так только что», не история.
 */
const SELF_LOG_LIMIT = 200;
const selfLog = [];

function logSelf(level, message, meta) {
  selfLog.push({ id: selfLog.length + 1, ts: Date.now(), level, message, meta: meta || null });
  if (selfLog.length > SELF_LOG_LIMIT) selfLog.shift();
  const out = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  out(`[${level}]`, message, meta || "");
}

/** Последние limit записей (для /api/overview — 20). */
function recent(limit) {
  return selfLog.slice(-limit);
}

module.exports = { logSelf, recent };
