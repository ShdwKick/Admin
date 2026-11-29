"use strict";
/**
 * Фронт админки. Никакого фреймворка — как и в остальных сервисах
 * BurningHouse, обычный DOM и fetch. Кто админ, фронт не решает сам: он
 * просто дёргает защищённый /api/overview и по 403 понимает, что доступа нет
 * (см. Auth/INTEGRATION.md — claim admin проверяется на бэкенде, не на фронте).
 *
 * Навигация — хэш, как у Movies/Trip ("SPA с маршрутизацией по хэшу"):
 *   #overview            — сетка карточек сервисов (по умолчанию)
 *   #users               — управление пользователями
 *   #service/<id>/<tab>  — подробности одного сервиса: статистика (всегда
 *                           видна) + подвкладки rooms/library/logs
 *                           (см. DETAIL_TABS) — раньше все три шли одним
 *                           длинным списком на странице сервиса, но когда у
 *                           Movies под «Библиотекой» набралось пять разных
 *                           инструментов, читать это стало неудобно.
 *                           <tab> необязателен и по умолчанию — rooms.
 */
(async function () {
  const app = document.getElementById("app");
  const appbar = document.getElementById("appbar");
  const whoName = document.getElementById("whoName");
  const accountBtn = document.getElementById("accountBtn");
  const logoutBtn = document.getElementById("logoutBtn");

  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ───────────────────────── тема ─────────────────────────
  // Тот же приём, что у Trip/Movies/Финансов: data-theme на <html>,
  // localStorage — на этот сервис, CSS-переменные (--dawn-1/2 и
  // :root[data-theme="light"]) уже были готовы в styles.css/brand.css,
  // не хватало только кнопки и этого переключателя. До auth и любых await —
  // чтобы применилось на первом кадре, а не после /api/config и SSO.
  const SUN = '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const themeBtn = document.getElementById("themeBtn");
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("admin.theme", theme);
    themeBtn.innerHTML = theme === "dark" ? SUN : MOON;
  }
  themeBtn.onclick = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  applyTheme(localStorage.getItem("admin.theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));

  window.addEventListener("scroll", () => appbar.classList.toggle("scrolled", window.scrollY > 4), { passive: true });

  const cfg = await (await fetch("/api/config")).json();
  const auth = createAuthClient({
    authBase: cfg.authBase,
    clientId: cfg.clientId,
    redirectUri: location.origin + location.pathname,
    storagePrefix: "admin",
  });

  await auth.handleRedirect();

  if (!auth.isAuthenticated()) return showLoginGate();

  // Показываем сразу по факту входа, не дожидаясь проверки claim admin —
  // иначе у залогиненного, но не-админа, нет кнопки выйти вообще никак.
  const user = auth.getUser() || {};
  whoName.textContent = user.name || user.username || "";
  whoName.style.display = "";
  accountBtn.style.display = "";
  accountBtn.onclick = () => window.open(auth.accountUrl(), "_blank", "noopener");
  logoutBtn.style.display = "";
  logoutBtn.onclick = () => auth.logout();

  class ForbiddenError extends Error {}
  async function api(path, opts) {
    let res;
    try {
      res = await auth.fetch(path, opts);
    } catch (e) {
      if (e.name === "AuthRequiredError") return showLoginGate(), Promise.reject(e);
      throw e;
    }
    if (res.status === 403) throw new ForbiddenError();
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
  }

  function showLoginGate() {
    whoName.style.display = "none";
    accountBtn.style.display = "none";
    logoutBtn.style.display = "none";
    app.innerHTML = `
      <div class="bh-gate">
        <p>Аналитика, логи и управление ролями по сервисам BurningHouse.
        Вход — тем же аккаунтом, что и везде.</p>
        <button class="bh-btn" id="loginBtn">Войти</button>
      </div>`;
    document.getElementById("loginBtn").onclick = () => auth.login();
  }

  function showForbiddenGate() {
    app.innerHTML = `
      <div class="bh-gate">
        <p>Вы вошли как «${escapeHtml(user.name || user.username || "")}», но у этого аккаунта
        нет доступа в Админку.</p>
      </div>`;
  }

  // Пробный запрос заодно проверяет доступ (403 → showForbiddenGate).
  try {
    await api("/api/overview");
  } catch (e) {
    if (e instanceof ForbiddenError) return showForbiddenGate();
    if (e.name === "AuthRequiredError") return; // showLoginGate уже вызван внутри api()
    app.innerHTML = `<div class="bh-empty error">Не удалось загрузить: ${escapeHtml(e.message)}</div>`;
    return;
  }

  // Таймер поллинга статуса скана библиотеки, пока он идёт (см.
  // wireLibraryScan) — один на всё приложение, чистится в render() ниже при
  // уходе со страницы сервиса. Объявлены здесь, а не рядом с
  // renderServiceDetail — на них ссылается render(), который вызывается
  // синхронно из renderShell() ниже, ещё до того, как исполнение дошло бы до
  // объявления этих let дальше по файлу (иначе ReferenceError: temporal dead zone).
  let scanTimer = null;
  // Таймер автообновления логов (см. wireLogs) — так же один на всё
  // приложение и чистится в render() при уходе со страницы сервиса.
  let logTimer = null;
  // Поллинг бейджа «N на модерации» (карточка на «Обзоре» + вкладка
  // «Модерация» на странице сервиса) — тот же принцип, что у scanTimer/
  // logTimer: один на всё приложение, объявлен до renderShell() (иначе TDZ),
  // чистится в render() при уходе со страницы. Только он не перерисовывает
  // всю страницу целиком (это сбросило бы, например, набранный запрос на
  // вкладке «Импорт» или отмеченные чекбоксы в очереди) — патчит точечно
  // только карточки/бейдж, дальше см. renderOverview/renderServiceDetail.
  let moderationPollTimer = null;
  const MODERATION_POLL_MS = 30000;
  // Выбранный диапазон вкладки «Метрики» (см. renderMetrics) — переживает
  // только текущую сессию вкладки в браузере, не localStorage: это не
  // настройка, а сиюминутный выбор «сейчас смотрю за 7/30/90 дней».
  let metricsDays = 30;
  // Список подвкладок страницы сервиса (см. renderServiceDetail) — тоже
  // нужен ДО renderShell(): на него ссылается currentRoute(), которую
  // render() вызывает синхронно при первом заходе, ещё до объявления
  // const дальше по файлу.
  const DETAIL_TABS = ["rooms", "library", "import", "moderation", "feedback", "logs"];

  renderShell();

  /* ---------- маршрутизация по хэшу ---------- */

  function currentRoute() {
    const h = location.hash.replace(/^#/, "");
    if (h.startsWith("service/")) {
      const rest = decodeURIComponent(h.slice("service/".length));
      const slash = rest.indexOf("/");
      const id = slash === -1 ? rest : rest.slice(0, slash);
      const tab = slash === -1 ? "" : rest.slice(slash + 1);
      return { view: "service", id, tab: DETAIL_TABS.includes(tab) ? tab : "rooms" };
    }
    if (h === "users") return { view: "users" };
    if (h === "metrics") return { view: "metrics" };
    return { view: "overview" };
  }

  function renderShell() {
    app.innerHTML = `
      <div class="bh-tabs">
        <button class="bh-tab" data-tab="overview">Обзор</button>
        <button class="bh-tab" data-tab="metrics">Метрики</button>
        <button class="bh-tab" data-tab="users">Пользователи</button>
      </div>
      <div id="tabBody"></div>
    `;
    const tabs = [...app.querySelectorAll(".bh-tab")];
    const body = document.getElementById("tabBody");
    tabs.forEach(t => t.onclick = () => { location.hash = t.dataset.tab; });

    async function render() {
      // Уходим со страницы сервиса — глушим поллинг скана библиотеки (см.
      // wireLibraryScan), иначе таймер продолжит дёргать api() и писать в
      // #libraryScan, которого уже нет в DOM после следующего innerHTML.
      if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
      if (logTimer) { clearInterval(logTimer); logTimer = null; }
      if (moderationPollTimer) { clearInterval(moderationPollTimer); moderationPollTimer = null; }
      const route = currentRoute();
      tabs.forEach(t => t.classList.toggle("is-active", t.dataset.tab === (route.view === "service" ? null : route.view)));
      body.innerHTML = `<div class="bh-empty">Загрузка…</div>`;
      try {
        if (route.view === "service") return await renderServiceDetail(body, route.id, route.tab);
        if (route.view === "users") return await renderUsers(body);
        if (route.view === "metrics") return await renderMetrics(body);
        return await renderOverview(body);
      } catch (e) {
        if (e instanceof ForbiddenError) return showForbiddenGate();
        if (e.name === "AuthRequiredError") return;
        body.innerHTML = `<div class="bh-empty error">Ошибка: ${escapeHtml(e.message)}</div>`;
      }
    }
    window.addEventListener("hashchange", render);
    render();
  }

  /* ---------- Обзор ---------- */

  async function renderOverview(body) {
    const data = await api("/api/overview");
    if (!data.services.length) { body.innerHTML = `<div class="bh-empty">Сервисы не настроены (SERVICES_JSON)</div>`; return; }
    body.innerHTML = `<div id="healthBanner"></div><div class="bh-grid" id="overviewGrid">${data.services.map(cardHtml).join("")}</div>`;
    wireHealthBanner();

    // Бейдж «N на модерации» на карточках иначе виден только тем, кто зашёл
    // на «Обзор» уже после того, как что-то попало в очередь — обновляем его
    // тут же, пока страница открыта, вместо того чтобы ждать ручного F5.
    moderationPollTimer = setInterval(async () => {
      const grid = document.getElementById("overviewGrid");
      if (!grid) return; // ушли со страницы, пока ждали интервал
      let fresh;
      try { fresh = await api("/api/overview"); } catch { return; } // тихо: это фон, не основной запрос страницы
      grid.innerHTML = fresh.services.map(cardHtml).join("");
    }, MODERATION_POLL_MS);
  }

  /** Баннер health-check (см. Admin/server.js runHealthCheck) — раз в час
      сервер сам проверяет доступность всех сервисов и шлёт письмо админам,
      если кто-то не отвечает; тут просто показываем то же состояние и даём
      кнопки «Проверить сейчас» / отметить проблему известной. Отметка не
      снимается сама при восстановлении сервиса — так и просили: письма
      возобновляются только когда админ явно снимет отметку. */
  async function wireHealthBanner() {
    const el = document.getElementById("healthBanner");
    if (!el) return; // ушли со страницы, пока грузилось

    async function load() {
      let state;
      try {
        state = await api("/api/health-check");
      } catch {
        el.innerHTML = ""; // необязательная фича — молча не показываем баннер, если ручка недоступна
        return;
      }
      const down = (state.lastResults || []).filter(r => !r.ok);
      const checkedAt = state.lastCheckAt ? new Date(state.lastCheckAt).toLocaleString("ru-RU") : null;

      const ackBtnHtml = down.length
        ? `<button class="bh-btn ${state.acknowledged ? "" : "danger"}" id="healthAckBtn">${state.acknowledged ? "Возобновить оповещения" : "Отметить как известную проблему"}</button>`
        : (state.acknowledged ? `<button class="bh-btn" id="healthAckBtn">Снять отметку «известная проблема»</button>` : "");

      let banner = "";
      if (down.length) {
        const list = down.map(d => `${escapeHtml(d.name)} — ${escapeHtml(d.error || "недоступен")}`).join("; ");
        banner = state.acknowledged
          ? `<div class="bh-alert">Известная проблема (письма приостановлены): ${list}. Отметил ${escapeHtml(state.acknowledgedBy || "—")} ${state.acknowledgedAt ? new Date(state.acknowledgedAt).toLocaleString("ru-RU") : ""}.</div>`
          : `<div class="bh-alert danger">Недоступны: ${list}</div>`;
      } else if (state.acknowledged) {
        banner = `<div class="bh-alert">Все сервисы отвечают, но отметка «известная проблема» всё ещё стоит — можно снять.</div>`;
      }

      el.innerHTML = `
        ${banner}
        <div class="bh-toolbar" style="margin-top:${banner ? ".5rem" : "0"}">
          ${ackBtnHtml}
          <button class="bh-btn" id="healthRunBtn">Проверить сейчас</button>
          <span class="bh-empty" style="padding:0">${checkedAt ? `Проверено: ${checkedAt}` : "Ещё не проверялось"}</span>
        </div>
      `;

      const ackBtn = document.getElementById("healthAckBtn");
      if (ackBtn) ackBtn.onclick = async () => {
        ackBtn.disabled = true;
        try {
          await api("/api/health-check/acknowledge", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !state.acknowledged }),
          });
          await load();
        } catch (e) { alert("Не получилось: " + e.message); ackBtn.disabled = false; }
      };
      document.getElementById("healthRunBtn").onclick = async () => {
        const btn = document.getElementById("healthRunBtn");
        btn.disabled = true;
        btn.textContent = "Проверяю…";
        try { await api("/api/health-check/run", { method: "POST" }); await load(); }
        catch (e) { alert("Не получилось: " + e.message); btn.disabled = false; btn.textContent = "Проверить сейчас"; }
      };
    }

    await load();
  }

  function cardHtml(s) {
    if (!s.ok) {
      return `<a class="bh-card" href="#service/${encodeURIComponent(s.id)}">
        <h3><span class="bh-dot down"></span>${escapeHtml(s.name)}</h3>
        <div class="bh-error">${escapeHtml(s.error)}</div>
      </a>`;
    }
    // Сокращённый список — 5 первых показателей, остальное на странице сервиса.
    // pendingModeration тоже исключаем — оно уже показано отдельным бейджем
    // чуть ниже (pendingBadge), иначе то же число дублировалось бы ещё и
    // голой строкой статистики.
    const entries = Object.entries(s.stats || {}).filter(([k]) => k !== "ok" && k !== "pendingModeration");
    const rows = entries.slice(0, 5).map(([k, v]) =>
      `<div class="bh-stat-row"><span>${escapeHtml(k)}</span><b>${v === null || v === undefined ? "—" : escapeHtml(String(v))}</b></div>`
    ).join("");
    const more = entries.length > 5 ? `<div class="bh-stat-row"><span>ещё ${entries.length - 5}…</span></div>` : "";
    // Бейдж «N на модерации» (см. правку «Уведомления о модерации в
    // Admin») — сервис сам решает, класть ли pendingModeration в /internal/
    // stats (сейчас только Puzzle); у остальных поля просто нет, и бейдж не
    // рисуется — тот же принцип opt-in, что у вкладки «Модерация» ниже.
    const pending = Number(s.stats?.pendingModeration) || 0;
    const pendingBadge = pending ? ` <span class="bh-badge warn dot" title="${pending} на модерации">${pending}</span>` : "";
    return `<a class="bh-card" href="#service/${encodeURIComponent(s.id)}">
      <h3><span class="bh-dot ok"></span>${escapeHtml(s.name)}${pendingBadge}</h3>
      ${rows || '<div class="bh-stat-row"><span>—</span></div>'}${more}
    </a>`;
  }

  /* ---------- Метрики: история /internal/stats по времени ----------
   * см. план «Метрики» — решили начать с простого дашборда прямо тут, а не
   * с Grafana: данных пока немного, а Admin и так уже дёргает /internal/stats
   * у каждого сервиса (см. cardHtml/statsAndChartHtml) — тут те же самые
   * числа, только с историей (Admin/server.js копит их раз в час в свою
   * metrics.db, см. runHealthCheck). Один спарклайн-график на каждое
   * числовое поле последнего снимка — сервисы это простые счётчики
   * (пользователи/комнаты/пазлы и т.п.), у которых почти всегда нет
   * «плохого» направления, поэтому тренд — просто число со стрелкой, без
   * зелёного/красного (см. sparkCardHtml: не гадаем, рост это хорошо или
   * плохо для конкретного поля). */

  const METRICS_RANGES = [7, 30, 90];

  async function renderMetrics(body) {
    body.innerHTML = `
      <div class="bh-toolbar">
        ${METRICS_RANGES.map(d => `<button class="bh-btn ${d === metricsDays ? "is-active" : ""}" data-days="${d}">${d} дней</button>`).join("")}
      </div>
      <div id="metricsBody"><div class="bh-empty">Загрузка…</div></div>
    `;
    for (const btn of body.querySelectorAll("[data-days]")) {
      btn.onclick = () => { metricsDays = Number(btn.dataset.days); renderMetrics(body); };
    }
    const el = document.getElementById("metricsBody");

    let data;
    try {
      data = await api(`/api/metrics?days=${metricsDays}`);
    } catch (e) {
      el.innerHTML = `<div class="bh-empty error">Не удалось загрузить: ${escapeHtml(e.message)}</div>`;
      return;
    }
    if (!data.services.length) { el.innerHTML = `<div class="bh-empty">Сервисы не настроены (SERVICES_JSON)</div>`; return; }
    el.innerHTML = data.services.map(serviceMetricsHtml).join("");
  }

  function serviceMetricsHtml(s) {
    const points = s.points || [];
    const latest = points[points.length - 1];
    const head = `<div class="bh-section-title">${escapeHtml(s.name)}</div>`;
    if (!latest) return `${head}<div class="bh-empty">Пока нет ни одного снимка — появится после ближайшего health-check (раз в час).</div>`;

    // Числовые поля последнего снимка — тот же критерий "typeof v === 'number'",
    // что и statsAndChartHtml выше, ради того же деления «график/просто значение».
    // Поле, которого нет в latest (сервис перестал его отдавать), в списке
    // не появится — это ожидаемо, не ошибка.
    const fields = Object.keys(latest).filter(k => k !== "ts" && typeof latest[k] === "number");
    if (!fields.length) return `${head}<div class="bh-empty">У сервиса нет числовых показателей для графика.</div>`;
    return `${head}<div class="bh-spark-grid">${fields.map(f => sparkCardHtml(f, points)).join("")}</div>`;
  }

  function sparkCardHtml(field, points) {
    // Поле могло появиться у сервиса не с самого начала выбранного диапазона
    // (новая цифра в /internal/stats) — берём только те точки, где оно
    // реально было числом, а не тянем весь points как есть.
    const values = points.filter(p => typeof p[field] === "number").map(p => p[field]);
    const last = values[values.length - 1];
    if (values.length < 2) {
      return `<div class="bh-spark-card">
        <div class="label">${escapeHtml(field)}</div>
        <div class="value">${escapeHtml(String(last))}</div>
        <div class="hint">данные ещё копятся</div>
      </div>`;
    }
    const first = values[0];
    const delta = last - first;
    // Рост от нуля — делить не на что, показываем абсолютную разницу вместо %.
    const pct = first !== 0 ? Math.round(delta / Math.abs(first) * 100) : null;
    const arrow = delta > 0 ? "▲" : delta < 0 ? "▼" : "·";
    const trendText = pct === null
      ? `${arrow} ${delta > 0 ? "+" : ""}${delta}`
      : `${arrow} ${pct > 0 ? "+" : ""}${pct}%`;
    return `<div class="bh-spark-card">
      <div class="label">${escapeHtml(field)}</div>
      ${sparklineSvg(values)}
      <div class="bh-spark-foot">
        <b class="value">${escapeHtml(String(last))}</b>
        <span class="trend">${trendText}</span>
      </div>
    </div>`;
  }

  // Свой SVG вместо библиотеки графиков — тот же приём, что уже есть в
  // семье BurningHouse (см. Финансов/assets/app.js, drawDynChart): точек
  // мало (максимум ~90 при дневном диапазоне 90д), полноценный движок ради
  // этого не нужен. preserveAspectRatio="none" — растягиваем на всю
  // карточку, это не график для точного чтения значений, а спарклайн-намёк
  // на форму тренда, id градиента — со счётчиком: на странице одновременно
  // много таких SVG, общий id="dg" (как в Финансах, там график всегда один)
  // тут бы путал, на какой path какой градиент ссылается.
  let sparkGradientSeq = 0;
  function sparklineSvg(values) {
    const w = 220, h = 56, pad = 4;
    const max = Math.max(...values), min = Math.min(...values);
    const range = max - min || 1;
    const step = values.length > 1 ? w / (values.length - 1) : w;
    const pts = values.map((v, i) => [i * step, h - pad - ((v - min) / range) * (h - pad * 2)]);
    const line = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
    const area = `${line} L ${w} ${h} L 0 ${h} Z`;
    const gid = `bhSpark${sparkGradientSeq++}`;
    return `<svg class="bh-metric-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="var(--flame-tip)" stop-opacity=".3"/>
        <stop offset="1" stop-color="var(--flame-tip)" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="var(--flame-tip)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  /* ---------- Подробности сервиса: статистика + график + комнаты + логи ---------- */

  const ROOM_STATUS = { planning: "в планах", active: "в процессе", done: "завершена" };
  const LOG_RANK = { info: 0, warn: 1, error: 2 };

  const DETAIL_TAB_LABELS = { rooms: "Комнаты", library: "Библиотека", import: "Импорт", moderation: "Модерация", feedback: "Обратная связь", logs: "Логи" };
  // Какие сервисы реально поддерживают вкладку — те же условия, что и в
  // ветках renderServiceDetail ниже (library: Movies/Puzzle, import/
  // moderation/feedback: только Puzzle), просто вынесенные наверх, чтобы
  // таб-бар не показывал вкладки-заглушки для сервисов, которым они не
  // подходят. «Комнаты» намеренно не фильтруются тут: поддержка проверяется
  // не по id, а по тому, ответит ли /internal/rooms (см. loadRooms) — так
  // сервис может завести комнаты позже без правки этого списка.
  const TAB_SUPPORTED = {
    rooms: () => true,
    library: id => id === "movies" || id === "puzzle",
    import: id => id === "puzzle",
    moderation: id => id === "puzzle",
    feedback: id => id === "puzzle",
    logs: () => true,
  };

  /** Точечно обновляет бейдж «N на модерации» у вкладки «Модерация» текущей
      страницы сервиса — вызывается сразу после approve/reject/delete внутри
      самих очередей (wireModerationQueue/wireRoomUploadQueue/
      wireCategoryModerationQueue), чтобы число не ждало следующего тика
      moderationPollTimer. Молча ничего не делает, если бейджа сейчас нет на
      экране (ушли со страницы, или сервис не поддерживает вкладку). */
  async function refreshModerationBadge(id) {
    const tabLink = document.querySelector('#detailTabs a[href$="/moderation"]');
    if (!tabLink) return;
    let fresh;
    try { fresh = await api(`/api/services/${encodeURIComponent(id)}/stats`); } catch { return; }
    const n = Number(fresh.stats?.pendingModeration) || 0;
    tabLink.innerHTML = `${DETAIL_TAB_LABELS.moderation}${n ? ` <span class="bh-badge warn dot" title="${n} на модерации">${n}</span>` : ""}`;
  }

  /** id → объект пользователя Auth (username и т.п.), для модалки фото на
      модерации (см. openPhotoModal ниже) — там ownerUserId голый UUID, а
      хочется сразу видеть логин, если фото грузил залогиненный человек, а не
      анонимно/с устройства без аккаунта. Список пользователей меняется редко,
      а очередь модерации перезапрашивается на каждое approve/reject — грузим
      /api/users один раз за сессию вкладки и переиспользуем, а не дёргаем на
      каждое действие. Молча отдаёт пустую карту при ошибке — имя тут не
      критично, страница модерации не должна падать из-за него. */
  let usersMapPromise = null;
  async function getUsersMap() {
    if (!usersMapPromise) {
      usersMapPromise = api("/api/users")
        .then(d => new Map((d.users || []).map(u => [u.id, u])))
        .catch(() => new Map());
    }
    return usersMapPromise;
  }
  /** Строка «Загрузил» в модалке фото — логин, если ownerUserId резолвится
      в реального пользователя Auth, иначе просто голый UUID (или «—» для
      анонимной загрузки без аккаунта). */
  function uploaderFieldHtml(ownerUserId, usersMap) {
    if (!ownerUserId) return `<code>—</code>`;
    const u = usersMap.get(ownerUserId);
    return u
      ? `${escapeHtml(u.username)} <code>${escapeHtml(ownerUserId)}</code>`
      : `<code>${escapeHtml(ownerUserId)}</code>`;
  }

  /** Подробности сервиса теперь на подвкладках (#service/<id>/<tab>) — у
      Movies под «Библиотекой» скопилось пять разных инструментов (скан,
      очередь докачки, ключи poiskkino, импорт подборок, удаление фильма),
      и держать их вперемешку со статистикой/комнатами/логами одним долгим
      списком стало неудобно читать. Статистика — единственное, что видно
      всегда: это общая сводка по сервису, а не часть какого-то одного
      инструмента. */
  async function renderServiceDetail(body, id, tab) {
    let s;
    try {
      s = await api(`/api/services/${encodeURIComponent(id)}/stats`);
    } catch (e) {
      body.innerHTML = `<a class="bh-back" href="#overview">← Обзор</a><div class="bh-empty error">Не удалось загрузить: ${escapeHtml(e.message)}</div>`;
      return;
    }

    // Бейдж «N на модерации» (см. правку «Уведомления о модерации в
    // Admin») — на вкладке «Модерация», не только на карточке в обзоре:
    // сюда заходят и напрямую по ссылке, минуя обзор, бейдж должен быть
    // виден в обоих местах независимо.
    const pendingModeration = Number(s.stats?.pendingModeration) || 0;
    body.innerHTML = `
      <a class="bh-back" href="#overview">← Обзор</a>
      <div class="bh-detail-head">
        <span class="bh-dot ${s.ok ? "ok" : "down"}"></span>
        <h2>${escapeHtml(s.name || id)}</h2>
      </div>
      ${s.ok ? statsAndChartHtml(s.stats) : `<div class="bh-empty">Сервис недоступен: ${escapeHtml(s.error || "")}</div>`}

      <div class="bh-tabs bh-subtabs" id="detailTabs">
        ${DETAIL_TABS.filter(t => TAB_SUPPORTED[t](id)).map(t => `<a class="bh-tab ${t === tab ? "is-active" : ""}" href="#service/${encodeURIComponent(id)}/${t}">${DETAIL_TAB_LABELS[t]}${t === "moderation" && pendingModeration ? ` <span class="bh-badge warn dot" title="${pendingModeration} на модерации">${pendingModeration}</span>` : ""}</a>`).join("")}
      </div>
      <div id="detailTabBody"></div>
    `;

    // Бейдж «N на модерации» у самой вкладки — точечно обновляем только его,
    // не всю страницу целиком: полный ререндер сбросил бы то, что админ уже
    // делает на текущей вкладке (набранный запрос в «Импорте», отмеченные
    // чекбоксы в очереди и т.п.). См. moderationPollTimer на «Обзоре» — тот
    // же принцип, тут просто другая цель патча.
    if (TAB_SUPPORTED.moderation(id)) {
      moderationPollTimer = setInterval(async () => {
        const tabLink = document.querySelector('#detailTabs a[href$="/moderation"]');
        if (!tabLink) return; // ушли со страницы сервиса, пока ждали интервал
        let fresh;
        try { fresh = await api(`/api/services/${encodeURIComponent(id)}/stats`); } catch { return; }
        const n = Number(fresh.stats?.pendingModeration) || 0;
        tabLink.innerHTML = `${DETAIL_TAB_LABELS.moderation}${n ? ` <span class="bh-badge warn dot" title="${n} на модерации">${n}</span>` : ""}`;
      }, MODERATION_POLL_MS);
    }

    const tabBody = document.getElementById("detailTabBody");
    if (tab === "rooms") {
      tabBody.innerHTML = `<div id="detailRooms"><div class="bh-empty">Загрузка…</div></div>`;
      loadRooms(id, s.baseUrl);
    } else if (tab === "library" && id === "movies") {
      tabBody.innerHTML = `
        <div class="bh-section-title">Скан по kinopoisk_id</div>
        <div id="libraryScan"><div class="bh-empty">Загрузка…</div></div>

        <div class="bh-section-title">Очередь докачки деталей</div>
        <div id="detailQueue"></div>

        <div class="bh-section-title">Ключи poiskkino.dev</div>
        <div id="poiskkinoKeys"></div>

        <div class="bh-section-title">Импорт подборки Кинопоиска</div>
        <div id="collectionImport"></div>

        <div class="bh-section-title">Импорт по параметрам</div>
        <div id="importByFilter"></div>

        <div class="bh-section-title">Удаление фильма</div>
        <div id="movieDelete"></div>
      `;
      wireLibraryScan(id);
      loadDetailQueue(id);
      loadPoiskkinoKeys(id);
      wireCollectionImport(id);
      wireImportByFilter(id);
      wireMovieDelete(id);
    } else if (tab === "library" && id === "puzzle") {
      tabBody.innerHTML = `<div id="puzzleUpload"></div>`;
      wirePuzzleLibrary(id, s.baseUrl);
    } else if (tab === "library") {
      // У остальных сервисов своих инструментов «Библиотеки» пока нет — тот
      // же принцип, что у «Комнат» без /internal/rooms: пусто, а не ошибка.
      tabBody.innerHTML = `<div class="bh-empty">У этого сервиса нет инструментов библиотеки</div>`;
    } else if (tab === "moderation" && id === "puzzle") {
      tabBody.innerHTML = `
        <div class="bh-section-title">Фото в комнатах — на проверке</div>
        <div id="roomUploadQueue"><div class="bh-empty">Загрузка…</div></div>
        <div class="bh-section-title">Заявки на публикацию</div>
        <div id="moderationQueue"><div class="bh-empty">Загрузка…</div></div>
        <div class="bh-section-title">Категории на модерации</div>
        <div id="categoryModerationQueue"><div class="bh-empty">Загрузка…</div></div>
      `;
      wireRoomUploadQueue(id, s.baseUrl);
      wireModerationQueue(id, s.baseUrl);
      wireCategoryModerationQueue(id);
    } else if (tab === "moderation") {
      tabBody.innerHTML = `<div class="bh-empty">У этого сервиса нет модерации контента</div>`;
    } else if (tab === "feedback" && id === "puzzle") {
      tabBody.innerHTML = `<div id="feedbackList"><div class="bh-empty">Загрузка…</div></div>`;
      loadFeedback(id);
    } else if (tab === "feedback") {
      // Форма обратной связи пока только у Puzzle (см. правку «Форма
      // обратной связи») — тот же принцип, что у «Комнат»/«Модерации» без
      // соответствующего /internal/*: пусто, а не ошибка.
      tabBody.innerHTML = `<div class="bh-empty">У этого сервиса нет формы обратной связи</div>`;
    } else if (tab === "import" && id === "puzzle") {
      tabBody.innerHTML = `<div id="pexelsImport"></div>`;
      wirePexelsImport(id);
    } else if (tab === "import") {
      tabBody.innerHTML = `<div class="bh-empty">У этого сервиса нет импорта из внешних источников</div>`;
    } else {
      tabBody.innerHTML = `
        <div class="bh-toolbar">
          <select id="logLevel">
            <option value="">Все уровни</option>
            <option value="warn">Предупреждения и ошибки</option>
            <option value="error">Только ошибки</option>
          </select>
          <button class="bh-btn" id="logRefresh">Обновить</button>
          <label class="bh-check">
            <input type="checkbox" id="logAuto">
            Автообновление
          </label>
          <select id="logAutoInterval">
            <option value="5000">5 с</option>
            <option value="10000" selected>10 с</option>
            <option value="30000">30 с</option>
            <option value="60000">60 с</option>
          </select>
        </div>
        <div class="bh-loglist" id="logList"></div>
      `;
      wireLogs(id);
    }
  }

  /** Числовые показатели — горизонтальным графиком, остальное (строки, null) — списком. */
  function statsAndChartHtml(stats) {
    // pendingModeration исключаем тут же, что и в cardHtml на «Обзоре» — уже
    // показано бейджем на вкладке «Модерация», не нужно ещё и полоской в
    // общем графике статистики сервиса.
    const numeric = Object.entries(stats).filter(([k, v]) => k !== "ok" && k !== "pendingModeration" && typeof v === "number");
    const rest = Object.entries(stats).filter(([k, v]) => k !== "ok" && k !== "pendingModeration" && typeof v !== "number");
    const max = Math.max(1, ...numeric.map(([, v]) => v));

    const chart = numeric.length ? `<div class="bh-chart">${numeric.map(([k, v]) => `
      <div class="bh-chart-row">
        <span class="label">${escapeHtml(k)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.round(v / max * 100))}%"></span></span>
        <span class="value">${escapeHtml(String(v))}</span>
      </div>`).join("")}</div>` : "";

    const restRows = rest.map(([k, v]) =>
      `<div class="bh-stat-row"><span>${escapeHtml(k)}</span><b>${v === null || v === undefined ? "—" : escapeHtml(String(v))}</b></div>`
    ).join("");
    const restCard = restRows ? `<div class="bh-card">${restRows}</div>` : "";

    return chart + restCard;
  }

  // Подробности комнаты по клику на строку (см. openRoomModal) — пока
  // реализовано только у Puzzle, у него это единственный сервис с понятием
  // "какие пазлы там собирали" (см. /internal/rooms/:id в Puzzle server.js).
  // У Trip своих "комнат"-поездок с деталями пока нет — строки там остаются
  // обычными, некликабельными, как раньше.
  const ROOM_DETAIL_SUPPORTED = id => id === "puzzle";

  async function loadRooms(id, baseUrl) {
    const el = document.getElementById("detailRooms");
    let rooms;
    try {
      const data = await api(`/api/services/${encodeURIComponent(id)}/rooms`);
      rooms = data.rooms || [];
    } catch {
      // Обычно значит, что у сервиса просто нет /internal/rooms (пока — только у Trip).
      el.innerHTML = `<div class="bh-empty">Не поддерживается этим сервисом</div>`;
      return;
    }
    if (!rooms.length) { el.innerHTML = `<div class="bh-empty">Пусто</div>`; return; }

    const clickable = ROOM_DETAIL_SUPPORTED(id);
    // Фильтр по статусу — только если у сервиса вообще есть больше одного
    // статуса среди комнат (у Trip: planning/active/done; у Puzzle status
    // всегда null, там селект был бы бесполезной заглушкой на единственное
    // значение «—», тот же принцип, что у скрытия неприменимых вкладок
    // сервиса выше). Строим из РЕАЛЬНЫХ значений, а не всего словаря
    // ROOM_STATUS — не показываем статус, которого ни у одной комнаты нет.
    const statuses = [...new Set(rooms.map(r => r.status).filter(Boolean))];
    const showStatusFilter = statuses.length > 1;

    el.innerHTML = `
      <div class="bh-toolbar">
        <input type="text" id="roomFilterSearch" placeholder="Поиск по названию или коду">
        ${showStatusFilter ? `
          <select id="roomFilterStatus">
            <option value="">Все статусы</option>
            ${statuses.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(ROOM_STATUS[s] || s)}</option>`).join("")}
          </select>` : ""}
      </div>
      <div id="roomListBox"></div>
    `;
    const listBox = document.getElementById("roomListBox");
    const searchInput = document.getElementById("roomFilterSearch");
    const statusSelect = document.getElementById("roomFilterStatus");

    function renderRows(list) {
      if (!list.length) { listBox.innerHTML = `<div class="bh-empty">Ничего не нашлось</div>`; return; }
      const rows = list.map(r => `
        <tr ${clickable ? `class="bh-row-clickable" data-room-id="${escapeHtml(r.id)}" title="Открыть подробности комнаты"` : ""}>
          <td>${escapeHtml(r.title || "—")}</td>
          <td>${escapeHtml(r.destination || "—")}</td>
          <td>${escapeHtml(ROOM_STATUS[r.status] || r.status || "—")}</td>
          <td>${r.membersCount}</td>
          <td>${r.placesCount}</td>
          <td>${r.joinCode ? `<code>${escapeHtml(r.joinCode)}</code>` : "—"}</td>
          <td>${new Date(r.createdAt).toLocaleDateString("ru-RU")}</td>
        </tr>`).join("");
      listBox.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th>Название</th><th>Направление</th><th>Статус</th><th>Участники</th><th>Мест</th><th>Код</th><th>Создана</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;
      if (clickable) {
        listBox.querySelectorAll("tr[data-room-id]").forEach(tr => {
          tr.onclick = () => openRoomModal(id, baseUrl, tr.dataset.roomId, tr.children[0].textContent);
        });
      }
    }

    function applyFilter() {
      const query = searchInput.value.trim().toLowerCase();
      const status = statusSelect ? statusSelect.value : "";
      renderRows(rooms.filter(r =>
        (!query || (r.title || "").toLowerCase().includes(query) || (r.joinCode || "").toLowerCase().includes(query)) &&
        (!status || r.status === status)
      ));
    }
    searchInput.oninput = applyFilter;
    if (statusSelect) statusSelect.onchange = applyFilter;
    renderRows(rooms);
  }

  /** Подробности комнаты (клик по строке на вкладке «Комнаты» — только там,
      где ROOM_DETAIL_SUPPORTED, см. loadRooms выше): участники и какие пазлы
      там реально собирали (room_sessions), плюс что добавлено в библиотеку
      комнаты, но ни разу не начинали (см. /internal/rooms/:id в Puzzle
      server.js). Картинки нет ни одной "главной" — комната не фото, поэтому
      openPhotoModalShell зовём без imgUrl. */
  async function openRoomModal(id, baseUrl, roomId, roomTitle) {
    const backdrop = openPhotoModalShell(roomTitle, null, `<div class="bh-empty">Загрузка…</div>`);
    const body = backdrop.querySelector(".bh-modal-fields, .bh-empty");
    let detail;
    try {
      detail = await api(`/api/services/${encodeURIComponent(id)}/rooms/${encodeURIComponent(roomId)}`);
    } catch (e) {
      body.outerHTML = `<div class="bh-empty error">Не удалось загрузить: ${escapeHtml(e.message)}</div>`;
      return;
    }

    // userId участника показываем как есть (см. Puzzle server.js
    // getOrCreateAnonIdentity) — для гостей без входа это "anon:<uuid>" из
    // куки, которая живёт 180 дней на конкретном браузере. Ссылку на комнату
    // можно переслать кому угодно, но у каждой строки room_members СВОЙ
    // user_id (PRIMARY KEY room_id+user_id, повторный вход тем же браузером
    // просто обновил бы существующую строку, а не завёл новую) — значит две
    // разные строки означают минимум два разных браузера/куки. Это не
    // доказывает "два разных человека" (тот же человек мог зайти с другого
    // устройства или через инкогнито), но позволяет визуально сравнить ID и
    // понять, что это ТОЧНО не одна и та же сессия одного браузера.
    const members = detail.members || [];
    const membersRows = members.map(m => `
      <tr>
        <td>${escapeHtml(m.name || m.username || "—")}${m.role === "owner" ? ' <span class="bh-badge admin">владелец</span>' : ""}</td>
        <td>${m.username ? `<code>${escapeHtml(m.username)}</code>` : "—"}</td>
        <td><code>${escapeHtml(m.userId)}</code></td>
        <td>${new Date(m.joinedAt).toLocaleString("ru-RU")}</td>
      </tr>`).join("");

    const sessions = detail.sessions || [];
    const sessionsHtml = sessions.length
      ? `<div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th></th><th>Пазл</th><th>Прогресс</th><th>Начали</th></tr></thead>
          <tbody>${sessions.map(s => `
            <tr>
              <td><img src="${escapeHtml(baseUrl + s.imageUrl)}" alt="" style="width:48px;height:36px;object-fit:cover;border-radius:4px;display:block"></td>
              <td>${escapeHtml(s.title)}</td>
              <td>${s.piecesPlaced} / ${s.piecesTotal}${s.completedAt ? " — собран" : ""}</td>
              <td>${new Date(s.startedAt).toLocaleString("ru-RU")}</td>
            </tr>`).join("")}</tbody>
        </table></div>`
      : `<div class="bh-empty">Пока никто ничего не собирал</div>`;

    const added = detail.addedPuzzles || [];
    const addedHtml = added.length
      ? `<div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th></th><th>Пазл</th><th>Добавлено</th></tr></thead>
          <tbody>${added.map(a => `
            <tr>
              <td><img src="${escapeHtml(baseUrl + a.imageUrl)}" alt="" style="width:48px;height:36px;object-fit:cover;border-radius:4px;display:block"></td>
              <td>${escapeHtml(a.title || "—")}</td>
              <td>${new Date(a.addedAt).toLocaleString("ru-RU")}</td>
            </tr>`).join("")}</tbody>
        </table></div>`
      : "";

    body.outerHTML = `
      <div class="bh-modal-fields">
        <div class="bh-stat-row"><span>Код приглашения</span><b>${detail.room.joinCode ? `<code>${escapeHtml(detail.room.joinCode)}</code>` : "—"}</b></div>
        <div class="bh-stat-row"><span>Создана</span><b>${escapeHtml(new Date(detail.room.createdAt).toLocaleString("ru-RU"))}</b></div>
      </div>
      <div class="bh-section-title">Участники</div>
      <div class="bh-table-wrap"><table class="bh-table">
        <thead><tr><th>Имя</th><th>Логин</th><th>ID</th><th>Присоединился</th></tr></thead>
        <tbody>${membersRows}</tbody>
      </table></div>
      <div class="bh-section-title">Пазлы, которые собирали</div>
      ${sessionsHtml}
      ${added.length ? `<div class="bh-section-title">Добавлено в библиотеку комнаты, но не собирали</div>${addedHtml}` : ""}
    `;
  }

  /** Обращения из формы обратной связи в футере Puzzle (см. правку «Форма
   *  обратной связи», Puzzle server.js /internal/feedback) — только
   *  просмотр, без approve/reject: это не очередь модерации, ответ автору
   *  идёт вне сервиса (contact — то, что человек сам оставил для связи). */
  /* Оценка из виджета опроса (см. Puzzle
     docs/superpowers/specs/2026-11-28-feedback-widget-design.md): 1/2/3.
     Значения зафиксированы сервером Puzzle, менять их нельзя — в БД уже
     лежат числа. */
  const FEEDBACK_RATING = {
    1: { face: "🙁", label: "не понравилось" },
    2: { face: "😐", label: "так себе" },
    3: { face: "🙂", label: "понравилось" },
  };

  async function loadFeedback(id) {
    const el = document.getElementById("feedbackList");
    try {
      const data = await api(`/api/services/${encodeURIComponent(id)}/feedback`);
      const items = data.feedback || [];
      if (!items.length) { el.innerHTML = `<div class="bh-empty">Пока пусто</div>`; return; }
      const rows = items.map(f => `
        <tr>
          <td>${f.rating ? `<span title="${escapeHtml(FEEDBACK_RATING[f.rating].label)}">${FEEDBACK_RATING[f.rating].face}</span>` : "—"}</td>
          <td>${escapeHtml(f.message) || "<i>без текста</i>"}</td>
          <td>${f.source === "widget" ? "виджет" : "форма"}</td>
          <td>${f.contact ? escapeHtml(f.contact) : "—"}</td>
          <td>${f.username ? escapeHtml(f.username) : (f.userId ? `<code>${escapeHtml(f.userId)}</code>` : "Гость")}</td>
          <td>${f.pageUrl ? `<code>${escapeHtml(f.pageUrl)}</code>` : "—"}</td>
          <td>${new Date(f.createdAt).toLocaleString("ru-RU")}</td>
        </tr>`).join("");
      // Сводка настроения над таблицей. Считаем по непустой оценке, а не по
      // source === "widget": оценка есть только у виджета, и если она
      // когда-нибудь появится ещё где-то, прятать её от владельца хуже,
      // чем показать. Одна строка — один ответ: текст виджета дописывается
      // PATCH-ем в ту же строку (см. Puzzle server.js), второй записи не
      // возникает, и сводка не кренится.
      const rated = items.filter(f => f.rating);
      const summary = rated.length
        ? `<div class="bh-feedback-summary">${[1, 2, 3].map(v =>
            `${FEEDBACK_RATING[v].face} ${rated.filter(f => f.rating === v).length}`).join(" · ")}
           <span class="bh-muted">из ${rated.length} оценок</span></div>`
        : "";
      el.innerHTML = summary + `
        <div class="bh-table-wrap"><table class="bh-table bh-table-feedback">
          <thead><tr><th>Оценка</th><th>Сообщение</th><th>Откуда</th><th>Контакт</th><th>От кого</th><th>Страница</th><th>Когда</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;
    } catch (e) {
      el.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
    }
  }

  /** Расширение библиотеки диапазоном kinopoisk_id (сейчас есть только у
      Movies, см. её server.js) — форма запуска/остановки + прогресс, который
      сам себя переопрашивает раз в 5с, пока скан идёт (см. scanTimer). */
  const SCAN_STATUS = {
    idle: "не запускался", running: "идёт", paused_quota: "пауза — дневная квота исчерпана",
    done: "готово", stopped: "остановлен",
  };

  function libraryScanProgressHtml(data) {
    const total = data.toId != null ? data.toId - data.fromId + 1 : 0;
    const passed = data.status !== "idle" ? Math.min(data.nextId - data.fromId, total) : 0;
    const rows = data.status !== "idle" ? `
      <div class="bh-stat-row"><span>Диапазон</span><b>${data.fromId}–${data.toId}</b></div>
      <div class="bh-stat-row"><span>Статус</span><b>${escapeHtml(SCAN_STATUS[data.status] || data.status)}</b></div>
      <div class="bh-stat-row"><span>Пройдено</span><b>${passed} / ${total}</b></div>
      <div class="bh-stat-row"><span>Добавлено</span><b>${data.added}</b></div>
      <div class="bh-stat-row"><span>Уже были в кэше</span><b>${data.cached}</b></div>
      <div class="bh-stat-row"><span>Не найдено</span><b>${data.notFound}</b></div>
      <div class="bh-stat-row"><span>Ошибок</span><b>${data.errors}</b></div>
    ` : "";
    return rows + `<div class="bh-stat-row"><span>Квота на скан/импорт сегодня</span><b>${escapeHtml(data.apiUsage)}</b></div>`;
  }

  async function wireLibraryScan(id) {
    const el = document.getElementById("libraryScan");
    // Форма строится один раз, дальше поллинг (см. poll ниже) обновляет
    // только #scanProgress — если перерисовывать весь блок целиком каждые 5с,
    // это стирало бы то, что админ как раз набирает в scanFrom/scanTo для
    // следующего запуска.
    el.innerHTML = `
      <div class="bh-card" id="scanProgress"><div class="bh-empty">Загрузка…</div></div>
      <div class="bh-toolbar">
        <input type="number" class="bh-input-narrow" id="scanFrom" placeholder="От id" min="1">
        <input type="number" class="bh-input-narrow" id="scanTo" placeholder="До id" min="1">
        <button class="bh-btn" id="scanStart">Запустить</button>
        <button class="bh-btn danger" id="scanStop" disabled>Остановить</button>
      </div>
    `;
    const progressEl = document.getElementById("scanProgress");
    const stopBtn = document.getElementById("scanStop");
    let last = null; // последний известный статус — для confirm() при перезапуске

    async function poll() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/library/scan`);
      } catch {
        // Как и с комнатами — сервис просто не реализует /internal/library/scan.
        el.innerHTML = `<div class="bh-empty">Не поддерживается этим сервисом</div>`;
        if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
        return;
      }
      last = data;
      progressEl.innerHTML = libraryScanProgressHtml(data);
      const running = data.status === "running";
      stopBtn.disabled = !running;
      // Поллинг только пока реально что-то происходит — «готово»/«остановлен»/
      // «пауза на квоте» сами по себе не изменятся без нового запуска.
      if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
      if (running) scanTimer = setInterval(poll, 5000);
    }

    document.getElementById("scanStart").onclick = async () => {
      const from = parseInt(document.getElementById("scanFrom").value, 10);
      const to = parseInt(document.getElementById("scanTo").value, 10);
      if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from) {
        alert("Нужны целые kinopoisk_id, «от» ≤ «до».");
        return;
      }
      if (last && last.status === "running" && !confirm(`Скан уже идёт (${last.fromId}–${last.toId}). Запустить новый диапазон ${from}–${to}? Прогресс текущего скана потеряется.`)) return;
      try {
        await api(`/api/services/${encodeURIComponent(id)}/library/scan`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to }),
        });
        await poll();
      } catch (e) { alert("Не получилось: " + e.message); }
    };
    document.getElementById("scanStop").onclick = async () => {
      try { await api(`/api/services/${encodeURIComponent(id)}/library/scan/stop`, { method: "POST" }); await poll(); }
      catch (e) { alert("Не получилось: " + e.message); }
    };

    await poll();
  }

  /** Очередь докачки деталей фильмов, добавленных расширением импорта без
      квоты (см. Movies server.js /internal/movies/detail-queue) — видимость
      + ручное «Обновить»: очередь тикает раз в 15 минут сама по себе (см.
      drainMovieDetailQueue), гонять автополлинг под этот темп смысла нет
      (как у скана библиотеки, где реально что-то меняется каждые
      секунды) — но без кнопки счётчик выглядел бы «зависшим» до перезахода
      на страницу целиком, а после этой правки в Movies тот же вопрос уже
      закрыт логами (см. «Логи» ниже — «Очередь деталей: ждёт квоту» / «…
      докатил партию» на каждый тик). */
  async function loadDetailQueue(id) {
    const el = document.getElementById("detailQueue");
    async function render() {
      try {
        const data = await api(`/api/services/${encodeURIComponent(id)}/movies/detail-queue`);
        el.innerHTML = `
          <div class="bh-card">
            <div class="bh-stat-row"><span>Очередь докачки деталей</span><b>${data.pending}</b></div>
            ${data.pending ? `<div class="bh-stat-row"><span>Старейшая заявка</span><b>${new Date(data.oldestRequestedAt).toLocaleString("ru-RU")}</b></div>` : ""}
            <div class="bh-stat-row"><span>Квота на скан/импорт сегодня</span><b>${escapeHtml(data.apiUsage)}</b></div>
          </div>
          <div class="bh-toolbar">
            <button class="bh-btn" id="detailQueueRefresh">Обновить</button>
          </div>`;
        document.getElementById("detailQueueRefresh").onclick = render;
      } catch {
        // Как и с комнатами — сервис просто не реализует /internal/movies/detail-queue.
        el.innerHTML = "";
      }
    }
    await render();
  }

  /** Расход квоты по каждому ключу poiskkino.dev отдельно (см. Movies
      server.js /internal/poiskkino/keys) — несколько ключей через запятую
      в POISKKINO_API_KEY, сервис сам переключается на следующий при
      исчерпании текущего (см. poiskkino.js). Только видимость, тем же
      принципом, что у loadDetailQueue/loadRooms — один запрос при заходе на
      страницу плюс ручное «Обновить», без автополлинга. Значения самих
      ключей сервис не отдаёт вовсе — тут только индекс и счётчики.
      k.live — настоящие цифры от САМОГО provider'а (GET /v1.5/token, лимит
      не тратит), k.calls/k.cap — наша локальная оценка (может отличаться от
      реального тарифа ключа, отсюда и live рядом: раньше только по локальной
      оценке казалось, что запас есть, а provider уже отвечал 403). Если
      live не пришёл (k.liveError) — ключ невалиден или provider недоступен
      прямо сейчас, показываем сообщение вместо цифр. */
  async function loadPoiskkinoKeys(id) {
    const el = document.getElementById("poiskkinoKeys");
    async function render() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/poiskkino/keys`);
      } catch {
        // Сервис просто не реализует /internal/poiskkino/keys.
        el.innerHTML = "";
        return;
      }
      if (!data.enabled || !data.keys.length) { el.innerHTML = ""; return; }
      const rows = data.keys.map(k => {
        const live = k.live;
        const exhausted = live ? live.requestsRemaining <= 0 : k.calls >= k.cap;
        const resetAt = live && (live.resetAt || live.ttl != null)
          ? new Date(live.resetAt || (Date.now() + live.ttl * 1000)).toLocaleString("ru-RU")
          : null;
        const liveLine = live
          ? `<div class="bh-stat-row"><span>У provider'а</span><b>${live.requestsUsed}/${live.requestsLimit}${resetAt ? `, сброс ${escapeHtml(resetAt)}` : ""}</b></div>`
          : `<div class="bh-stat-row"><span>У provider'а</span><span>${k.liveError ? `не удалось проверить: ${escapeHtml(k.liveError)}` : "—"}</span></div>`;
        return `
          <div class="bh-stat-row"><span>Ключ ${k.index + 1}${exhausted ? " — исчерпан" : ""}</span><b>наша оценка ${k.calls}/${k.cap}</b></div>
          ${liveLine}`;
      }).join("<hr style=\"border-color:var(--card-border);margin:.4rem 0\">");
      el.innerHTML = `
        <div class="bh-card">${rows}</div>
        <div class="bh-toolbar">
          <button class="bh-btn" id="poiskkinoKeysRefresh">Обновить</button>
        </div>`;
      document.getElementById("poiskkinoKeysRefresh").onclick = render;
    }
    await render();
  }

  /** Удаление фильма из библиотеки по kinopoisk_id (сейчас есть только у
      Movies, см. её server.js /internal/movies/:id) — «Найти» показывает
      название и счётчики использования ПЕРЕД удалением: и чтобы админ не
      удалял вслепую по голому id, и потому что сам сервис откажет (409),
      если фильм где-то используется (в очереди/истории комнаты, у кого-то
      оценён, лежит в чьём-то личном списке) — тут это видно заранее, а не
      только из текста ошибки. */
  async function wireMovieDelete(id) {
    const el = document.getElementById("movieDelete");
    el.innerHTML = `
      <div class="bh-toolbar">
        <input type="number" class="bh-input-narrow" id="movieDeleteId" placeholder="kinopoisk_id" min="1">
        <button class="bh-btn" id="movieDeleteFind">Найти</button>
      </div>
      <div class="bh-card" id="movieDeleteResult" hidden></div>
    `;
    const resultEl = document.getElementById("movieDeleteResult");

    document.getElementById("movieDeleteFind").onclick = async () => {
      const kpId = parseInt(document.getElementById("movieDeleteId").value, 10);
      if (!Number.isFinite(kpId) || kpId < 1) { alert("Нужен целый kinopoisk_id."); return; }
      resultEl.hidden = false;
      resultEl.innerHTML = `<div class="bh-empty">Загрузка…</div>`;
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/movies/${kpId}`);
      } catch (e) {
        resultEl.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      const u = data.usage || { rooms: 0, marks: 0, personalList: 0 };
      const inUse = u.rooms > 0 || u.marks > 0 || u.personalList > 0;
      resultEl.innerHTML = `
        <div class="bh-stat-row"><span>Фильм</span><b>${escapeHtml(data.title || "—")}${data.year ? " (" + data.year + ")" : ""}</b></div>
        <div class="bh-stat-row"><span>В очередях/истории комнат</span><b>${u.rooms}</b></div>
        <div class="bh-stat-row"><span>Оценок/просмотров</span><b>${u.marks}</b></div>
        <div class="bh-stat-row"><span>В личных списках</span><b>${u.personalList}</b></div>
        ${inUse ? `<div class="bh-error">Используется — сначала уберите из комнат/списков, потом удаляйте.</div>` : ""}
        <div class="bh-toolbar" style="margin-bottom:0;margin-top:.6rem">
          <button class="bh-btn danger" id="movieDeleteBtn" ${inUse ? "disabled" : ""}>Удалить из библиотеки</button>
        </div>
      `;
      document.getElementById("movieDeleteBtn").onclick = async () => {
        if (!confirm(`Удалить «${data.title}»${data.year ? " (" + data.year + ")" : ""} из библиотеки? Действие необратимо.`)) return;
        try {
          await api(`/api/services/${encodeURIComponent(id)}/movies/${kpId}`, { method: "DELETE" });
          resultEl.hidden = true;
          document.getElementById("movieDeleteId").value = "";
        } catch (e) {
          alert("Не получилось: " + e.message);
        }
      };
    };
  }

  /** Импорт подборки Кинопоиска целиком в библиотеку (см. Movies server.js
      /internal/collections/import — POST собирает список подборки
      синхронно, детали каждого фильма докатываются фоном через уже
      существующую очередь деталей, см. её виджет выше). Список уже
      импортированных — снизу, с удалением (саму группировку, фильмы из
      библиотеки не трогает — см. подсказку у кнопки). */
  async function wireCollectionImport(id) {
    const el = document.getElementById("collectionImport");
    el.innerHTML = `
      <div class="bh-toolbar">
        <input type="text" class="bh-input-narrow" id="collectionImportSlug" placeholder="slug, напр. top250">
        <button class="bh-btn" id="collectionImportBtn">Импортировать с Кинопоиска</button>
      </div>
      <div id="collectionImportResult"></div>
      <div id="collectionsListBox"><div class="bh-empty">Загрузка…</div></div>
    `;
    const resultEl = document.getElementById("collectionImportResult");
    const listBox = document.getElementById("collectionsListBox");

    async function loadList() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/collections`);
      } catch (e) {
        listBox.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      const rows = data.collections || [];
      if (!rows.length) { listBox.innerHTML = `<div class="bh-empty">Пока ничего не импортировано</div>`; return; }
      listBox.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th>Название</th><th>Slug</th><th>Источник</th><th>Фильмов</th><th>Обновлено</th><th></th></tr></thead>
          <tbody>${rows.map(c => `
            <tr data-id="${escapeHtml(c.id)}">
              <td>${escapeHtml(c.name)}</td>
              <td><code>${escapeHtml(c.slug)}</code></td>
              <td>${c.source === "kinopoisk" ? "Кинопоиск" : "Своя"}</td>
              <td>${c.moviesCount}</td>
              <td>${new Date(c.updatedAt).toLocaleDateString("ru-RU")}</td>
              <td><button class="bh-btn danger" data-action="delete">Удалить</button></td>
            </tr>`).join("")}</tbody>
        </table></div>`;
      listBox.querySelectorAll("button[data-action='delete']").forEach(btn => {
        btn.onclick = async () => {
          const tr = btn.closest("tr");
          const cid = tr.dataset.id;
          const name = tr.querySelector("td").textContent;
          if (!confirm(`Удалить подборку «${name}» из библиотеки? Сами фильмы останутся в кэше, удаляется только группировка.`)) return;
          try {
            await api(`/api/services/${encodeURIComponent(id)}/collections/${encodeURIComponent(cid)}`, { method: "DELETE" });
            await loadList();
          } catch (e) { alert("Не получилось: " + e.message); }
        };
      });
    }

    document.getElementById("collectionImportBtn").onclick = async () => {
      const slug = document.getElementById("collectionImportSlug").value.trim();
      if (!slug) { alert("Укажите slug подборки — например top250."); return; }
      resultEl.innerHTML = `<div class="bh-empty">Импортирую…</div>`;
      try {
        const data = await api(`/api/services/${encodeURIComponent(id)}/collections/import`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug }),
        });
        resultEl.innerHTML = `
          <div class="bh-card">
            ${data.partial ? `<div class="bh-stat-row" style="color:var(--warn)">Квота кончилась раньше срока — собрана только часть подборки. Запустите импорт того же slug ещё раз позже, когда квота освободится, чтобы дособрать остальное.</div>` : ""}
            <div class="bh-stat-row"><span>${escapeHtml(data.name)}</span><b>${data.moviesCount} фильмов${data.partial ? " (частично)" : ""}</b></div>
            ${data.skipped > 0 ? `<div class="bh-stat-row" style="color:var(--warn)"><span>Пропущено (кривые данные у Кинопоиска)</span><b>${data.skipped}</b></div>` : ""}
            <div class="bh-stat-row"><span>Уже были детали</span><b>${data.alreadyCached}</b></div>
            <div class="bh-stat-row"><span>Поставлено в очередь докачки</span><b>${data.queued}</b></div>
          </div>`;
        document.getElementById("collectionImportSlug").value = "";
        await loadList();
      } catch (e) {
        resultEl.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
      }
    };

    await loadList();
  }

  /** Импорт фильмов ПО ПАРАМЕТРАМ (год/голоса/рейтинг), не по диапазону
      kinopoisk_id — см. Movies server.js importMoviesByFilter: диапазон id
      с годом выхода не коррелирует (проверено вживую — у фильмов одного
      2024-го id разбросаны от сотен тысяч до нескольких миллионов), поэтому
      «скан по kinopoisk_id» выше для «дай мне недавние фильмы» не годится.
      Поля формы — свои понятные названия, сервер сам собирает из них
      синтаксис диапазонов poiskkino.dev ("2018-2027" и т.п.). Список уже
      импортированных сюда не выводим — в отличие от подборки это не
      группа, а просто добавка в общий кэш movies, показывать за что
      зацепиться (кроме самого списка «Из базы» на сайте) нечему. */
  async function wireImportByFilter(id) {
    const el = document.getElementById("importByFilter");
    el.innerHTML = `
      <div class="bh-toolbar">
        <input type="number" class="bh-input-narrow" id="filterYearFrom" placeholder="Год от" value="2018">
        <input type="number" class="bh-input-narrow" id="filterYearTo" placeholder="Год до">
        <input type="number" class="bh-input-narrow" id="filterVotesMin" placeholder="Голосов КП от" value="3000">
        <input type="number" class="bh-input-narrow" id="filterRatingMin" placeholder="Рейтинг КП от" step="0.1">
        <input type="text" class="bh-input-narrow" id="filterGenre" placeholder="Жанр — необязательно">
        <input type="number" class="bh-input-narrow" id="filterLimit" placeholder="Сколько фильмов" value="250">
        <button class="bh-btn" id="importByFilterBtn">Импортировать</button>
      </div>
      <div id="importByFilterResult"></div>
    `;
    const resultEl = document.getElementById("importByFilterResult");

    document.getElementById("importByFilterBtn").onclick = async () => {
      const body = {
        yearFrom: document.getElementById("filterYearFrom").value || undefined,
        yearTo: document.getElementById("filterYearTo").value || undefined,
        votesKpMin: document.getElementById("filterVotesMin").value || undefined,
        ratingKpMin: document.getElementById("filterRatingMin").value || undefined,
        genre: document.getElementById("filterGenre").value.trim() || undefined,
        limit: document.getElementById("filterLimit").value || undefined,
      };
      resultEl.innerHTML = `<div class="bh-empty">Импортирую…</div>`;
      try {
        const data = await api(`/api/services/${encodeURIComponent(id)}/movies/import-by-filter`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        resultEl.innerHTML = `
          <div class="bh-card">
            ${data.partial ? `<div class="bh-stat-row" style="color:var(--warn)">Квота кончилась раньше срока — собрана только часть. Запустите ещё раз позже с теми же параметрами, чтобы дособрать остальное.</div>` : ""}
            <div class="bh-stat-row"><span>Подходит под фильтр всего</span><b>${data.totalMatched}</b></div>
            <div class="bh-stat-row"><span>Импортировано</span><b>${data.moviesCount}${data.partial ? " (частично)" : ""}</b></div>
            ${data.skipped > 0 ? `<div class="bh-stat-row" style="color:var(--warn)"><span>Пропущено (кривые данные у Кинопоиска)</span><b>${data.skipped}</b></div>` : ""}
            <div class="bh-stat-row"><span>Уже были детали</span><b>${data.alreadyCached}</b></div>
            <div class="bh-stat-row"><span>Поставлено в очередь докачки</span><b>${data.queued}</b></div>
          </div>`;
      } catch (e) {
        resultEl.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
      }
    };
  }

  /** Добавление картинок в библиотеку Puzzle (см. её server.js
      /internal/puzzles, README «Загрузка через Admin») — новые дефолтные
      пазлы, доступные без входа, наравне со стартовыми. Файл шлём как base64
      внутри JSON (не FormData/multipart): callService всегда JSON.stringify'ит
      body, а поднимать бинарный проброс под один этот вызов не стали (см.
      комментарий у callService выше и в Puzzle README). Ширину/высоту берём
      из реального изображения (new Image()), не только из File — нужны для
      того, чтобы сетка деталей получилась примерно квадратной, а не как
      попало (см. gridForPieceTarget в Puzzle server.js). */
  /** Категории (см. план «Категории пазлов в библиотеке») — общий список,
      переиспользуется и в форме загрузки (выбор при добавлении), и в
      таблице уже добавленных картинок (смена категории задним числом,
      иначе три стартовые и всё загруженное раньше этого захода навсегда
      остались бы без категории). categories — замыкание, актуализируется
      после каждого создания/удаления, обе таблицы просто перерисовываются
      заново, без точечных патчей DOM — картинок и категорий немного,
      сложность не окупается. */
  async function wirePuzzleLibrary(id, baseUrl) {
    const el = document.getElementById("puzzleUpload");
    el.innerHTML = `
      <div class="bh-section-title">Категории</div>
      <div class="bh-toolbar">
        <input type="text" id="categoryCreateName" placeholder="Название категории (люди видят это)" style="flex:2 1 16rem">
        <input type="text" id="categoryCreateSlug" placeholder="Алиас — необязательно (в пути, напр. cats)" style="flex:1 1 12rem">
        <input type="text" id="categoryCreateNameEn" placeholder="English name — необязательно" style="flex:1 1 12rem">
        <button class="bh-btn" id="categoryCreateBtn">Создать</button>
      </div>
      <div id="categoryListBox"></div>

      <div class="bh-section-title">Добавить картинку в библиотеку</div>
      <div class="bh-toolbar">
        <input type="text" class="bh-input-narrow" id="puzzleUploadTitle" placeholder="Название">
        <input type="file" id="puzzleUploadFile" accept="image/png,image/jpeg,image/webp">
        <button class="bh-btn" id="puzzleUploadBtn">Добавить в библиотеку</button>
      </div>
      <div id="puzzleUploadCategories" style="margin:.4rem 0"></div>
      <div id="puzzleUploadResult"></div>

      <div class="bh-section-title">Список пазлов</div>
      <div class="bh-toolbar">
        <input type="text" class="bh-input-narrow" id="puzzleFilterSearch" placeholder="Поиск по названию" style="width:12em">
        <select id="puzzleFilterCategory"><option value="">Все категории</option></select>
        <button class="bh-btn" id="puzzleBulkSaveBtn" disabled>Сохранить изменения (0)</button>
      </div>
      <div id="puzzleBulkSaveResult"></div>
      <!-- Bulk edit по чекбоксам строк (см. правку «GigaChat-кнопка + bulk
           edit») — ОТДЕЛЬНО от «Сохранить изменения» выше: тот сохраняет
           правки, набранные построчно прямо в таблице, этот — действие
           СРАЗУ на все отмеченные строки разом, без захода в каждую.
           Скрыт, пока не отмечена хотя бы одна строка (см.
           updateBulkActionsBar). -->
      <div class="bh-toolbar" id="puzzleBulkActionsBar" hidden style="align-items:center">
        <span class="bh-empty" style="padding:0" id="puzzleBulkCount"></span>
        <div id="puzzleBulkCategoryBox"></div>
        <button class="bh-btn" id="puzzleBulkCategoryApplyBtn">Применить категорию</button>
        <!-- Два режима, та же пара, что у одиночных кнопок в модалке пазла
             (см. openPuzzleEditModal) — по тексту (дешевле, годится для
             нормального старого названия) и по фото (нужно как раз для
             партий, автоматически названных болванкой вроде "Библиотека N",
             где текстом пересказывать нечего — см. правку «Bulk по фото»). -->
        <button class="bh-btn" id="puzzleBulkSuggestTextBtn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M4 6h16M4 12h10M4 18h7"/></svg> По тексту (GigaChat)</button>
        <button class="bh-btn" id="puzzleBulkSuggestImageBtn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg> По фото (GigaChat)</button>
        <button class="bh-btn danger" id="puzzleBulkDeleteBtn">Удалить отмеченные</button>
      </div>
      <div id="puzzleBulkGigaResult"></div>
      <div id="puzzleListBox"><div class="bh-empty">Загрузка…</div></div>
    `;
    const resultEl = document.getElementById("puzzleUploadResult");
    const listBox = document.getElementById("puzzleListBox");
    const categoryListBox = document.getElementById("categoryListBox");
    const uploadCategoriesBox = document.getElementById("puzzleUploadCategories");
    const bulkSaveBtn = document.getElementById("puzzleBulkSaveBtn");
    const bulkSaveResultEl = document.getElementById("puzzleBulkSaveResult");
    const filterSearchInput = document.getElementById("puzzleFilterSearch");
    const filterCategorySelect = document.getElementById("puzzleFilterCategory");
    const bulkActionsBar = document.getElementById("puzzleBulkActionsBar");
    const bulkCountEl = document.getElementById("puzzleBulkCount");
    const bulkCategoryBox = document.getElementById("puzzleBulkCategoryBox");
    const bulkGigaResultEl = document.getElementById("puzzleBulkGigaResult");
    // Отмеченные id — не переживает смену фильтра/перезагрузку списка
    // нарочно (см. applyFilter/loadList ниже, оба сбрасывают): отмечать
    // строки, которые сейчас не видно под фильтром, было бы неочевидно.
    const selectedIds = new Set();

    // Одна категория на пазл (см. план «Один пазл — одна категория») —
    // везде, где раньше была группа чекбоксов, теперь одиночный <select>.
    // Пикеры (форма загрузки, строка таблицы) предлагают только approved
    // категории — pending/rejected админ видит только в списке управления
    // ниже, привязывать картинку к ним отсюда нельзя (approved решается
    // через отдельную модерацию категорий).
    let categories = [];

    function categorySelectHtml(id, selectedId) {
      const approved = categories.filter(c => c.status === "approved");
      if (!approved.length) return `<div class="bh-empty">Нет ни одной категории</div>`;
      return `<select id="${id}">
        <option value="">— без категории —</option>
        ${approved.map(c => `<option value="${escapeHtml(c.id)}" ${selectedId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
      </select>`;
    }

    async function loadCategories() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/categories`);
      } catch (e) {
        categoryListBox.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      categories = data.categories || [];
      uploadCategoriesBox.innerHTML = categorySelectHtml("puzzleUploadCategory", "");
      // slug — технический алиас (см. план «Алиас и публичное название
      // категории»): люди на странице видят name, slug идёт только в путь
      // (/category/:slug) — тут показываем оба, moderate-серым, чтобы не
      // спорил визуально с самим названием.
      // nameEn — необязательное английское название (см. план «Английский
      // язык в интерфейсе»): показываем только если оно реально задано, не
      // засорять чипы пустой пометкой для большинства категорий.
      categoryListBox.innerHTML = categories.length
        ? categories.map(c => `
            <span class="bh-badge${c.status !== "approved" ? " " + c.status : ""}" data-id="${escapeHtml(c.id)}" style="display:inline-flex;align-items:center;gap:.4em;margin:.2em .3em .2em 0">
              ${escapeHtml(c.name)}${c.status !== "approved" ? ` (${c.status === "pending" ? "на модерации" : "отклонена"})` : ""}
              <span style="font-family:monospace;font-size:.85em;opacity:.7">/${escapeHtml(c.slug || "")}</span>
              ${c.nameEn ? `<span style="font-size:.85em;opacity:.7">EN: ${escapeHtml(c.nameEn)}</span>` : ""}
              <button class="bh-btn" data-action="edit-category" style="padding:.1em .5em" title="Изменить название/алиас/English name">✎</button>
              <button class="bh-btn danger" data-action="delete-category" style="padding:.1em .5em">×</button>
            </span>`).join("")
        : `<div class="bh-empty">Пока нет ни одной категории</div>`;
      categoryListBox.querySelectorAll("button[data-action='edit-category']").forEach(btn => {
        btn.onclick = async () => {
          const cid = btn.closest("span").dataset.id;
          const cat = categories.find(x => x.id === cid);
          if (!cat) return;
          const newName = prompt("Название категории (видят люди на странице):", cat.name);
          if (newName === null) return; // отмена
          const newSlug = prompt("Алиас (технический, идёт в путь /category/…):", cat.slug || "");
          if (newSlug === null) return;
          const newNameEn = prompt("English name — необязательно (пусто — убрать):", cat.nameEn || "");
          if (newNameEn === null) return;
          const body = {};
          if (newName.trim() && newName.trim() !== cat.name) body.name = newName.trim();
          if (newSlug.trim() && newSlug.trim() !== cat.slug) body.slug = newSlug.trim();
          if (newNameEn.trim() !== (cat.nameEn || "")) body.nameEn = newNameEn.trim();
          if (!Object.keys(body).length) return; // ничего не поменяли
          try {
            await api(`/api/services/${encodeURIComponent(id)}/categories/${encodeURIComponent(cid)}`, {
              method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
            });
            await loadCategories();
            await loadList();
          } catch (e) { alert("Не получилось: " + e.message); }
        };
      });
      categoryListBox.querySelectorAll("button[data-action='delete-category']").forEach(btn => {
        btn.onclick = async () => {
          const span = btn.closest("span");
          const cid = span.dataset.id;
          const cat = categories.find(x => x.id === cid);
          if (!confirm(`Удалить категорию «${cat ? cat.name : cid}»? Картинки этой категории останутся, просто потеряют эту метку.`)) return;
          try {
            await api(`/api/services/${encodeURIComponent(id)}/categories/${encodeURIComponent(cid)}`, { method: "DELETE" });
            await loadCategories();
            await loadList();
          } catch (e) { alert("Не получилось: " + e.message); }
        };
      });
    }

    // Название+категории сохраняются одним вызовом — из строки таблицы и из
    // модалки (см. openPuzzleEditModal ниже), оба места дёргают эту же
    // функцию, а не держат по копии Promise.all с теми же двумя эндпоинтами.
    // titleEn — необязательный (см. правку «GigaChat-кнопка + bulk edit»):
    // строка таблицы его не задаёт вовсе (там нет такого поля ввода),
    // только применение предложения GigaChat передаёт его явно.
    async function savePuzzle(pid, title, categoryId, titleEn) {
      const titleBody = titleEn !== undefined ? { title, titleEn } : { title };
      await Promise.all([
        api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}/title`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(titleBody),
        }),
        api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}/category`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryId }),
        }),
      ]);
    }

    /** Одно предложение GigaChat для пазла pid — только читает, не пишет
     *  (см. Puzzle server.js /internal/puzzles/:id/title/suggest). Общая
     *  для кнопки «✨» на строке, массового «Предложить названия» ниже и
     *  двух кнопок в модалке «фото целиком» (см. openPuzzleEditModal). mode
     *  — "text" (по умолчанию, дешевле и точнее для существующего названия)
     *  или "image" — по САМОЙ фотографии, старое название в запрос не идёт
     *  вовсе (см. правку «По фото — без старого названия» в Puzzle/gigachat.js):
     *  именно за этим режим и нужен, когда прежнее название — болванка. */
    async function suggestTitle(pid, mode) {
      return api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}/title/suggest`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: mode || "text" }),
      });
    }

    /** Редактирование прямо в модалке «фото целиком» (см. openPhotoModalShell)
        — название и категория тут же, без похода к строке таблицы. Строку
        таблицы при этом не трогаем — она остаётся рабочей и без модалки,
        просто теперь два независимых способа поправить одно и то же (оба
        зовут savePuzzle выше). Вариантов сложности тут нет — в форме
        редактирования это не то, что правят. */
    function openPuzzleEditModal(p) {
      const backdrop = openPhotoModalShell(p.title, baseUrl + p.imageUrl, `
        <div class="bh-modal-fields">
          <label style="display:flex;flex-direction:column;gap:.3rem">
            <span style="display:flex;align-items:center;justify-content:space-between;gap:.5rem">
              <span>Название</span>
              <span class="bh-toolbar" style="margin:0;gap:.3rem">
                <button class="bh-btn" id="bhSuggestText" type="button" title="Предложить название по старому тексту через GigaChat"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M4 6h16M4 12h10M4 18h7"/></svg> По тексту</button>
                <button class="bh-btn" id="bhSuggestImage" type="button" title="Предложить название по самой фотографии через GigaChat (старое название не учитывается)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg> По фото</button>
              </span>
            </span>
            <input type="text" id="bhEditTitle" value="${escapeHtml(p.title)}">
          </label>
          <div id="bhGigaPreview" hidden></div>
          <label style="display:flex;flex-direction:column;gap:.3rem;margin-top:.7rem">
            <span>Категория</span>
            ${categorySelectHtml("bhEditCategory", p.categoryId || "")}
          </label>
          <div class="bh-stat-row" style="margin-top:.5rem"><span>Добавлено</span><b>${escapeHtml(new Date(p.createdAt).toLocaleString("ru-RU"))}</b></div>
        </div>
        <div class="bh-toolbar">
          <button class="bh-btn" id="bhEditSave">Сохранить</button>
          <button class="bh-btn danger" id="bhEditDelete">Удалить</button>
        </div>
      `);
      // «✨ по тексту» / «✨ по фото» — та же механика предложения, что у
      // построчной кнопки в таблице (см. ниже, data-action="suggest"):
      // показываем предложение и ждём подтверждения, ничего не применяем
      // сразу. Отличаются только режимом (mode), который сервер понимает
      // сам — Admin просто прокидывает "text"/"image" дальше (см. Puzzle
      // server.js /internal/puzzles/:id/title/suggest).
      const preview = backdrop.querySelector("#bhGigaPreview");
      const runSuggest = async (mode, btn) => {
        const otherBtn = backdrop.querySelector(mode === "image" ? "#bhSuggestText" : "#bhSuggestImage");
        btn.disabled = true;
        otherBtn.disabled = true;
        const originalText = btn.textContent;
        btn.textContent = "…";
        try {
          const data = await suggestTitle(p.id, mode);
          preview.hidden = false;
          preview.innerHTML = `
            <div class="bh-toolbar" style="margin:.5rem 0;flex-wrap:wrap">
              <span class="bh-empty" style="padding:0">Предложено GigaChat (${mode === "image" ? "по фото" : "по тексту"}):</span>
              <b>${escapeHtml(data.title)}</b>
              <span style="opacity:.7">EN: ${escapeHtml(data.titleEn)}</span>
              <button class="bh-btn" id="bhGigaApply" type="button">Применить</button>
              <button class="bh-btn" id="bhGigaDismiss" type="button">Отмена</button>
            </div>`;
          preview.querySelector("#bhGigaDismiss").onclick = () => { preview.hidden = true; preview.innerHTML = ""; };
          preview.querySelector("#bhGigaApply").onclick = () => {
            backdrop.querySelector("#bhEditTitle").value = data.title;
            preview.hidden = true;
            preview.innerHTML = "";
            preview.dataset.appliedTitle = data.title;
            preview.dataset.titleEn = data.titleEn;
          };
        } catch (e) {
          alert("Не получилось: " + e.message);
        }
        btn.disabled = false;
        otherBtn.disabled = false;
        btn.textContent = originalText;
      };
      backdrop.querySelector("#bhSuggestText").onclick = (e) => runSuggest("text", e.currentTarget);
      backdrop.querySelector("#bhSuggestImage").onclick = (e) => runSuggest("image", e.currentTarget);
      backdrop.querySelector("#bhEditSave").onclick = async () => {
        const titleInput = backdrop.querySelector("#bhEditTitle");
        const title = titleInput.value.trim();
        if (!title) { alert("Название не может быть пустым."); titleInput.focus(); return; }
        const select = backdrop.querySelector("#bhEditCategory");
        const categoryId = select ? select.value : "";
        const saveBtn = backdrop.querySelector("#bhEditSave");
        saveBtn.disabled = true;
        try {
          // titleEn — только если title всё ещё совпадает с последним
          // применённым предложением GigaChat (см. «Применить» в runSuggest
          // выше): иначе админ мог поправить текст руками уже ПОСЛЕ
          // применения, и старый EN-перевод ему бы уже не соответствовал
          // (savePuzzle с titleEn===undefined его тогда не трогает).
          const titleEn = preview.dataset.appliedTitle === title ? preview.dataset.titleEn : undefined;
          await savePuzzle(p.id, title, categoryId, titleEn);
          closePhotoModal();
          await loadList();
        } catch (e) { alert("Не получилось: " + e.message); saveBtn.disabled = false; }
      };
      backdrop.querySelector("#bhEditDelete").onclick = async () => {
        if (!confirm(`Удалить «${p.title}» из библиотеки? Если этим пазлом уже играли в какой-то комнате, сервис откажет.`)) return;
        try {
          await api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(p.id)}`, { method: "DELETE" });
          closePhotoModal();
          await loadList();
        } catch (e) { alert("Не получилось: " + e.message); }
      };
    }

    let allPuzzles = []; // полный список с последней загрузки — фильтры ниже работают по нему на месте, без похода на сервер

    // Фильтр по названию/категории — на клиенте: библиотека админ-загруженных
    // картинок даже после массового импорта с Pexels остаётся сотнями, не
    // десятками тысяч строк, отдельная серверная фильтрация/пагинация тут
    // не окупается (в отличие, скажем, от витрины фильмов у Movies).
    function renderList(rows) {
      // Отмеченные строки — сброс на каждый новый рендер (смена фильтра,
      // перезагрузка после сохранения/удаления, см. комментарий у
      // selectedIds выше) — не переживают, чтобы не отмечать невидимое.
      selectedIds.clear();
      updateBulkActionsBar();
      if (!rows.length) { listBox.innerHTML = `<div class="bh-empty">${allPuzzles.length ? "Ничего не подходит под фильтр" : "Пока ничего не добавлено"}</div>`; return; }
      listBox.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th><input type="checkbox" id="puzzleSelectAll" title="Отметить все"></th><th></th><th>Название</th><th>Категория</th><th>Вариантов</th><th>Добавлено</th><th></th></tr></thead>
          <tbody>${rows.map(p => `
            <tr data-id="${escapeHtml(p.id)}">
              <td><input type="checkbox" data-role="select"></td>
              <td><img class="bh-modal-thumb" src="${escapeHtml(baseUrl + p.imageUrl)}" alt="" style="width:48px;height:36px;object-fit:cover;border-radius:4px;display:block"></td>
              <td><input type="text" class="bh-input-narrow" data-role="title" value="${escapeHtml(p.title)}" style="width:11em"></td>
              <td>
                <div data-role="category">${categorySelectHtml("rowCategory-" + escapeHtml(p.id), p.categoryId || "")}</div>
              </td>
              <td>${p.variants}</td>
              <td>${new Date(p.createdAt).toLocaleDateString("ru-RU")}</td>
              <td class="bh-toolbar" style="margin:0">
                <button class="bh-btn" data-action="suggest" title="Предложить название через GigaChat"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/></svg></button>
                <button class="bh-btn" data-action="save">Сохранить</button>
                <button class="bh-btn danger" data-action="delete">Удалить</button>
              </td>
            </tr>`).join("")}</tbody>
        </table></div>`;
      // Клик по миниатюре — модалка с редактированием прямо там (см.
      // openPuzzleEditModal выше): 48px в таблице мало, чтобы разглядеть
      // картинку, особенно после массового импорта с Pexels, а раз уже
      // открыли — заодно можно поправить название/категории, не закрывая.
      listBox.querySelectorAll("tr[data-id]").forEach(tr => {
        const p = rows.find(r => String(r.id) === tr.dataset.id);
        if (!p) return;
        tr.querySelector("img").onclick = () => openPuzzleEditModal(p);
      });
      // Живой счётчик несохранённых правок для «Сохранить изменения» ниже —
      // на каждый ввод/смену категории, а не только на blur, чтобы кнопка
      // не выглядела мёртвой, пока правишь сразу несколько строк подряд.
      listBox.querySelectorAll('[data-role="title"], [data-role="category"] select').forEach(input => {
        input.addEventListener("input", updateBulkSaveButton);
        input.addEventListener("change", updateBulkSaveButton);
      });
      updateBulkSaveButton();
      // Чекбоксы строк — bulk edit (см. правку «GigaChat-кнопка + bulk edit»),
      // отдельно от «Сохранить изменения» (та копит правки полей, эта копит
      // ВЫБОР строк для действия сразу над всеми). «Отметить все» в шапке —
      // обычный чекбокс, не нативный tristate: просто синхронизируем его
      // checked/indeterminate по факту клика по нему самому или по строкам.
      const selectAllBox = listBox.querySelector("#puzzleSelectAll");
      listBox.querySelectorAll('input[data-role="select"]').forEach(cb => {
        cb.addEventListener("change", () => {
          const pid = cb.closest("tr").dataset.id;
          if (cb.checked) selectedIds.add(pid); else selectedIds.delete(pid);
          selectAllBox.checked = rows.every(r => selectedIds.has(String(r.id)));
          selectAllBox.indeterminate = !selectAllBox.checked && selectedIds.size > 0;
          updateBulkActionsBar();
        });
      });
      selectAllBox.addEventListener("change", () => {
        listBox.querySelectorAll('input[data-role="select"]').forEach(cb => {
          cb.checked = selectAllBox.checked;
          const pid = cb.closest("tr").dataset.id;
          if (selectAllBox.checked) selectedIds.add(pid); else selectedIds.delete(pid);
        });
        selectAllBox.indeterminate = false;
        updateBulkActionsBar();
      });
      listBox.querySelectorAll("button[data-action='delete']").forEach(btn => {
        btn.onclick = async () => {
          const tr = btn.closest("tr");
          const pid = tr.dataset.id;
          const title = tr.querySelector('[data-role="title"]').value;
          if (!confirm(`Удалить «${title}» из библиотеки? Если этим пазлом уже играли в какой-то комнате, сервис откажет.`)) return;
          try {
            await api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}`, { method: "DELETE" });
            await loadList();
          } catch (e) { alert("Не получилось: " + e.message); }
        };
      });
      // Название и категории сохраняются одной кнопкой, не по каждому
      // изменению отдельно — с несколькими независимыми полями/чекбоксами
      // применение на лету было бы дёргано (N запросов на N правок вместо
      // одного). Название пуcтым не бывает — после импорта с Pexels у
      // фото без alt-текста оно уходит "Пазл с Pexels" (см.
      // wirePexelsImport), но иногда его всё равно хочется поправить руками.
      listBox.querySelectorAll("button[data-action='save']").forEach(btn => {
        btn.onclick = async () => {
          const tr = btn.closest("tr");
          const pid = tr.dataset.id;
          const titleInput = tr.querySelector('[data-role="title"]');
          const title = titleInput.value.trim();
          if (!title) { alert("Название не может быть пустым."); titleInput.focus(); return; }
          const categorySelect = tr.querySelector('[data-role="category"] select');
          const categoryId = categorySelect ? categorySelect.value : "";
          btn.disabled = true;
          try {
            await savePuzzle(pid, title, categoryId);
            titleInput.value = title;
            const p = allPuzzles.find(x => String(x.id) === pid);
            if (p) { p.title = title; p.categoryId = categoryId || null; }
            updateBulkSaveButton();
          } catch (e) {
            alert("Не получилось: " + e.message);
          }
          btn.disabled = false;
        };
      });
      // «✨» — предложение GigaChat для ОДНОЙ строки, тот же принцип, что и
      // у массового запуска ниже (runBulkSuggest): показываем
      // предложение и ждём подтверждения, не переписываем title сразу.
      // Превью — отдельная строка таблицы сразу под исходной (colspan на
      // всю ширину), не модалка — не хочется прятать саму строку, пока
      // сравниваешь.
      listBox.querySelectorAll("button[data-action='suggest']").forEach(btn => {
        btn.onclick = async () => {
          const tr = btn.closest("tr");
          const pid = tr.dataset.id;
          tr.nextElementSibling?.classList.contains("bh-giga-preview") && tr.nextElementSibling.remove();
          btn.disabled = true;
          const originalHtml = btn.innerHTML;
          btn.textContent = "…";
          try {
            const data = await suggestTitle(pid);
            const preview = document.createElement("tr");
            preview.className = "bh-giga-preview";
            preview.innerHTML = `<td></td><td colspan="6">
              <div class="bh-toolbar" style="margin:.3rem 0">
                <span class="bh-empty" style="padding:0">Предложено GigaChat:</span>
                <b>${escapeHtml(data.title)}</b>
                <span style="opacity:.7">EN: ${escapeHtml(data.titleEn)}</span>
                <button class="bh-btn" data-action="apply-suggestion">Применить</button>
                <button class="bh-btn" data-action="dismiss-suggestion">Отмена</button>
              </div>
            </td>`;
            tr.after(preview);
            preview.querySelector('[data-action="dismiss-suggestion"]').onclick = () => preview.remove();
            preview.querySelector('[data-action="apply-suggestion"]').onclick = async () => {
              const applyBtn = preview.querySelector('[data-action="apply-suggestion"]');
              applyBtn.disabled = true;
              const categorySelect = tr.querySelector('[data-role="category"] select');
              const categoryId = categorySelect ? categorySelect.value : "";
              try {
                await savePuzzle(pid, data.title, categoryId, data.titleEn);
                const p = allPuzzles.find(x => String(x.id) === pid);
                if (p) { p.title = data.title; p.titleEn = data.titleEn; p.categoryId = categoryId || null; }
                tr.querySelector('[data-role="title"]').value = data.title;
                preview.remove();
                updateBulkSaveButton();
              } catch (e) { alert("Не получилось: " + e.message); applyBtn.disabled = false; }
            };
          } catch (e) {
            alert("Не получилось: " + e.message);
          }
          btn.disabled = false;
          btn.innerHTML = originalHtml;
        };
      });
    }

    /** Показывает/прячет панель массовых действий и обновляет счётчик — на
     *  каждое (де)отмечание строки (см. renderList). */
    function updateBulkActionsBar() {
      const n = selectedIds.size;
      bulkActionsBar.hidden = n === 0;
      if (!n) return;
      bulkCountEl.textContent = `Отмечено: ${n}`;
      bulkCategoryBox.innerHTML = categorySelectHtml("puzzleBulkCategorySelect", "");
    }

    document.getElementById("puzzleBulkCategoryApplyBtn").onclick = async () => {
      const btn = document.getElementById("puzzleBulkCategoryApplyBtn");
      const select = bulkCategoryBox.querySelector("select");
      const categoryId = select ? select.value : "";
      const ids = [...selectedIds];
      if (!ids.length) return;
      btn.disabled = true;
      let done = 0, failed = 0;
      for (const pid of ids) {
        try {
          await api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}/category`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryId }),
          });
          done++;
        } catch { failed++; }
      }
      bulkGigaResultEl.innerHTML = `<div class="bh-card"><div class="bh-stat-row"><span>Категория применена</span><b>${done}</b></div>${failed ? `<div class="bh-stat-row"><span>Ошибок</span><b>${failed}</b></div>` : ""}</div>`;
      btn.disabled = false;
      await loadList();
    };

    document.getElementById("puzzleBulkDeleteBtn").onclick = async () => {
      const ids = [...selectedIds];
      if (!ids.length) return;
      if (!confirm(`Удалить ${ids.length} пазлов из библиотеки? Те, которыми уже играли в какой-то комнате, сервис откажется удалять.`)) return;
      const btn = document.getElementById("puzzleBulkDeleteBtn");
      btn.disabled = true;
      let done = 0, failed = 0;
      for (const pid of ids) {
        bulkGigaResultEl.innerHTML = `<div class="bh-empty">Удаляю ${done + failed + 1} из ${ids.length}…</div>`;
        try {
          await api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(pid)}`, { method: "DELETE" });
          done++;
        } catch { failed++; }
      }
      bulkGigaResultEl.innerHTML = `<div class="bh-card"><div class="bh-stat-row"><span>Удалено</span><b>${done}</b></div>${failed ? `<div class="bh-stat-row"><span>Не удалось (в комнате)</span><b>${failed}</b></div>` : ""}</div>`;
      btn.disabled = false;
      await loadList();
    };

    /** Массовое предложение GigaChat (см. правку «GigaChat-кнопка + bulk
     *  edit», mode — правку «Bulk по фото») — последовательно, не
     *  Promise.all (тот же приём, что у bulkSaveBtn/импорта с Pexels: виден
     *  прогресс, не бьём по Puzzle пачкой запросов на десятки строк разом,
     *  каждый запрос сам по себе не быстрый — реально ходит в GigaChat).
     *  Результат — список с чекбоксами (по умолчанию отмечены все, кроме
     *  тех, что упали с ошибкой) и одной кнопкой «Применить отмеченные» —
     *  тот же принцип «показать и подождать подтверждения», что и у
     *  одиночной «✨» в renderList. Общая для обеих кнопок (по тексту/по
     *  фото) — отличаются только mode, который просто прокидывается в
     *  suggestTitle.*/
    async function runBulkSuggest(mode, btn) {
      const ids = [...selectedIds];
      if (!ids.length) return;
      btn.disabled = true;
      const results = [];
      for (const [i, pid] of ids.entries()) {
        const p = allPuzzles.find(x => String(x.id) === pid);
        bulkGigaResultEl.innerHTML = `<div class="bh-empty">Спрашиваю GigaChat (${mode === "image" ? "по фото" : "по тексту"}) — ${i + 1} из ${ids.length}…</div>`;
        try {
          const data = await suggestTitle(pid, mode);
          results.push({ pid, oldTitle: p ? p.title : pid, title: data.title, titleEn: data.titleEn, categoryId: p ? p.categoryId : "", error: null });
        } catch (e) {
          results.push({ pid, oldTitle: p ? p.title : pid, error: e.message });
        }
      }
      btn.disabled = false;
      renderBulkGigaReview(results);
    }
    document.getElementById("puzzleBulkSuggestTextBtn").onclick = e => runBulkSuggest("text", e.currentTarget);
    document.getElementById("puzzleBulkSuggestImageBtn").onclick = e => runBulkSuggest("image", e.currentTarget);

    function renderBulkGigaReview(results) {
      const ok = results.filter(r => !r.error);
      const failed = results.filter(r => r.error);
      bulkGigaResultEl.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th></th><th>Было</th><th>Стало (RU)</th><th>Стало (EN)</th></tr></thead>
          <tbody>${ok.map(r => `
            <tr data-pid="${escapeHtml(r.pid)}">
              <td><input type="checkbox" checked></td>
              <td>${escapeHtml(r.oldTitle)}</td>
              <td>${escapeHtml(r.title)}</td>
              <td style="opacity:.7">${escapeHtml(r.titleEn)}</td>
            </tr>`).join("")}
          ${failed.map(r => `
            <tr><td></td><td>${escapeHtml(r.oldTitle)}</td><td colspan="2" style="color:var(--danger)">Ошибка: ${escapeHtml(r.error)}</td></tr>`).join("")}
          </tbody>
        </table></div>
        <div class="bh-toolbar">
          <button class="bh-btn" id="bulkGigaApplyBtn">Применить отмеченные</button>
          <button class="bh-btn" id="bulkGigaCancelBtn">Отмена</button>
        </div>`;
      document.getElementById("bulkGigaCancelBtn").onclick = () => { bulkGigaResultEl.innerHTML = ""; };
      document.getElementById("bulkGigaApplyBtn").onclick = async () => {
        const applyBtn = document.getElementById("bulkGigaApplyBtn");
        applyBtn.disabled = true;
        const checked = [...bulkGigaResultEl.querySelectorAll("tr[data-pid]")].filter(tr => tr.querySelector("input").checked);
        let done = 0, failedApply = 0;
        for (const tr of checked) {
          const pid = tr.dataset.pid;
          const r = ok.find(x => x.pid === pid);
          try {
            await savePuzzle(pid, r.title, r.categoryId || "", r.titleEn);
            const p = allPuzzles.find(x => String(x.id) === pid);
            if (p) { p.title = r.title; p.titleEn = r.titleEn; }
            done++;
          } catch { failedApply++; }
        }
        bulkGigaResultEl.innerHTML = `<div class="bh-card"><div class="bh-stat-row"><span>Применено</span><b>${done}</b></div>${failedApply ? `<div class="bh-stat-row"><span>Ошибок</span><b>${failedApply}</b></div>` : ""}</div>`;
        await loadList();
      };
    }

    /** Строки, у которых название/категория в DOM разошлись с тем, что
        реально загружено (allPuzzles) — источник правды для счётчика и для
        самого массового сохранения ниже. Пустое название в списке изменений
        не оказывается: пустая строка не проходит валидацию title у Puzzle
        всё равно, отфильтровываем тут же, а не только на клике «Сохранить
        изменения». */
    function getDirtyRows() {
      const out = [];
      listBox.querySelectorAll("tr[data-id]").forEach(tr => {
        const pid = tr.dataset.id;
        const p = allPuzzles.find(x => String(x.id) === pid);
        if (!p) return;
        const title = tr.querySelector('[data-role="title"]').value.trim();
        const categorySelect = tr.querySelector('[data-role="category"] select');
        const categoryId = categorySelect ? categorySelect.value : "";
        const changed = title !== p.title || categoryId !== (p.categoryId || "");
        if (changed && title) out.push({ pid, title, categoryId, tr });
      });
      return out;
    }

    function updateBulkSaveButton() {
      const n = getDirtyRows().length;
      bulkSaveBtn.disabled = n === 0;
      bulkSaveBtn.textContent = `Сохранить изменения (${n})`;
    }

    // Одной кнопкой — все правки по всем видимым строкам разом, вместо
    // «Сохранить» на каждой отдельно, когда меняешь категории массово после
    // импорта. Последовательно, не Promise.all — тот же приём, что у
    // импорта с Pexels: видно прогресс и не бьём по Puzzle пачкой запросов
    // разом на сотню строк.
    bulkSaveBtn.onclick = async () => {
      const dirty = getDirtyRows();
      if (!dirty.length) return;
      bulkSaveBtn.disabled = true;
      let done = 0, failed = 0;
      for (const row of dirty) {
        bulkSaveResultEl.innerHTML = `<div class="bh-empty">Сохраняю ${done + failed + 1} из ${dirty.length}…</div>`;
        try {
          await savePuzzle(row.pid, row.title, row.categoryId);
          const p = allPuzzles.find(x => String(x.id) === row.pid);
          if (p) { p.title = row.title; p.categoryId = row.categoryId || null; }
          done++;
        } catch (e) { failed++; }
      }
      bulkSaveResultEl.innerHTML = `
        <div class="bh-card">
          <div class="bh-stat-row"><span>Сохранено</span><b>${done}</b></div>
          ${failed ? `<div class="bh-stat-row"><span>Ошибок</span><b>${failed}</b></div>` : ""}
        </div>`;
      updateBulkSaveButton();
    };

    function applyFilter() {
      const query = filterSearchInput.value.trim().toLowerCase();
      const categoryId = filterCategorySelect.value;
      const filtered = allPuzzles.filter(p =>
        (!query || p.title.toLowerCase().includes(query)) &&
        (!categoryId || p.categoryId === categoryId)
      );
      renderList(filtered);
    }

    async function loadList() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/puzzles`);
      } catch (e) {
        listBox.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      allPuzzles = data.puzzles || [];
      // Опции селекта — из тех же approved-категорий, что и чекбоксы строк
      // (см. categories выше); сохраняем текущий выбор, если категория никуда
      // не делась, чтобы фильтр не сбрасывался на каждый loadList() (после
      // сохранения строки, удаления и т.п.).
      const approved = categories.filter(c => c.status === "approved");
      const selected = filterCategorySelect.value;
      filterCategorySelect.innerHTML = `<option value="">Все категории</option>${approved.map(c =>
        `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("")}`;
      if (approved.some(c => c.id === selected)) filterCategorySelect.value = selected;
      applyFilter();
    }

    function readImageAsBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
        reader.onload = () => {
          const dataUrl = String(reader.result);
          const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
          const img = new Image();
          img.onload = () => resolve({ base64, width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => reject(new Error("Файл не похож на картинку"));
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      });
    }

    filterSearchInput.oninput = applyFilter;
    filterCategorySelect.onchange = applyFilter;

    document.getElementById("categoryCreateBtn").onclick = async () => {
      const input = document.getElementById("categoryCreateName");
      const slugInput = document.getElementById("categoryCreateSlug");
      const nameEnInput = document.getElementById("categoryCreateNameEn");
      const name = input.value.trim();
      const slug = slugInput.value.trim();
      const nameEn = nameEnInput.value.trim();
      if (!name) { alert("Укажите название категории."); return; }
      try {
        // slug/nameEn — необязательные поля (см. план «Алиас и публичное
        // название категории», «Английский язык в интерфейсе»): не
        // заполнили — сервер сам выведет slug из name, nameEn просто
        // остаётся пустым (клиент тогда показывает name всегда).
        const body = { name };
        if (slug) body.slug = slug;
        if (nameEn) body.nameEn = nameEn;
        await api(`/api/services/${encodeURIComponent(id)}/categories`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        input.value = "";
        slugInput.value = "";
        nameEnInput.value = "";
        await loadCategories();
        await loadList(); // подтягивает новую категорию и в фильтр, и в чекбоксы строк
      } catch (e) { alert("Не получилось: " + e.message); }
    };

    document.getElementById("puzzleUploadBtn").onclick = async () => {
      const title = document.getElementById("puzzleUploadTitle").value.trim();
      const uploadCategorySelect = uploadCategoriesBox.querySelector("select");
      const categoryId = uploadCategorySelect ? uploadCategorySelect.value : "";
      const fileInput = document.getElementById("puzzleUploadFile");
      const file = fileInput.files[0];
      if (!title) { alert("Укажите название."); return; }
      if (!file) { alert("Выберите картинку."); return; }
      resultEl.innerHTML = `<div class="bh-empty">Загружаю…</div>`;
      try {
        const { base64, width, height } = await readImageAsBase64(file);
        const data = await api(`/api/services/${encodeURIComponent(id)}/puzzles`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, imageBase64: base64, width, height, categoryId }),
        });
        resultEl.innerHTML = `<div class="bh-card"><div class="bh-stat-row"><span>${escapeHtml(data.title)}</span><b>${data.variants.length} вариантов сложности</b></div></div>`;
        document.getElementById("puzzleUploadTitle").value = "";
        fileInput.value = "";
        await loadList();
      } catch (e) {
        resultEl.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
      }
    };

    await loadCategories();
    await loadList();
  }

  /** Импорт из Pexels (см. Admin/server.js /api/pexels/search и
      /api/services/:id/pexels/import, PEXELS_API_KEY) — быстрое наполнение
      дефолтной библиотеки: находим фото по запросу, отмечаем нужные, разом
      закидываем в библиотеку с общим набором категорий. Название пазла —
      alt-текст Pexels, а если его нет (частый случай) — название первой
      выбранной категории + номер по счёту в этом импорте, не голое
      "Библиотека"/общая заглушка. Редактировать тут негде, это быстрое
      накидывание болванок, точечная правка названия/категорий уже есть в
      таблице на вкладке «Библиотека» после импорта. */
  async function wirePexelsImport(id) {
    const el = document.getElementById("pexelsImport");
    el.innerHTML = `
      <div class="bh-toolbar">
        <input type="text" class="bh-input-narrow" id="pexelsQuery" placeholder="Запрос, напр. mountains" style="width:16em">
        <button class="bh-btn" id="pexelsSearchBtn">Искать</button>
      </div>
      <div id="pexelsRateLimit"></div>
      <div class="bh-section-title">Категории для импортируемых</div>
      <div id="pexelsCategories"><div class="bh-empty">Загрузка…</div></div>
      <div id="pexelsResults"><div class="bh-empty">Введите запрос и нажмите «Искать»</div></div>
      <div id="pexelsPager"></div>
      <div class="bh-toolbar" id="pexelsImportBar" hidden>
        <button class="bh-btn" id="pexelsImportBtn" disabled>Импортировать выбранные (0)</button>
      </div>
      <div id="pexelsImportResult"></div>
    `;
    const categoriesBox = document.getElementById("pexelsCategories");
    const rateLimitEl = document.getElementById("pexelsRateLimit");
    const resultsEl = document.getElementById("pexelsResults");
    const pagerEl = document.getElementById("pexelsPager");
    const importBar = document.getElementById("pexelsImportBar");
    const importBtn = document.getElementById("pexelsImportBtn");
    const importResultEl = document.getElementById("pexelsImportResult");
    let photos = []; // последний результат поиска — для сопоставления с чекбоксами при импорте
    let categories = []; // полный список — нужен ниже, чтобы взять русское name категории для болванки-названия

    async function loadCategories() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/categories`);
      } catch (e) {
        categoriesBox.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      categories = data.categories || [];
      const approved = (data.categories || []).filter(c => c.status === "approved");
      categoriesBox.innerHTML = approved.length
        ? `<select id="pexelsCategory">
            <option value="">— без категории —</option>
            ${approved.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("")}
          </select>`
        : `<div class="bh-empty">Нет ни одной категории — создайте на вкладке «Библиотека»</div>`;
    }

    function updateImportButton() {
      const n = resultsEl.querySelectorAll("input:checked").length;
      importBtn.disabled = n === 0;
      importBtn.textContent = `Импортировать выбранные (${n})`;
    }

    // Отдельной ручки «сколько осталось» у Pexels нет — лимит виден только в
    // заголовках ответа на сам /search (см. Admin/server.js), поэтому
    // обновляется тут же, после каждого поиска, а не запрашивается отдельно.
    function renderRateLimit(rateLimit) {
      if (!rateLimit) { rateLimitEl.innerHTML = ""; return; }
      const low = rateLimit.remaining < rateLimit.limit * 0.05;
      rateLimitEl.innerHTML = `<div class="bh-stat-row"><span>Лимит Pexels${low ? " — почти исчерпан" : ""}</span><b>${rateLimit.remaining} / ${rateLimit.limit}${rateLimit.resetAt ? `, сброс ${new Date(rateLimit.resetAt).toLocaleString("ru-RU")}` : ""}</b></div>`;
    }

    async function search(page = 1) {
      const query = document.getElementById("pexelsQuery").value.trim();
      if (!query) { alert("Введите запрос."); return; }
      resultsEl.innerHTML = `<div class="bh-empty">Ищу…</div>`;
      pagerEl.innerHTML = "";
      let data;
      try {
        data = await api(`/api/pexels/search?query=${encodeURIComponent(query)}&page=${page}`);
        photos = data.photos || [];
        renderRateLimit(data.rateLimit);
      } catch (e) {
        importBar.hidden = true;
        resultsEl.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      if (!photos.length) { importBar.hidden = true; resultsEl.innerHTML = `<div class="bh-empty">Ничего не нашлось</div>`; return; }
      importBar.hidden = false;
      resultsEl.innerHTML = `<div class="bh-photo-grid">${photos.map(ph => `
        <label class="bh-photo-cell">
          <input type="checkbox" value="${escapeHtml(String(ph.id))}" hidden>
          <img src="${escapeHtml(ph.thumbUrl)}" alt="${escapeHtml(ph.alt)}" loading="lazy">
          <span class="bh-photo-caption">${escapeHtml(ph.photographer || "")}</span>
        </label>`).join("")}</div>`;
      updateImportButton();
      // Выбранное на предыдущей странице при листании теряется — сопоставлять
      // id между страницами ради сохранения десятка чекбоксов не того стоит,
      // это же просто накидывание болванок в библиотеку, не форма с данными.
      pagerEl.innerHTML = `
        <div class="bh-toolbar">
          <button class="bh-btn" id="pexelsPrevBtn" ${page <= 1 ? "disabled" : ""}>← Назад</button>
          <span class="bh-empty" style="padding:0">Страница ${page}</span>
          <button class="bh-btn" id="pexelsNextBtn" ${data.hasMore ? "" : "disabled"}>Вперёд →</button>
        </div>`;
      document.getElementById("pexelsPrevBtn").onclick = () => search(page - 1);
      document.getElementById("pexelsNextBtn").onclick = () => search(page + 1);
    }

    resultsEl.addEventListener("change", updateImportButton);
    document.getElementById("pexelsSearchBtn").onclick = () => search(1);
    document.getElementById("pexelsQuery").onkeydown = e => { if (e.key === "Enter") search(1); };

    importBtn.onclick = async () => {
      const checkedIds = [...resultsEl.querySelectorAll("input:checked")].map(cb => cb.value);
      if (!checkedIds.length) return;
      const categorySelect = categoriesBox.querySelector("select");
      const categoryId = categorySelect ? categorySelect.value : "";
      // Болванка для фото без alt-текста у Pexels — название выбранной
      // категории (человекочитаемое name, не технический slug — см. план
      // «Алиас и публичное название категории») плюс порядковый номер внутри
      // этого импорта, вместо голого "Библиотека"/общей заглушки: хоть
      // как-то понятно, что это, ещё до того как кто-то откроет и переименует.
      const selectedCategoryName = categoryId
        ? (categories.find(c => c.id === categoryId) || {}).name
        : null;
      importBtn.disabled = true;
      let done = 0, failed = 0, untitledCount = 0;
      for (const photoId of checkedIds) {
        const photo = photos.find(ph => String(ph.id) === photoId);
        // Alt у Pexels — часто целое описание за 80 символов (лимит
        // title у Puzzle, см. str() в её server.js): Puzzle не обрезает
        // длинное название, а целиком ОТБРАСЫВАЕТ его и подставляет свою
        // болванку "Библиотека" — снаружи выглядело так, будто мой фикс с
        // "Категория N" не сработал, хотя причина в этом обрезании, не в
        // пустом alt. Режем здесь же, до отправки.
        const title = (photo.alt.trim() || `${selectedCategoryName || "Пазл с Pexels"} ${++untitledCount}`).slice(0, 80);
        importResultEl.innerHTML = `<div class="bh-empty">Импортирую ${done + failed + 1} из ${checkedIds.length}…</div>`;
        try {
          await api(`/api/services/${encodeURIComponent(id)}/pexels/import`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              importUrl: photo.importUrl, width: photo.width, height: photo.height,
              // pexelsAlt (не title) — сырой alt с Pexels, ДАЖЕ пустой:
              // это сигнал Puzzle попробовать придумать короткое название
              // через GigaChat (текстом, если alt есть, иначе по самой
              // фотографии, см. правку «Короткие названия пазлов»). title
              // выше — прежняя болванка, страховка на случай, если GigaChat
              // не настроен или откажет.
              title, categoryId, pexelsAlt: photo.alt.trim(),
            }),
          });
          done++;
        } catch (e) { failed++; }
      }
      importResultEl.innerHTML = `
        <div class="bh-card">
          <div class="bh-stat-row"><span>Импортировано</span><b>${done}</b></div>
          ${failed ? `<div class="bh-stat-row"><span>Ошибок</span><b>${failed}</b></div>` : ""}
        </div>`;
      updateImportButton();
    };

    await loadCategories();
  }

  const MODERATION_STATUS_LABEL = {
    pending: '<span class="bh-badge">на модерации</span>',
    approved: '<span class="bh-badge admin">опубликовано</span>',
    rejected: '<span class="bh-badge disabled">отклонено</span>',
  };

  function closePhotoModal() {
    const el = document.getElementById("bhPhotoModal");
    if (el) el.remove();
    document.removeEventListener("keydown", closePhotoModalOnEsc);
  }
  function closePhotoModalOnEsc(e) { if (e.key === "Escape") closePhotoModal(); }

  /** Общий каркас модалки «фото целиком» — бэкдроп/закрытие/Esc/картинка,
      содержимое ниже картинки отдаёт вызывающий код целиком строкой HTML.
      Два разных использования (просмотр+реле на кнопки строки у очередей
      модерации, редактирование прямо в модалке у библиотеки — см.
      openPhotoModal и openPuzzleEditModal ниже) слишком разные, чтобы
      тащить оба в одну сигнатуру с полем «режим». */
  function openPhotoModalShell(title, imgUrl, bodyHtml) {
    closePhotoModal();
    const backdrop = document.createElement("div");
    backdrop.className = "bh-modal-backdrop";
    backdrop.id = "bhPhotoModal";
    backdrop.innerHTML = `
      <div class="bh-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="bh-modal-head">
          <h3>${escapeHtml(title)}</h3>
          <button class="bh-modal-close" aria-label="Закрыть">×</button>
        </div>
        ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="">` : ""}
        ${bodyHtml}
      </div>
    `;
    backdrop.querySelector(".bh-modal-close").onclick = closePhotoModal;
    backdrop.onclick = e => { if (e.target === backdrop) closePhotoModal(); };
    document.addEventListener("keydown", closePhotoModalOnEsc);
    document.body.appendChild(backdrop);
    return backdrop;
  }

  /** Просмотр фото из очередей модерации (см. wireRoomUploadQueue/
      wireModerationQueue) — только поля + кнопки-реле, никакого
      редактирования: approve/reject/ban там завязаны на confirm()/prompt()
      и статус конкретной заявки, тащить это в модалку как отдельную копию
      логики не стали. Кнопки НЕ дублируют действия строки — это реле:
      жмут настоящую кнопку строки и закрывают модалку, один источник
      правды на клик. */
  function openPhotoModal(photo, baseUrl, tr, fields) {
    const backdrop = openPhotoModalShell(photo.title, baseUrl + photo.imageUrl, `
      <div class="bh-modal-fields">${fields.map(([k, v]) => `<div class="bh-stat-row"><span>${escapeHtml(k)}</span><b>${v}</b></div>`).join("")}</div>
      <div class="bh-toolbar" id="bhPhotoModalActions"></div>
    `);
    const actionsEl = backdrop.querySelector("#bhPhotoModalActions");
    tr.querySelectorAll("td.bh-toolbar button").forEach(rowBtn => {
      const relayBtn = document.createElement("button");
      relayBtn.className = rowBtn.className;
      relayBtn.textContent = rowBtn.textContent;
      relayBtn.onclick = () => { closePhotoModal(); rowBtn.click(); };
      actionsEl.appendChild(relayBtn);
    });
  }

  /** Очередь ЗАГРУЗКИ В КОМНАТУ — фоновая модерация, отдельная от заявок на
      публикацию (см. Puzzle server.js /internal/moderation/room-uploads,
      план «Разделение модерации: загрузка в комнату vs публикация +
      письма»): своё фото видно в комнате сразу после загрузки
      (самосертификация галочкой при загрузке), но ждёт проверки админом
      постфактум. «Отклонить» тут СРАЗУ удаляет группу (в отличие от
      отклонения публикации, которое просто помечает статус) — раз фото
      нарушает правила загрузки в комнату, держать его там незачем, отдельной
      кнопки «Удалить» поэтому нет. Почти копия wireModerationQueue ниже —
      тот же baseUrl-префикс картинок, та же общая кнопка «Забанить». */
  async function wireRoomUploadQueue(id, baseUrl) {
    const el = document.getElementById("roomUploadQueue");

    async function load() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/moderation/room-uploads`);
      } catch (e) {
        el.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      const rows = data.photos || [];
      if (!rows.length) { el.innerHTML = `<div class="bh-empty">Нечего проверять</div>`; return; }
      el.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th></th><th>Название</th><th>Загрузил</th><th>Комната</th><th>Загружено</th><th></th></tr></thead>
          <tbody>${rows.map(p => `
            <tr data-id="${escapeHtml(p.id)}" data-owner="${escapeHtml(p.ownerUserId || "")}" data-device="${escapeHtml(p.uploadDevice || "")}">
              <td><img class="bh-modal-thumb" src="${escapeHtml(baseUrl + p.imageUrl)}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:4px;display:block"></td>
              <td>${escapeHtml(p.title)}</td>
              <td><code>${escapeHtml(p.ownerUserId || "—")}</code></td>
              <td>${escapeHtml(p.roomTitle || "—")}</td>
              <td>${new Date(p.createdAt).toLocaleDateString("ru-RU")}</td>
              <td class="bh-toolbar" style="margin:0">
                <button class="bh-btn" data-action="approve">Одобрить</button>
                <button class="bh-btn" data-action="reject">Отклонить</button>
                <button class="bh-btn danger" data-action="ban">Забанить</button>
              </td>
            </tr>`).join("")}</tbody>
        </table></div>`;

      el.querySelectorAll("tr[data-id]").forEach(tr => {
        const photoId = tr.dataset.id, ownerUserId = tr.dataset.owner, deviceId = tr.dataset.device;
        const title = tr.children[1].textContent;
        const setBusy = busy => tr.querySelectorAll("button").forEach(b => b.disabled = busy);
        const btn = action => tr.querySelector(`button[data-action="${action}"]`);

        const photo = rows.find(r => String(r.id) === photoId);
        tr.querySelector("img").onclick = async () => {
          const usersMap = await getUsersMap();
          openPhotoModal(photo, baseUrl, tr, [
            ["Загрузил", uploaderFieldHtml(photo.ownerUserId, usersMap)],
            ["Устройство", `<code>${escapeHtml(photo.uploadDevice || "—")}</code>`],
            ["Комната", escapeHtml(photo.roomTitle || "—")],
            ["Согласие при загрузке", photo.consentAt ? escapeHtml(new Date(photo.consentAt).toLocaleString("ru-RU")) : "не получено"],
            ["Загружено", escapeHtml(new Date(photo.createdAt).toLocaleString("ru-RU"))],
          ]);
        };

        btn("approve").onclick = async () => {
          setBusy(true);
          try { await api(`/api/services/${encodeURIComponent(id)}/moderation/room-uploads/${encodeURIComponent(photoId)}/approve`, { method: "POST" }); await load(); refreshModerationBadge(id); }
          catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        btn("reject").onclick = async () => {
          const reason = prompt(`Причина отказа для «${title}» (фото будет удалено):`);
          if (reason === null) return;
          setBusy(true);
          try {
            await api(`/api/services/${encodeURIComponent(id)}/moderation/room-uploads/${encodeURIComponent(photoId)}/reject`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
            });
            await load();
            refreshModerationBadge(id);
          } catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        // Та же общая кнопка «Забанить» (аккаунт+устройство разом), что и в
        // очереди публикации ниже — см. комментарий там же.
        btn("ban").onclick = async () => {
          if (!ownerUserId && !deviceId) {
            alert("У этого фото нет ни владельца-аккаунта, ни device-id — банить нечего.");
            return;
          }
          const lines = [`Заблокировать того, кто загрузил «${title}»?`];
          if (ownerUserId) lines.push("— аккаунт: блокирует вход во ВСЕХ сервисах BurningHouse, не только в Puzzle");
          if (deviceId) lines.push("— устройство: следующая загрузка с той же cookie отобьётся");
          if (!confirm(lines.join("\n"))) return;
          let reason;
          if (deviceId) {
            reason = prompt("Причина бана устройства (для лога):");
            if (reason === null) return;
          }
          setBusy(true);
          try {
            if (ownerUserId) {
              await api(`/api/users/${encodeURIComponent(ownerUserId)}/disabled`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true }) });
            }
            if (deviceId) {
              await api(`/api/devices/${encodeURIComponent(deviceId)}/banned`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true, reason }),
              });
            }
            alert("Забанено.");
          } catch (e) { alert("Не получилось: " + e.message); }
          setBusy(false);
        };
      });
    }

    await load();
  }

  /** Вкладка «Модерация» (только Puzzle, см. Puzzle server.js
      /internal/moderation/photos) — ЗАЯВКИ НА ПУБЛИКАЦИЮ: только фото,
      которые хоть раз отправлялись на публикацию (см. план «Разделение
      модерации» — фото, просто загруженные в комнату и никогда не
      публиковавшиеся, теперь отдельная очередь, wireRoomUploadQueue выше).
      Одобрить/Отклонить — только для pending. Удалить/забанить — всегда. */
  /** Раздел библиотеки, в который просится заявка (categoryName/
      categoryStatus из /internal/moderation/photos). Категорию выбирает
      автор при отправке, и для модератора это половина решения: «пускать
      ли вообще» и «туда ли» — разные вопросы, а видно раньше было только
      первое.

      status === "pending" значит автор не выбрал из готовых, а предложил
      СВОЮ — она уже заведена и ждёт отдельного одобрения в «Категориях».
      Поэтому бейдж: одобрив такое фото, модератор получает в придачу
      непроверенное название раздела, и знать об этом надо до клика, а не
      после. Пусто — у заявки нет категории вовсе (старые записи). */
  function proposedCategoryHtml(photo) {
    if (!photo.categoryName) return "—";
    const name = escapeHtml(photo.categoryName);
    return photo.categoryStatus === "pending"
      ? `${name} <span class="bh-badge pending">новая</span>`
      : name;
  }

  async function wireModerationQueue(id, baseUrl) {
    const el = document.getElementById("moderationQueue");

    async function load() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/moderation/photos`);
      } catch (e) {
        el.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      const rows = data.photos || [];
      if (!rows.length) { el.innerHTML = `<div class="bh-empty">Пока никто ничего не загружал</div>`; return; }
      el.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th></th><th>Название</th><th>Категория</th><th>Загрузил</th><th>Комната</th><th>Статус</th><th>Загружено</th><th></th></tr></thead>
          <tbody>${rows.map(p => `
            <tr data-id="${escapeHtml(p.id)}" data-owner="${escapeHtml(p.ownerUserId || "")}" data-device="${escapeHtml(p.uploadDevice || "")}">
              <td><img class="bh-modal-thumb" src="${escapeHtml(baseUrl + p.imageUrl)}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:4px;display:block"></td>
              <td>${escapeHtml(p.title)}</td>
              <td>${proposedCategoryHtml(p)}</td>
              <td><code>${escapeHtml(p.ownerUserId || "—")}</code></td>
              <td>${escapeHtml(p.roomTitle || "—")}</td>
              <td>${MODERATION_STATUS_LABEL[p.moderationStatus] || '<span class="bh-badge">—</span>'}${p.moderationReason ? `<div class="bh-empty" style="padding:.2rem 0">${escapeHtml(p.moderationReason)}</div>` : ""}</td>
              <td>${new Date(p.createdAt).toLocaleDateString("ru-RU")}</td>
              <td class="bh-toolbar" style="margin:0">
                ${p.moderationStatus === "pending" ? `
                  <button class="bh-btn" data-action="approve">Одобрить</button>
                  <button class="bh-btn" data-action="reject">Отклонить</button>
                ` : ""}
                <!-- Пометку «не для детей» ставит именно модератор (см. правку
                     «Возрастное подтверждение» в Puzzle): галочка автора при
                     публикации — только заявка, здесь последнее слово. -->
                <button class="bh-btn" data-action="notForKids">${p.notForKids ? "✔ Не для детей" : "Не для детей"}</button>
                <button class="bh-btn danger" data-action="delete">Удалить</button>
                <button class="bh-btn danger" data-action="ban">Забанить</button>
              </td>
            </tr>`).join("")}</tbody>
        </table></div>`;

      el.querySelectorAll("tr[data-id]").forEach(tr => {
        const photoId = tr.dataset.id, ownerUserId = tr.dataset.owner, deviceId = tr.dataset.device;
        const title = tr.children[1].textContent;
        const setBusy = busy => tr.querySelectorAll("button").forEach(b => b.disabled = busy);

        const btn = action => tr.querySelector(`button[data-action="${action}"]`);

        const photo = rows.find(r => String(r.id) === photoId);
        tr.querySelector("img").onclick = async () => {
          const usersMap = await getUsersMap();
          openPhotoModal(photo, baseUrl, tr, [
            ["Загрузил", uploaderFieldHtml(photo.ownerUserId, usersMap)],
            ["Устройство", `<code>${escapeHtml(photo.uploadDevice || "—")}</code>`],
            ["Комната", escapeHtml(photo.roomTitle || "—")],
            ["Просится в категорию", proposedCategoryHtml(photo)],
            ["Согласие при загрузке", photo.consentAt ? escapeHtml(new Date(photo.consentAt).toLocaleString("ru-RU")) : "не получено"],
            ["Статус публикации", MODERATION_STATUS_LABEL[photo.moderationStatus] || '<span class="bh-badge">—</span>'],
            ...(photo.moderationReason ? [["Причина", escapeHtml(photo.moderationReason)]] : []),
            ["Загружено", escapeHtml(new Date(photo.createdAt).toLocaleString("ru-RU"))],
          ]);
        };

        if (btn("approve")) btn("approve").onclick = async () => {
          if (!confirm(`Опубликовать «${title}» в общую библиотеку без входа?`)) return;
          setBusy(true);
          try { await api(`/api/services/${encodeURIComponent(id)}/moderation/photos/${encodeURIComponent(photoId)}/approve`, { method: "POST" }); await load(); refreshModerationBadge(id); }
          catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        if (btn("reject")) btn("reject").onclick = async () => {
          const reason = prompt(`Причина отказа для «${title}» (увидит автор):`);
          if (reason === null) return;
          setBusy(true);
          try {
            await api(`/api/services/${encodeURIComponent(id)}/moderation/photos/${encodeURIComponent(photoId)}/reject`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
            });
            await load();
            refreshModerationBadge(id);
          } catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        // Переключатель, а не одноразовая кнопка: снять пометку нужно так же
        // легко, как поставить (например автор перестраховался галочкой).
        btn("notForKids").onclick = async () => {
          const next = !photo.notForKids;
          setBusy(true);
          try {
            await api(`/api/services/${encodeURIComponent(id)}/puzzles/${encodeURIComponent(photoId)}/not-for-kids`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notForKids: next }),
            });
            await load();
          } catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        btn("delete").onclick = async () => {
          if (!confirm(`Удалить «${title}» безвозвратно? Сработает, даже если пазл уже собирали в комнате.`)) return;
          setBusy(true);
          try { await api(`/api/services/${encodeURIComponent(id)}/moderation/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" }); await load(); refreshModerationBadge(id); }
          catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        // Аккаунт и устройство банятся одной кнопкой: цель у обоих одна — не
        // дать тому же человеку загрузить ещё раз, а не два разных действия.
        // Заодно закрывает дыру, которую оставляло раздельное нажатие: бан
        // только аккаунта не мешает грузить анонимно с того же браузера, бан
        // только устройства не мешает перелогиниться на другом.
        btn("ban").onclick = async () => {
          if (!ownerUserId && !deviceId) {
            alert("У этого фото нет ни владельца-аккаунта, ни device-id (например, загружено анонимно/через Admin) — банить нечего.");
            return;
          }
          const lines = [`Заблокировать того, кто загрузил «${title}»?`];
          if (ownerUserId) lines.push("— аккаунт: блокирует вход во ВСЕХ сервисах BurningHouse, не только в Puzzle");
          if (deviceId) lines.push("— устройство: следующая загрузка с той же cookie отобьётся");
          if (!confirm(lines.join("\n"))) return;
          let reason;
          if (deviceId) {
            reason = prompt("Причина бана устройства (для лога):");
            if (reason === null) return;
          }
          setBusy(true);
          try {
            if (ownerUserId) {
              await api(`/api/users/${encodeURIComponent(ownerUserId)}/disabled`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true }) });
            }
            if (deviceId) {
              await api(`/api/devices/${encodeURIComponent(deviceId)}/banned`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true, reason }),
              });
            }
            alert("Забанено.");
          } catch (e) { alert("Не получилось: " + e.message); }
          setBusy(false);
        };
      });
    }

    await load();
  }

  /** Вкладка «Модерация» — категории, предложенные пользователями при
      публикации (см. Puzzle server.js /internal/moderation/categories,
      план «Категории many-to-many, автор карточки, профиль»). Только
      pending — одобренные/отклонённые дальше не видны тут же, как и у
      фото-очереди список сам сужается по мере разбора. */
  async function wireCategoryModerationQueue(id) {
    const el = document.getElementById("categoryModerationQueue");

    async function load() {
      let data;
      try {
        data = await api(`/api/services/${encodeURIComponent(id)}/moderation/categories`);
      } catch (e) {
        el.innerHTML = `<div class="bh-empty error">${escapeHtml(e.message)}</div>`;
        return;
      }
      const rows = data.categories || [];
      if (!rows.length) { el.innerHTML = `<div class="bh-empty">Нет категорий на модерации</div>`; return; }
      el.innerHTML = `
        <div class="bh-table-wrap"><table class="bh-table">
          <thead><tr><th>Название</th><th>Алиас</th><th>Предложил</th><th>Когда</th><th></th></tr></thead>
          <tbody>${rows.map(c => `
            <tr data-id="${escapeHtml(c.id)}" data-slug="${escapeHtml(c.slug || "")}">
              <td>${escapeHtml(c.name)}</td>
              <td><code>${escapeHtml(c.slug || "—")}</code></td>
              <td><code>${escapeHtml(c.createdBy || "—")}</code></td>
              <td>${new Date(c.createdAt).toLocaleDateString("ru-RU")}</td>
              <td class="bh-toolbar" style="margin:0">
                <button class="bh-btn" data-action="approve">Одобрить</button>
                <button class="bh-btn" data-action="reject">Отклонить</button>
              </td>
            </tr>`).join("")}</tbody>
        </table></div>`;
      el.querySelectorAll("tr[data-id]").forEach(tr => {
        const categoryId = tr.dataset.id;
        const name = tr.children[0].textContent;
        const setBusy = busy => tr.querySelectorAll("button").forEach(b => b.disabled = busy);
        // Алиас уже сгенерирован автоматом из названия (см. Puzzle server.js
        // makeUniqueSlug) — тут можно сразу поправить при одобрении, чтобы
        // не заходить потом отдельно редактировать уже одобренную категорию
        // (см. ✎ на вкладке «Библиотека»). Пустое поле/отмена — оставляем
        // автосгенерированный как есть.
        tr.querySelector("button[data-action='approve']").onclick = async () => {
          const slug = prompt(`Алиас для категории «${name}» (технический, идёт в путь /category/…):`, tr.dataset.slug);
          if (slug === null) return;
          setBusy(true);
          try {
            await api(`/api/services/${encodeURIComponent(id)}/moderation/categories/${encodeURIComponent(categoryId)}/approve`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(slug.trim() ? { slug: slug.trim() } : {}),
            });
            await load();
            refreshModerationBadge(id);
          }
          catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
        tr.querySelector("button[data-action='reject']").onclick = async () => {
          const reason = prompt(`Причина отказа для категории «${name}» (не показывается автору сейчас — своей вкладки заявок у пользователя пока нет):`);
          if (reason === null) return;
          setBusy(true);
          try {
            await api(`/api/services/${encodeURIComponent(id)}/moderation/categories/${encodeURIComponent(categoryId)}/reject`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
            });
            await load();
            refreshModerationBadge(id);
          } catch (e) { alert("Не получилось: " + e.message); setBusy(false); }
        };
      });
    }

    await load();
  }

  function logLineHtml(l) {
    const ts = new Date(l.ts).toLocaleString("ru-RU");
    const meta = l.meta ? " " + JSON.stringify(l.meta) : "";
    return `<div class="bh-logline ${escapeHtml(l.level)}"><span class="ts">${ts}</span><span class="lvl">${escapeHtml(l.level)}</span><span class="msg">${escapeHtml(l.message)}${escapeHtml(meta)}</span></div>`;
  }

  function wireLogs(id) {
    const lvlSel = document.getElementById("logLevel");
    const list = document.getElementById("logList");
    const autoBox = document.getElementById("logAuto");
    const intervalSel = document.getElementById("logAutoInterval");

    async function load() {
      list.innerHTML = `<div class="bh-empty">Загрузка…</div>`;
      try {
        const data = await api(`/api/services/${encodeURIComponent(id)}/logs?limit=200`);
        let logs = data.logs || [];
        if (lvlSel.value) logs = logs.filter(l => LOG_RANK[l.level] >= LOG_RANK[lvlSel.value]);
        list.innerHTML = logs.length ? logs.map(logLineHtml).join("") : `<div class="bh-empty">Пусто</div>`;
      } catch (e) {
        list.innerHTML = `<div class="bh-empty error">Ошибка: ${escapeHtml(e.message)}</div>`;
      }
    }
    // Автообновление — тот же принцип, что и в wireLibraryScan: один общий
    // logTimer, перезапускаем при смене чекбокса/интервала, глушим в render()
    // при уходе со страницы сервиса.
    function restartAuto() {
      if (logTimer) { clearInterval(logTimer); logTimer = null; }
      if (autoBox.checked) logTimer = setInterval(load, parseInt(intervalSel.value, 10));
    }
    lvlSel.onchange = load;
    document.getElementById("logRefresh").onclick = load;
    autoBox.onchange = restartAuto;
    intervalSel.onchange = restartAuto;
    load();
  }

  /* ---------- Пользователи ---------- */

  async function renderUsers(body) {
    const data = await api("/api/users");
    const rows = (data.users || []).map(u => `
      <tr data-id="${escapeHtml(u.id)}" data-username="${escapeHtml(u.username)}">
        <td>${escapeHtml(u.username)}${u.id === user.id ? ' <span class="bh-badge">это вы</span>' : ""}</td>
        <td><code>${escapeHtml(u.id)}</code></td>
        <td>${escapeHtml(u.email || "—")}</td>
        <td>${u.admin ? '<span class="bh-badge admin">админ</span>' : ""}${u.disabled ? ' <span class="bh-badge disabled">заблокирован</span>' : ""}</td>
        <td>${u.createdAt ? new Date(u.createdAt).toLocaleDateString("ru-RU") : "—"}</td>
        <td>${u.lastSeen ? new Date(u.lastSeen).toLocaleString("ru-RU") : "никогда"}</td>
        <td>
          <button class="bh-btn" data-action="admin" data-on="${u.admin ? "0" : "1"}" ${u.id === user.id ? "disabled" : ""}>${u.admin ? "Забрать доступ" : "Сделать админом"}</button>
          <button class="bh-btn" data-action="disabled" data-on="${u.disabled ? "0" : "1"}" ${u.id === user.id ? "disabled" : ""}>${u.disabled ? "Разблокировать" : "Заблокировать"}</button>
          <button class="bh-btn danger" data-action="logout-all">Разлогинить</button>
          <button class="bh-btn danger" data-action="ban-devices" ${u.id === user.id ? "disabled" : ""}>Забанить устройства</button>
          <button class="bh-btn danger" data-action="delete" ${u.id === user.id ? "disabled" : ""}>Удалить</button>
        </td>
      </tr>`).join("");

    body.innerHTML = rows
      ? `<div class="bh-table-wrap"><table class="bh-table"><thead><tr><th>Логин</th><th>ID</th><th>Почта</th><th>Статус</th><th>Регистрация</th><th>Активность</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="bh-empty">Пользователей нет</div>`;

    // Удаление безвозвратно и задевает данные во всех сервисах сразу — обычного
    // confirm() мало. Как и у самих пользователей в кабинете BurningHouse
    // (см. Auth/INTEGRATION.md), подтверждение — набрать логин вручную.
    body.querySelectorAll("button[data-action='delete']").forEach(btn => {
      btn.onclick = async () => {
        const tr = btn.closest("tr");
        const id = tr.dataset.id;
        const username = tr.dataset.username;
        const typed = prompt(`Это удалит аккаунт «${username}» безвозвратно — данные в Auth, привязка к остальным сервисам не восстановить.\nНаберите логин «${username}», чтобы подтвердить:`);
        if (typed === null) return;
        if (typed !== username) { alert("Логин введён неверно — отменено."); return; }

        tr.querySelectorAll("button").forEach(b => b.disabled = true);
        try {
          await api(`/api/users/${encodeURIComponent(id)}`, { method: "DELETE" });
          renderUsers(body);
        } catch (e) {
          alert("Не получилось: " + e.message);
          tr.querySelectorAll("button").forEach(b => b.disabled = false);
        }
      };
    });

    body.querySelectorAll("button[data-action]:not([data-action='delete'])").forEach(btn => {
      btn.onclick = async () => {
        const tr = btn.closest("tr");
        const id = tr.dataset.id;
        const action = btn.dataset.action;
        const on = btn.dataset.on === "1";
        const label = {
          admin: on ? "выдать доступ в Админку" : "забрать доступ в Админку",
          disabled: on ? "заблокировать вход" : "разблокировать вход",
          "logout-all": "разлогинить на всех устройствах",
          "ban-devices": "забанить ВСЕ устройства, с которых этот аккаунт когда-либо логинился (по cookie — очистка cookies это обходит, но поднимает планку для повторной загрузки под новым аккаунтом)",
        }[action];
        if (!confirm(`Точно ${label}?`)) return;

        tr.querySelectorAll("button").forEach(b => b.disabled = true);
        try {
          const init = action === "logout-all" || action === "ban-devices"
            ? { method: "POST" }
            : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) };
          const data = await api(`/api/users/${encodeURIComponent(id)}/${action}`, init);
          if (action === "ban-devices") alert(`Забанено устройств: ${data.count}.`);
          renderUsers(body);
        } catch (e) {
          alert("Не получилось: " + e.message);
          tr.querySelectorAll("button").forEach(b => b.disabled = false);
        }
      };
    });
  }
})();
