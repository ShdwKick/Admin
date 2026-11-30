"use strict";
/**
 * Вход в Admin: проверка SSO-токена браузера (JWKS, аудитория admin) и claim
 * admin. Токен браузера дальше не уходит никуда — к другим сервисам Admin
 * ходит по ADMIN_INTERNAL_KEY (см. services.js).
 */
const createAuthClient = require("../auth-client");

const AUTH_ISSUER = (process.env.AUTH_ISSUER || "").replace(/\/+$/, "");
const AUTH_CLIENT_ID = process.env.AUTH_CLIENT_ID || "admin";
const AUTH_BASE = (process.env.AUTH_BASE || AUTH_ISSUER).replace(/\/+$/, "");

let client = null;

/**
 * Создаёт клиента и прогревает JWKS. Вызывается из server.js уже после
 * проверки AUTH_ISSUER — auth-client без issuer бросает исключение.
 */
function init() {
  client = createAuthClient({
    issuer: AUTH_ISSUER,
    audience: AUTH_CLIENT_ID,
    jwksUrl: process.env.AUTH_JWKS_URL,
    clockSkew: process.env.AUTH_CLOCK_SKEW == null ? undefined : parseInt(process.env.AUTH_CLOCK_SKEW, 10),
  });
  client.warmup();
}

/** Требует не просто вход, а именно claim admin в токене (см. Auth/lib/tokens.js). */
async function requireAdmin(req) {
  const user = await client.userFromRequest(req);
  if (!user || !user.admin) return null;
  return user;
}

module.exports = { AUTH_ISSUER, AUTH_CLIENT_ID, AUTH_BASE, init, requireAdmin };
