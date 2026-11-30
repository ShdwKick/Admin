# Редизайн админки BurningHouse — план работ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Переписать фронт админки на React + Vite + shadcn/ui с навигацией по делам, разобрать `server.js` на модули и добавить сводные экраны, сохранив весь нынешний функционал один в один.

**Architecture:** Фронт — SPA на React с путевым роутингом, собирается Vite в `dist/`, который отдаёт тот же `server.js`. Бэкенд остаётся Node без фреймворка, но раскладывается по модулям: транспорт, поход в `/internal/*` с коротким кэшем, и роуты по разделам. Новые ручки только агрегируют веером то, что сервисы уже отдают, — контракт `/internal/*` не меняется.

**Tech Stack:** React, Vite, TypeScript, Tailwind, shadcn/ui (Radix), TanStack Table, Node 24 (`node:sqlite`, без зависимостей на бэкенде).

**Spec:** `docs/superpowers/specs/2026-11-30-admin-redesign-design.md`

## Как в этом плане устроена проверка

Автотестов в этой работе нет — это решение владельца, записанное в документе
(раздел 5.7): работоспособность он проверяет сам. Поэтому вместо шагов
«написать падающий тест → увидеть падение» каждая задача заканчивается
**проверяемой командой или действием с ожидаемым результатом**: сборка,
`tsc --noEmit`, запрос к поднятому локально сервису, проход по экрану.

Два следствия для исполнителя:

- Шаг проверки обязателен, его нельзя пропустить как «и так понятно». Если
  проверка не проходит — задача не закрыта.
- Логика, которую позже захочется покрыть тестами (агрегация логов, сведение
  очередей, разбор `/internal/stats`), пишется отдельно от компонентов и без
  обращений к DOM, чтобы её можно было вызвать без рендера. Это требование
  документа, а не пожелание.

Везде ниже «поднять локально» означает:

```bash
docker compose up --build
```

и `http://localhost:8793/`. Защищённые ручки (`/api/*`, кроме `/api/health` и
`/api/config`) требуют админского токена — для curl взять его из
`localStorage` вошедшего браузера (ключи с префиксом `admin.`) и слать
заголовком `Authorization: Bearer <токен>`.

## Global Constraints

Эти требования действуют во всех задачах без повторения.

- **`/internal/*` остальных сервисов не меняем.** Доступные ручки:
  `/internal/stats`, `/internal/logs?since&limit`, `/internal/users`,
  `/internal/rooms` и сервис-специфичные, уже используемые нынешним
  `server.js`.
- **Авторизация без изменений:** браузер → Admin по SSO (authorization code +
  PKCE, аудитория `admin`, claim `admin` проверяется на бэкенде); Admin →
  сервисы по общему секрету `ADMIN_INTERNAL_KEY` в заголовке `X-Admin-Key`.
- **`redirectUri` прибит к `location.origin + "/"`**, исходный путь
  сохраняется на время редиректа и восстанавливается после возврата.
- **Только десктоп.** Мобильных раскладок не делаем.
- **Паритет функций обязателен** — перечень в документе, раздел 5.3. Ничего
  не выбрасывается и не откладывается.
- **На диске только `health-state.json` и `metrics.db`** в `DATA_DIR`. Новых
  таблиц и новых файлов не заводим.
- **Кэш ответов `/internal/*` — 10 секунд**, минимальный интервал
  автообновления логов — **10 секунд**.
- **Палитра админки:** `--flame-base #581c87`, `--flame-tip #c77dff`,
  `--night-1 #0d0a16`, `--night-2 #241a3a`, `--dawn-1 #faf5ff`,
  `--dawn-2 #ecd9ff`. Цвета сервисов: `auth #ffa62b`, `finance #ffd447`,
  `movies #ff3d5a`, `trip #4fe3c1`, `puzzle #7ddf3c`.
- **`assets/brand.css` и `assets/brand.js` не редактируются** — это копии из
  `Shared/`, которые раскладывает `node Shared/sync.mjs`, а `pre-commit`
  проверяет `sync.mjs --check`. Подложка с искрами (`bh-sparks--pulse`)
  остаётся статической разметкой в `index.html`.
- **`<meta name="robots" content="noindex, nofollow">`** остаётся в
  `index.html`.
- **Версии зависимостей фиксированные, без диапазонов**,
  `package-lock.json` коммитится, в образе `npm ci`.
- **`db.prepare(...)` готовится заново на каждый вызов**, не кэшируется на
  процесс — причина в `README.md`, раздел «Метрики».
- **Светлая тема обязательна** наравне с тёмной, выбор хранится в
  `localStorage`.

## Review Focus

Пять отказов, которые документ подразумевает, но ни один экран специально не
проверяет. Для каждого в скобках — задача, где он проверяется шагом.

- **Сервис не отвечает или отвечает 403** (ключ не совпал): экран показывает
  дыру на месте этого сервиса и продолжает работать, а не падает целиком.
  (Задачи 5, 6, 7)
- **Вход по глубокой ссылке** (`/people`, `/services/puzzle/library`): уходит
  на SSO с зарегистрированным `redirect_uri` и возвращается на тот же экран.
  (Задача 3)
- **Валидная сессия без claim `admin`**: показывается отказ с работающей
  кнопкой «Выйти», а не пустой экран. (Задача 3)
- **Сервис не поддерживает опциональную ручку** (404 на `/internal/rooms`,
  `/internal/moderation/*`): «у этого сервиса такого нет», а не «ошибка».
  (Задачи 8, 10)
- **Токен истёк посреди работы**: повторный вход без потери текущего экрана,
  фоновые обновления не сыплют тостами об ошибках. (Задача 3)

---

## Структура файлов

**Фронт** (новое):

- `index.html` — корень Vite: `noindex`, подложка `bh-backdrop`, подключение
  `assets/brand.css` и `assets/brand.js`, `<div id="root">`.
- `src/main.tsx`, `src/App.tsx`, `src/router.tsx` — точка входа и маршруты.
- `src/styles/tokens.css` — палитра в CSS-переменных, обе темы.
- `src/lib/auth.ts` — обёртка над существующим `auth-client-browser.js`.
- `src/lib/api.ts` — `fetch` с токеном, `ForbiddenError`, `AuthRequiredError`.
- `src/lib/types.ts` — типы ответов `/api/*`.
- `src/lib/poll.ts` — единое место для поллинга с остановкой при уходе.
- `src/components/ui/*` — компоненты shadcn (копируются в репозиторий).
- `src/components/` — `Shell`, `Sidebar`, `ServiceMark`, `DataTable`,
  `ConfirmDialog`, `StatTile`, `EmptyState`, `CommandPalette`.
- `src/screens/<раздел>/` — по экрану на раздел и на инструмент сервиса.

**Бэкенд** (разбор существующего):

- `server.js` — точка входа, остаётся по этому имени: `CMD ["node",
  "server.js"]` в Dockerfile и `node --check` в CI на него ссылаются.
- `server/http.js` — `json`, чтение тела, статика, MIME.
- `server/auth.js` — JWKS, проверка токена, гейт по claim `admin`.
- `server/services.js` — `SERVICES_JSON`, `callService`, кэш на 10 секунд.
- `server/self-log.js` — собственный лог админки.
- `server/health-check.js`, `server/metrics-db.js`, `mailer.js` (как есть).
- `server/routes/{overview,health,metrics,logs,users,moderation,movies,puzzle,pexels}.js`.

---

### Task 1: Каркас сборки и деплой

**Files:**
- Create: `package.json`, `package-lock.json`, `vite.config.ts`,
  `tsconfig.json`, `tailwind.config.ts`, `postcss.config.js`,
  `src/main.tsx`, `src/App.tsx`, `src/styles/tokens.css`
- Modify: `index.html`, `Dockerfile`, `server.js` (пути статики),
  `.gitignore`, `.github/workflows/*`, `.dockerignore`

**Interfaces:**
- Produces: собранный фронт в `dist/`, отдаваемый тем же сервером;
  CSS-переменные палитры, на которые опираются все следующие задачи.

- [ ] **Шаг 1: Завести проект Vite + React + TypeScript + Tailwind**

Зависимости с точными версиями, без диапазонов. `tokens.css` задаёт
переменные палитры из Global Constraints для обеих тем: тёмная по умолчанию,
светлая под `:root[data-theme="light"]`, плюс та же привязка к
`prefers-color-scheme`, что в нынешнем `assets/styles.css`. Tailwind читает
эти переменные, а не хранит цвета у себя.

- [ ] **Шаг 2: Переписать `index.html` как корень Vite**

Сохранить дословно: `<meta name="robots" content="noindex, nofollow">`,
блок `.bh-backdrop.bh-backdrop--page.bh-backdrop--quiet` с
`bh-sparks--pulse` и `data-bh-sparks="5"`, подключение `assets/brand.css` и
`assets/brand.js`. `App.tsx` пока рендерит заглушку с названием раздела.

- [ ] **Шаг 3: Научить `server.js` отдавать `dist/`**

`APP_HTML` → `dist/index.html`, статика → `dist/`. Файлам с хешем в имени
(`dist/assets/*`) отдавать `Cache-Control: public, max-age=31536000,
immutable`, `index.html` оставить `no-cache`. Каталог `assets/` продолжает
отдаваться как есть — там лежат `brand.css` и `brand.js`.

- [ ] **Шаг 4: Сделать Dockerfile multi-stage**

Слой сборки: `npm ci && npm run build`. Рантайм-слой: только `dist/`,
серверные `*.js`, `assets/`, те же `USER node`, `DATA_DIR`, `VOLUME`,
`EXPOSE 8793`, `CMD ["node", "server.js"]` и существующая проверка
`node --check`.

- [ ] **Шаг 5: Добавить блокирующие шаги в CI**

`npx tsc --noEmit`, `npm run build`, `npm audit --audit-level=high` — до
сборки образа. Существующий `node --check` сохранить.

- [ ] **Шаг 6: Проверка**

Run: `npm run build && npx tsc --noEmit`
Expected: обе команды завершаются без ошибок, появляется `dist/index.html`.

Run: `docker compose up --build`, открыть `http://localhost:8793/`
Expected: видна заглушка на фоне с сиреневым свечением и искрами; в
devtools нет ошибок загрузки `brand.css` / `brand.js`.

- [ ] **Шаг 7: Коммит**

```bash
git add package.json package-lock.json vite.config.ts tsconfig.json tailwind.config.ts postcss.config.js src index.html Dockerfile server.js .gitignore .dockerignore .github
git commit -m "build: каркас Vite + React + TS, сборка в образе"
```

---

### Task 2: Разбор `server.js` на модули

Поведение не меняется — только раскладка. Старый фронт на этой задаче уже не
отдаётся, проверка идёт запросами к ручкам.

**Files:**
- Create: `server/http.js`, `server/auth.js`, `server/services.js`,
  `server/self-log.js`, `server/health-check.js`, `server/metrics-db.js`,
  `server/routes/{overview,health,metrics,logs,users,moderation,movies,puzzle,pexels}.js`
- Modify: `server.js`, `Dockerfile` (копировать `server/`)

**Interfaces:**
- Produces:
  - `services.js`: `getServices(): Service[]`,
    `callService(service, path, init?): Promise<unknown>` — с кэшем на 10
    секунд для GET, инвалидируемым по ключу `service.id + path`.
  - `self-log.js`: `logSelf(level, message, meta?)`, `recent(limit)`.
  - каждый `routes/*.js`: `handle(req, res, ctx): Promise<boolean>` — `true`,
    если маршрут обработан.

- [ ] **Шаг 1: Вынести транспорт, авторизацию и реестр сервисов**

`http.js`, `auth.js`, `services.js`, `self-log.js` — переносом существующего
кода без изменения логики. В `services.js` добавить кэш GET-ответов на 10
секунд (общий на процесс), мутирующие вызовы кэш по этому сервису сбрасывают.

- [ ] **Шаг 2: Разложить 47 маршрутов по `server/routes/`**

Границы: `overview` (`/api/overview`), `health` (`/api/health-check*`),
`metrics` (`/api/metrics`), `logs` (`/api/services/:id/logs`), `users`
(`/api/users*`, `/api/devices/:id/banned`), `moderation`
(`/api/services/:id/moderation/*`), `movies` (scan, `movies/*`,
`detail-queue`, `poiskkino/keys`, `collections*`, `import-by-filter`),
`puzzle` (`puzzles*`, `categories*`, `feedback`, `rooms*`), `pexels`
(`/api/pexels/search`, `/api/services/:id/pexels/import`).

`server.js` остаётся точкой входа: поднимает сервер, собирает `ctx`
(сервисы, лог, БД метрик, health-состояние) и по очереди спрашивает роуты.

- [ ] **Шаг 3: Сохранить нюанс SQLite**

В `metrics-db.js` `db.prepare(...)` вызывается заново на каждый запрос.
Перенести туда же комментарий с причиной из `README.md`.

- [ ] **Шаг 4: Проверка**

Run: `node --check server.js && for f in server/*.js server/routes/*.js; do node --check "$f" || exit 1; done`
Expected: без ошибок.

Run: `docker compose up --build`, затем
`curl -s localhost:8793/api/health` и `curl -s localhost:8793/api/config`
Expected: `{"ok":true}` и JSON с `authBase` / `clientId`.

Войти в браузере, затем пройтись токеном по `/api/overview`,
`/api/metrics?days=7`, `/api/users`, `/api/services/puzzle/logs`.
Expected: ответы те же по форме, что до разбора; в логах контейнера нет
необработанных исключений.

Run: повторить `curl` на `/api/overview` дважды подряд за 10 секунд
Expected: второй ответ приходит заметно быстрее — кэш работает.

- [ ] **Шаг 5: Коммит**

```bash
git add server.js server Dockerfile
git commit -m "refactor: разбор server.js на модули, кэш походов в /internal"
```

---

### Task 3: Вход, роутер и оболочка

**Files:**
- Create: `src/lib/auth.ts`, `src/lib/api.ts`, `src/lib/types.ts`,
  `src/router.tsx`, `src/components/Shell.tsx`,
  `src/components/Sidebar.tsx`, `src/components/ServiceMark.tsx`,
  `src/screens/Gate.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `/api/config`, `/api/overview` (как гейт на claim `admin`).
- Produces:
  - `api<T>(path: string, init?: RequestInit): Promise<T>` — кидает
    `ForbiddenError` на 403 и `AuthRequiredError` на 401.
  - `<ServiceMark id={ServiceId} />` — знак сервиса в его цвете.
  - маршруты: `/`, `/pulse`, `/moderation`, `/logs`, `/metrics`, `/people`,
    `/services/:id`, `/services/:id/:tool`.

- [ ] **Шаг 1: Обернуть существующий SSO-клиент**

`auth.ts` использует `assets/auth-client-browser.js` как есть.
`redirectUri` — ровно `location.origin + "/"`. Перед уходом на SSO текущий
`location.pathname + search` кладётся в `sessionStorage`; после возврата
маршрутизатор восстанавливает его и ключ удаляется.

- [ ] **Шаг 2: Собрать оболочку**

Боковое меню: локап сверху (знак + «BurningHouse» ссылкой на
`https://burninghouse.ru` + разделитель цветом `--flame-tip` + «Админка»
ссылкой на `/pulse` — два независимых `<a>`, как в нынешнем `index.html`);
дела — Пульс, Модерация, Логи, Метрики, Люди; под разделителем и на более
тёмной подложке группа «Сервисы» из `SERVICES_JSON`, каждый со своим знаком;
внизу тема, аккаунт, выход.

- [ ] **Шаг 3: Сделать два гейта**

`Gate.tsx`: «нужен вход» (кнопка входа) и «нет доступа» (объяснение про
claim `admin` и работающая кнопка «Выйти»). Второй показывается по
`ForbiddenError`. На `AuthRequiredError` из фоновых обновлений тост не
показывается — молча уходим на повторный вход.

- [ ] **Шаг 4: Проверка**

Открыть `http://localhost:8793/people` в чистом профиле.
Expected: уход на SSO, после входа — снова `/people`, а не корень.

Войти аккаунтом без `admin` (`docker compose exec auth node server.js
revoke-admin <логин>` на тестовом аккаунте).
Expected: экран отказа с работающей кнопкой «Выйти».

Переключить тему, перезагрузить страницу.
Expected: тема сохранилась; в светлой теме фон — рассвет, а не осветлённая
ночь.

Удалить из `localStorage` ключи с префиксом `admin.` при открытом экране и
дождаться ближайшего фонового обновления.
Expected: уход на повторный вход с возвратом на тот же экран; тоста об
ошибке не появляется.

- [ ] **Шаг 5: Коммит**

```bash
git add src
git commit -m "feat: вход, маршрутизация и оболочка с боковым меню"
```

---

### Task 4: «Люди» и базовые компоненты

Первый потребитель таблицы, диалога и тостов — поэтому они здесь.

**Files:**
- Create: `src/components/DataTable.tsx`, `src/components/ConfirmDialog.tsx`,
  `src/components/EmptyState.tsx`, `src/components/ui/*` (shadcn: table,
  dialog, dropdown-menu, toast, input, button, badge),
  `src/screens/people/PeopleScreen.tsx`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `GET /api/users`, `POST /api/users/:id/{admin,disabled,logout-all,ban-devices}`, `DELETE /api/users/:id`.
- Produces: `<DataTable columns rows />` на TanStack Table с сортировкой и
  внешним полем поиска; `confirm({title, body, danger, confirmWord?})`
  — промис, `confirmWord` требует ввести слово точно; `toast(kind, text)`.
  `<EmptyState kind="empty" | "loading" | "error" | "unsupported" />` —
  четыре визуально различимых состояния.

- [ ] **Шаг 1: Собрать таблицу, диалог, тосты и состояния списка**

`alert` / `confirm` / `prompt` в новом коде не используются нигде.

- [ ] **Шаг 2: Собрать экран «Люди» по принятому макету**

Шапка со сводкой (всего аккаунтов, админов, заблокированных), поиск по
логину, почте и ID, фильтры «Все / Админы / Заблокированные / Неактивные
30+ дней». Колонки: Аккаунт (логин и почта в одной ячейке), Статус,
Регистрация, Последний вход. Действия в меню «⋯»: сделать админом,
разлогинить везде, заблокировать вход — затем черта — забанить устройства,
удалить аккаунт. Опасные красным. Кнопка «Выдать доступ» в шапке открывает
выбор существующего человека и переключает флаг админа через
`POST /api/users/:id/admin`; создания аккаунтов нет. Кнопки «Экспорт» нет.

- [ ] **Шаг 3: Удаление — диалог с вводом логина**

Подтверждение сохраняется, форма меняется: `confirmWord` равен логину,
кнопка активна только при точном совпадении. Над собой действия запрещены
так же, как сейчас.

- [ ] **Шаг 4: Проверка**

Открыть `/people` с настоящими данными.
Expected: видны все аккаунты; поиск и каждый фильтр меняют выдачу; у себя
опасные действия недоступны.

Выдать и забрать админа на тестовом аккаунте.
Expected: тост об успехе, строка обновилась без перезагрузки.

Нажать «Удалить», ввести неверный логин.
Expected: кнопка подтверждения неактивна, ничего не удаляется.

- [ ] **Шаг 5: Коммит**

```bash
git add src
git commit -m "feat: экран «Люди», таблица, диалоги и тосты"
```

---

### Task 5: Агрегирующие ручки

**Files:**
- Create: `server/aggregate.js`
- Modify: `server/routes/{logs,moderation,overview}.js`, `server.js`

**Interfaces:**
- Produces:
  - `GET /api/logs?since&limit&level&services` → `{ entries: Array<{ ts, level, message, meta, serviceId }>, failed: Array<{ serviceId, error }> }` — веером по сервисам плюс собственный лог админки под `serviceId: "admin"`, слито и отсортировано по `ts` по убыванию.
  - `GET /api/moderation` → `{ queues: Array<{ type: "room-uploads" | "photos" | "categories", serviceId, items }>, failed }`.
  - `GET /api/pulse` → `{ services: Array<{ id, name, ok, error? }>, totals: { servicesOk, servicesTotal, pendingModeration, errorsLast24h, users }, feed: Array<{ ts, serviceId, kind, text }>, health }`.
  - `server/aggregate.js`: чистые функции слияния (`mergeLogs`,
    `countErrorsSince`, `buildFeed`) — без `fetch` и без DOM, чтобы их
    позже можно было покрыть тестами.

- [ ] **Шаг 1: Написать слияние отдельно от походов в сеть**

`aggregate.js` принимает уже полученные ответы сервисов и возвращает
слитый результат. Веер и обработка отказов — в роутах.

- [ ] **Шаг 2: Отказ одного сервиса не роняет ответ**

Упавший сервис попадает в `failed` с текстом ошибки, остальные приходят
нормально — тот же приём, что в существующем `/api/overview`.

- [ ] **Шаг 3: Учесть предел лога**

`/internal/logs` хранит последние 1000 записей на сервис и не фильтрует по
уровню — `errorsLast24h` считается среди того, что пришло. Записать это
комментарием в `aggregate.js`, чтобы цифру потом не приняли за точную.

- [ ] **Шаг 4: Проверка**

Run: `curl` на `/api/pulse`, `/api/logs?level=error`, `/api/moderation`
Expected: валидный JSON ожидаемой формы; в `entries` встречаются разные
`serviceId`, включая `admin`.

Остановить один сервис (`docker compose stop movies`) и повторить.
Expected: ответ приходит, упавший сервис — в `failed`, остальные данные на
месте.

- [ ] **Шаг 5: Коммит**

```bash
git add server
git commit -m "feat: сводные ручки логов, модерации и пульса"
```

---

### Task 6: Экран «Пульс»

**Files:**
- Create: `src/screens/pulse/PulseScreen.tsx`,
  `src/components/StatTile.tsx`, `src/lib/poll.ts`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `GET /api/pulse`, `GET /api/health-check`,
  `POST /api/health-check/run`, `POST /api/health-check/acknowledge`.
- Produces: `usePoll(fn, intervalMs)` — останавливается при уходе с экрана и
  при скрытой вкладке; единственное место поллинга во всём фронте.

- [ ] **Шаг 1: Баннер health-check**

Поведение переносится без изменений, включая то, что отметка «известная
проблема» **не снимается сама** при восстановлении сервиса (см. `README.md`).
Кнопки «Проверить сейчас» и снятие отметки сохраняются.

- [ ] **Шаг 2: Плитки и лента**

Плитки: сколько сервисов отвечает, сколько на модерации, сколько ошибок за
сутки, сколько аккаунтов. Лента последних событий — строки со знаком своего
сервиса, `warn` и `error` из логов плюс поступления в модерацию.
Горизонтальных баров статистики нет.

- [ ] **Шаг 3: Проверка**

Открыть `/pulse` при поднятых сервисах.
Expected: плитки заполнены, лента не пуста, баннера проблемы нет.

`docker compose stop movies`, нажать «Проверить сейчас».
Expected: баннер показывает недоступный сервис; «Отметить как известную
проблему» переключает состояние; плитка «отвечают» показывает 4/5; экран
не падает.

- [ ] **Шаг 4: Коммит**

```bash
git add src
git commit -m "feat: экран «Пульс»"
```

---

### Task 7: Экран «Логи»

**Files:**
- Create: `src/screens/logs/LogsScreen.tsx`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `GET /api/logs`.

- [ ] **Шаг 1: Собрать экран**

Фильтры: уровень (все / предупреждения и ошибки / только ошибки), сервис
(мультивыбор, включая `admin`), период. Автообновление с выбором интервала —
**минимум 10 секунд**, пяти больше нет. Строка показывает время, уровень,
знак сервиса и сообщение; упавшие сервисы перечислены отдельной плашкой над
списком.

- [ ] **Шаг 2: Проверка**

Открыть `/logs`, включить автообновление.
Expected: записи разных сервисов в одном списке по убыванию времени;
минимальный интервал в выпадающем списке — 10 секунд.

Уйти на другой экран с включённым автообновлением, вернуться.
Expected: в devtools → Network запросы прекращаются при уходе и
возобновляются при возврате.

`docker compose stop movies` при открытом экране.
Expected: над списком появляется плашка с недоступным сервисом, записи
остальных продолжают идти.

- [ ] **Шаг 3: Коммит**

```bash
git add src
git commit -m "feat: сводный экран «Логи»"
```

---

### Task 8: Экран «Модерация»

**Files:**
- Create: `src/screens/moderation/ModerationScreen.tsx`,
  `src/screens/moderation/PhotoDialog.tsx`
- Modify: `src/router.tsx`, `src/components/Sidebar.tsx` (счётчик)

**Interfaces:**
- Consumes: `GET /api/moderation` и действия по каждой очереди:
  `POST .../moderation/photos/:id/{approve,reject}`,
  `DELETE .../moderation/photos/:id`,
  `POST .../moderation/room-uploads/:id/{approve,reject}`,
  `POST .../moderation/categories/:id/{approve,reject}`.

- [ ] **Шаг 1: Разделы по типу очереди**

Три раздела с собственными таблицами и наборами действий: фото в комнатах,
заявки на публикацию, категории. Фильтр по сервису общий для экрана.
Сервис без соответствующих ручек в фильтре не появляется.

- [ ] **Шаг 2: Модалка фото**

Крупная картинка, загрузивший (логин из `/api/users`, не голый ID),
пометка «не для детей», предложенная категория — весь нынешний состав полей.

- [ ] **Шаг 3: Счётчик в меню**

Сумма по всем разделам, обновляется из той же сводной ручки — отдельного
поллинга у счётчика нет. После approve / reject / delete число
пересчитывается сразу, не дожидаясь тика.

- [ ] **Шаг 4: Проверка**

Открыть `/moderation` с непустой очередью Puzzle.
Expected: три раздела, счётчик в меню совпадает с суммой строк.

Одобрить одну заявку.
Expected: строка исчезла, счётчик уменьшился сразу, тост показан.

Выбрать в фильтре сервис без модерации.
Expected: «у этого сервиса такого нет», а не ошибка.

- [ ] **Шаг 5: Коммит**

```bash
git add src
git commit -m "feat: сводный экран «Модерация»"
```

---

### Task 9: Экран «Метрики»

**Files:**
- Create: `src/screens/metrics/MetricsScreen.tsx`,
  `src/components/Sparkline.tsx`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `GET /api/metrics?days=7|30|90`.

- [ ] **Шаг 1: Перенести спарклайны**

SVG-отрисовка переносится из `sparklineSvg` нынешнего `app.js` — Recharts не
вводим. Карточка на каждое числовое поле последнего снимка, секция на сервис,
переключатель 7 / 30 / 90 дней. Тренд — число со стрелкой без окраски в
зелёное и красное: у счётчиков нет «плохого» направления.

- [ ] **Шаг 2: Проверка**

Открыть `/metrics` и переключить диапазоны.
Expected: графики перерисовываются; сервис без снимков показывает
объяснение про ближайший health-check, а не пустоту и не ошибку.

- [ ] **Шаг 3: Коммит**

```bash
git add src
git commit -m "feat: экран «Метрики»"
```

---

### Task 10: Страница сервиса и «Комнаты»

**Files:**
- Create: `src/screens/service/ServiceScreen.tsx`,
  `src/screens/service/RoomsTool.tsx`,
  `src/screens/service/RoomDialog.tsx`,
  `src/screens/service/ServiceLogsTool.tsx`
- Modify: `src/router.tsx`

**Interfaces:**
- Consumes: `GET /api/services/:id/stats`, `/rooms`, `/rooms/:roomId`,
  `/logs`.
- Produces: набор инструментов сервиса задаётся одной таблицей
  `TOOLS: Record<ServiceId, ToolId[]>` — туда же дописываются инструменты из
  задач 11–14.

- [ ] **Шаг 1: Каркас страницы сервиса**

Статистика сервиса значениями с подписями (баров нет), ниже — его
инструменты. Набор opt-in по id, как сейчас: комнаты и логи у всех,
остальное по таблице `TOOLS`.

- [ ] **Шаг 2: Комнаты и логи сервиса**

Таблица комнат с поиском и фильтром по статусу — как сейчас. Подробности
комнаты в модалке там, где сервис их отдаёт (Puzzle). Логи сервиса — тот же
компонент, что на сводном экране, с предустановленным фильтром.

- [ ] **Шаг 3: Проверка**

Открыть `/services/puzzle` и `/services/auth`.
Expected: у Puzzle есть подробности комнаты по клику, у Auth комнат нет и
показано «у этого сервиса такого нет», а не ошибка.

- [ ] **Шаг 4: Коммит**

```bash
git add src
git commit -m "feat: страница сервиса, комнаты и логи сервиса"
```

---

### Task 11: Библиотека Movies

Шесть инструментов, паритет обязателен.

**Files:**
- Create: `src/screens/service/movies/{LibraryScan,DetailQueue,PoiskkinoKeys,CollectionImport,ImportByFilter,MovieDelete}.tsx`
- Modify: `src/screens/service/ServiceScreen.tsx` (таблица `TOOLS`)

**Interfaces:**
- Consumes: `/api/services/movies/library/scan` (GET и POST),
  `/library/scan/stop`, `/movies/detail-queue`, `/poiskkino/keys`,
  `/collections` (GET), `/collections/import`, `/collections/:id` (DELETE),
  `/movies/import-by-filter`, `/movies/:id` (GET и DELETE).

- [ ] **Шаг 1: Перенести все шесть инструментов**

Скан по `kinopoisk_id` с опросом прогресса (поллинг — через `usePoll`, не
своим таймером), очередь докачки деталей, ключи `poiskkino.dev`, импорт
подборки Кинопоиска, импорт по параметрам, удаление фильма. Вместо шести
секций стопкой — переключаемые инструменты внутри раздела «Библиотека».

- [ ] **Шаг 2: Проверка**

Открыть `/services/movies/library` и пройти по каждому инструменту.
Expected: запуск и остановка скана работают, прогресс обновляется и
прекращает обновляться при уходе с экрана; очередь и ключи показывают
данные; импорт подборки и по параметрам отправляют запрос и показывают
результат; удаление фильма требует подтверждения.

- [ ] **Шаг 3: Коммит**

```bash
git add src
git commit -m "feat: инструменты библиотеки Movies"
```

---

### Task 12: Библиотека Puzzle

Самый большой инструмент нынешней админки (~740 строк), паритет обязателен.

**Files:**
- Create: `src/screens/service/puzzle/{PuzzleLibrary,PuzzleEditDialog,CategoryManager,BulkBar,GigaReview}.tsx`
- Modify: `src/screens/service/ServiceScreen.tsx`

**Interfaces:**
- Consumes: `/api/services/puzzle/puzzles` (GET, POST), `/puzzles/:id`
  (DELETE), `/puzzles/:id/category`, `/puzzles/:id/not-for-kids`,
  `/puzzles/:id/title`, `/puzzles/:id/title/suggest`, `/categories`
  (GET, POST), `/categories/:id` (DELETE, PATCH).

- [ ] **Шаг 1: Список и построчное редактирование**

Таблица пазлов с поиском и фильтром, редактирование названия и категории в
строке, отметка «не для детей», модалка подробностей. Несохранённые строки
видны как несохранённые, кнопка сохранения показывает их число.

- [ ] **Шаг 2: Категории**

Создание, переименование (PATCH), удаление с подтверждением.

- [ ] **Шаг 3: Массовые действия**

Выделение строк, «Применить категорию», массовое удаление, панель действий
скрывается при пустом выделении.

- [ ] **Шаг 4: Подсказки GigaChat**

По тексту и по фото — оба режима. Предложение показывается строкой-превью
под исходной строкой и применяется только по явному подтверждению.
Массовый запрос подсказок с обзором результатов перед применением.

- [ ] **Шаг 5: Загрузка изображения**

Та же форма, что сейчас, с ограничением размера тела запроса из nginx.

- [ ] **Шаг 6: Проверка**

Открыть `/services/puzzle/library`.
Expected: по списку из документа (раздел 5.3, пункт про Puzzle) каждая из
семи возможностей воспроизводится вручную и работает.

- [ ] **Шаг 7: Коммит**

```bash
git add src
git commit -m "feat: библиотека Puzzle с массовыми действиями и GigaChat"
```

---

### Task 13: Импорт с Pexels

**Files:**
- Create: `src/screens/service/puzzle/PexelsImport.tsx`
- Modify: `src/screens/service/ServiceScreen.tsx`

**Interfaces:**
- Consumes: `GET /api/pexels/search`, `POST /api/services/puzzle/pexels/import`.

- [ ] **Шаг 1: Перенести поиск и отбор**

Сетка с выбором по клику по карточке, выбор категории, показ остатка лимита
Pexels, постраничная выдача. Без `PEXELS_API_KEY` ручка отвечает 503 — на
экране это объяснение, а не «ошибка».

- [ ] **Шаг 2: Проверка**

Открыть `/services/puzzle/import`, найти и импортировать одно фото.
Expected: фото появляется в библиотеке; остаток лимита показан; при
отсутствующем ключе видно понятное объяснение.

- [ ] **Шаг 3: Коммит**

```bash
git add src
git commit -m "feat: импорт фото с Pexels"
```

---

### Task 14: Отзывы и командная палитра

**Files:**
- Create: `src/screens/service/puzzle/FeedbackTool.tsx`,
  `src/components/CommandPalette.tsx`
- Modify: `src/components/Shell.tsx`, `src/screens/service/ServiceScreen.tsx`

**Interfaces:**
- Consumes: `GET /api/services/puzzle/feedback`, `GET /api/users`.

- [ ] **Шаг 1: Отзывы**

Таблица с сводкой настроения над ней — та же, что сейчас.

- [ ] **Шаг 2: Командная палитра**

⌘K / Ctrl+K: переход к разделу, к сервису, к человеку по логину. Это
ускоритель — всё то же доступно мышью, ничего не существует только в
палитре.

- [ ] **Шаг 3: Проверка**

Открыть `/services/puzzle/feedback`.
Expected: сводка и таблица на месте.

Нажать ⌘K, набрать логин существующего человека.
Expected: переход на «Люди» с этим человеком; Esc закрывает палитру.

- [ ] **Шаг 4: Коммит**

```bash
git add src
git commit -m "feat: отзывы и командная палитра"
```

---

### Task 15: Зачистка и документация

**Files:**
- Delete: `assets/app.js`, `assets/styles.css`
- Modify: `README.md`, `../Design/palette.md`

**Interfaces:**
- Consumes: ничего; `assets/brand.css`, `assets/brand.js`,
  `assets/auth-client-browser.js`, `assets/favicon.svg` остаются.

- [ ] **Шаг 1: Удалить старый фронт**

Убедиться, что `auth-client-browser.js` остаётся — на него опирается
`src/lib/auth.ts`.

- [ ] **Шаг 2: Обновить `README.md`**

Описать сборку (`npm ci && npm run build`), новую раскладку `server/`,
новые сводные ручки и то, что интерфейс построен по делам, а не по
сервисам. Нюанс с `db.prepare` сохранить.

- [ ] **Шаг 3: Внести отмену правила в `Design/palette.md`**

Раздел «Интерфейс» сейчас требует одного яркого пятна и запрещает пламя в
компонентах. Дописать: правило действует для публичных сервисов;
внутренние инструменты могут использовать цвет сервиса как средство
различения — и сослаться на эту работу как на первый случай.

Это отдельный репозиторий (`BurningHouse/Design`) — коммит там свой.

- [ ] **Шаг 4: Проверка**

Run: `grep -rn "app.js\|styles.css" --include="*.html" --include="*.js" --include="*.md" . | grep -v node_modules | grep -v dist`
Expected: ни одной живой ссылки на удалённые файлы.

Run: `docker compose up --build` и проход по всем экранам
Expected: всё работает; в консоли браузера чисто.

- [ ] **Шаг 5: Коммит**

```bash
git add -A
git commit -m "chore: удалить старый фронт, обновить README и палитру"
```

---

## Что проверить владельцу перед мержем

Документ требует, чтобы приёмку делал владелец руками. Короткий маршрут:

1. `docker compose up --build`, вход под своим аккаунтом.
2. Пульс: цифры сходятся, лента не пуста. Остановить один сервис — баннер и
   письмо ведут себя как раньше.
3. Пройти по перечню функций из документа (раздел 5.3) — все инструменты
   Movies и Puzzle на месте.
4. Люди: поиск, фильтры, выдача админа, удаление с вводом логина.
5. Светлая тема на всех экранах.
