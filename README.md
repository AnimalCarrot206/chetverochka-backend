# Четверочка — backend

Серверная и инфраструктурная часть локального учебного веб-приложения «Четверочка»: согласование закупок для мероприятий от заявки до оплаты, раздельной доставки и архивирования. Стек: NestJS 12 (ESM), Prisma 7, PostgreSQL 17, Mailpit, Nginx, Docker Compose.

Проект состоит из двух независимых Git-репозиториев, лежащих рядом:

- `chetverochka-backend/` (этот репозиторий) — API, PostgreSQL, миграции, seed, тесты, `docker-compose.yml` и Nginx-конфиг для всего стенда;
- `chetverochka-frontend/` — React SPA, который собирается и раздаётся через Nginx из этого репозитория.

Корневая папка `Chetverochka/` не является Git-репозиторием. Контракт API экспортируется в `docs/openapi.json`; клиент копирует его в свой `contracts/openapi.json` и генерирует типы.

## Версии среды и Docker-образов

| Компонент               | Версия                                |
| ----------------------- | ------------------------------------- |
| Node.js (Docker)        | `node:24-bookworm-slim`               |
| Node.js (нативно)       | ≥ 24                                  |
| pnpm                    | 12.30.1                               |
| TypeScript              | 5.9.3                                 |
| NestJS                  | 12.7.5                                |
| Prisma / @prisma/client | 7.10.1                                |
| PostgreSQL              | `postgres:17-alpine`                  |
| Mailpit                 | `axllent/mailpit:v1.35.1`             |
| Nginx                   | `nginx:1.29-alpine` (образ фронтенда) |

## Требования

- Git;
- Docker Engine с Docker Compose и работающим Linux container runtime (Windows, Linux или macOS);
- рядом с этим репозиторием должна лежать папка `../chetverochka-frontend`;
- нативный Node.js 24 и pnpm нужны только для запуска тестов и разработки вне контейнеров.

## Запуск из чистого клона

1. Клонируйте оба репозитория в одну папку:

   ```sh
   git clone <url-бэкенда> chetverochka-backend
   git clone <url-фронтенда> chetverochka-frontend
   ```

2. Перейдите в backend и создайте локальный `.env`:

   ```sh
   cd chetverochka-backend
   cp .env.example .env
   ```

3. Заполните в `.env` обязательные переменные:

   - `POSTGRES_PASSWORD` — пароль PostgreSQL (без символов, требующих URL-кодирования, либо закодируйте его при ручном `DATABASE_URL`);
   - `JWT_ACCESS_SECRET` — минимум 32 случайных байта;
   - `DEMO_PASSWORD` — пароль демо-пользователей, от 12 до 128 символов;
   - `DATABASE_URL` — можно оставить пустым для Compose: он собирается из `POSTGRES_*`. Для запуска Prisma вне Compose укажите строку вида `postgresql://chetverochka:<пароль>@127.0.0.1:5432/chetverochka?schema=public`.

   Генерация случайного секрета:

   Windows PowerShell:

   ```powershell
   [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
   ```

   Unix / Bash:

   ```sh
   openssl rand -base64 48
   ```

   Для `POSTGRES_PASSWORD` и `DEMO_PASSWORD` можно сгенерировать отдельные значения тем же способом (или использовать `openssl rand -hex 24` / `[guid]::NewGuid()` в PowerShell для `DEMO_PASSWORD`).

4. Запустите стенд:

   ```sh
   docker compose up --build
   ```

   Порядок запуска: `postgres` healthy → `migrate` (`prisma migrate deploy`) → `seed` (`pnpm db:seed` при `DEMO_SEED=true`) → `backend` healthy → `frontend`.

5. Откройте адреса:

   - приложение: http://localhost:8080
   - Swagger UI: http://localhost:8080/api/docs
   - OpenAPI JSON: http://localhost:8080/api/openapi.json
   - локальная почта Mailpit: http://localhost:8025
   - готовность: http://localhost:8080/api/health/ready
   - liveness: http://localhost:8080/api/health/live

Остановка: `docker compose down` (данные в volumes `pgdata` и `uploads` сохраняются). Удаление volumes (`docker compose down -v`) уничтожает данные и в обычный запуск не входит. Рабочий адрес в браузере — только `http://localhost:8080`, не смешивайте `localhost` и `127.0.0.1` при входе.

Файл `.env` не коммитится; `.env.example` содержит только пустые/безопасные шаблоны. Пустые обязательные переменные останавливают запуск с указанием имени переменной.

## Состав репозитория

```text
src/
  common/          guards, decorators, фильтр ошибок, ValidationPipe, ApiError,
                   транзакции с retry, access/pagination/uuid-помощники
  config/          строгая проверка env (loadEnv, APP_ENV)
  infrastructure/  PrismaService (адаптер pg), StorageService, почта, логгер pino
  modules/         health, auth, users, admin, notifications, dashboard, events,
                   catalog, suppliers, requests, offers, approvals, orders,
                   payments, deliveries, documents, reports, schedule
  generated/prisma сгенерированный Prisma Client (не коммитится)
  app.module.ts, app.setup.ts, main.ts
prisma/            schema.prisma, migrations/20261222133041_init, seed.ts
prisma.config.ts   конфигурация Prisma 7
scripts/           экспорт OpenAPI
docs/openapi.json  экспортированный контракт OpenAPI
infrastructure/nginx/nginx.conf
test/integration/  интеграционные тесты Jest + Supertest
Dockerfile         стадии base/build/tools/runtime
docker-compose.yml postgres, mailpit, migrate, seed, backend, frontend
```

Архитектура: HTTP-контроллеры и DTO → `CommandBus` для изменений / `QueryBus` для чтения → сервисы повторяемых правил → `PrismaService` и PostgreSQL. Без Repository поверх Prisma. Все ошибки — `ApiError` в формате `{"error":{"code","message","details"?,"traceId"}}`. API — с префиксом `/api`, без версии в URL. Backend — ESM (`"type": "module"`), относительные импорты в TS указывают `.js`.

## Демонстрационные данные

Seed `prisma/seed.ts` создаёт цельный набор `SEED_V1` (фиксированные UUID, маркер `SEED_V1` в `AuditLog` в той же транзакции). Повторный запуск выводит `Seed already applied: demo set SEED_V1 is present` и не меняет пароли, решения, версии и платежи. При `DEMO_SEED=false` seed завершается без изменений.

Пароль всех учётных записей — значение `DEMO_PASSWORD` ("DemoPassword123!" - без кавычек) из вашего `.env` (в репозитории пароли не хранятся).

| Email                       | Роль      | Назначение                        |
| --------------------------- | --------- | --------------------------------- |
| admin@chetverochka.test     | ADMIN     | Одобрение аккаунтов и справочники |
| organizer@chetverochka.test | ORGANIZER | Основной владелец мероприятия     |
| other@chetverochka.test     | ORGANIZER | Изоляция чужих заявок             |
| buyer@chetverochka.test     | PURCHASER | Основной закупщик                 |
| buyer2@chetverochka.test    | PURCHASER | Конкурентный захват               |
| supplier1@chetverochka.test | SUPPLIER  | Поставщик посуды                  |
| supplier2@chetverochka.test | SUPPLIER  | Поставщик декора                  |
| courier@chetverochka.test   | COURIER   | Основная доставка                 |
| courier2@chetverochka.test  | COURIER   | Проверка очереди                  |
| pending@chetverochka.test   | COURIER   | Проверенный email, PENDING        |

Первые девять аккаунтов активны, `pending@chetverochka.test` ожидает решения администратора. В наборе также: 2 поставщика, 3 категории (`Посуда`, `Декор`, `Напитки`), 3 единицы (`шт`, `кг`, `л`), 6 товаров, 2 мероприятия («Городской пикник «Четверочка»» с бюджетом 1000.00 и «Благотворительный вечер «Тёплый вечер»» с бюджетом 50000.00), 6 заявок:

- `DRAFT` — «Закупка напитков для вечера»;
- `NEW` — «Оформление сцены и фотозоны» (свободна для захвата закупщиком);
- `REVIEW` — «Посуда и декор для пикника» со сметой 936.50 и остатком бюджета 63.50;
- `ORDERED` — «Фуршетная посуда для вечера» с неоплаченным заказом на 1300.00;
- `ORDERED` — «Готовая доставка посуды» с оплаченным заказом на 1080.00 и двумя посылками `PREPARED` без курьера;
- `COMPLETED` — «Напитки и посуда для прошедшего вечера» с историей, оплатой 2200.00 и принятой посылкой.

## Сквозной сценарий демонстрации по ролям

Все письма (подтверждение email, сброс пароля, приглашение администратора, решения по регистрации) приходят только в локальный Mailpit: **http://localhost:8025**. Реальная почта и платежи не используются.

1. **Регистрация и почта (по желанию, с чистой демонстрации).** На http://localhost:8080/register зарегистрируйте ORGANIZER — после перехода по ссылке из письма Mailpit аккаунт сразу `ACTIVE`. Зарегистрируйте, например, SUPPLIER или COURIER — после подтверждения email он получит `PENDING` до решения администратора. Попытка указать роль ADMIN через публичную форму/API отклоняется.
2. **ADMIN (`admin@chetverochka.test`).** Войдите, откройте `/admin/users`: видны `pending@chetverochka.test` и новые заявки на регистрацию; одобрите или отклоните их. Откройте `/admin/catalog` — категории, единицы и товары (создание/редактирование, мягкое удаление товаров). Откройте `/admin/audit` — журнал действий с фильтрами. В Mailpit при подтверждении email и одобрении видны письма.
3. **ORGANIZER (`organizer@chetverochka.test`).** Откройте `/events` — два демо-мероприятия; создайте/отредактируйте мероприятие с бюджетом. В `/requests` видны заявки всех статусов. Откройте «Посуда и декор для пикника» → «Согласование сметы»: смета 936.50 из BR-05 в лимите 1000.00; утвердите её (при превышении лимита/бюджета появится модалка подтверждения увеличения). В `/orders` откройте заказ «Ожидает оплаты» на 1300.00 → «Оплатить» → «Заполнить тестовыми данными» → «Оплатить»: учебная оплата проходит без реальных реквизитов в сети, статус меняется на «Оплачено». В `/reports` проверьте фильтры, итоги и экспорт CSV/XLSX. На завершённой заявке протестируйте приёмку посылки или фиксацию проблемы.
4. **PURCHASER (`buyer@chetverochka.test`).** Откройте `/requests/free` — свободная заявка «Оформление сцены и фотозоны»; нажмите «Взять заявку» (повторный захват другим закупщиком вернёт 409). В демо-заявке «Посуда и декор для пикника» откройте «Сравнение и смета»: матрица предложений, выбор по позициям, живой расчёт 936.50, история версий. На заявке «Фуршетная посуда для вечера» при необходимости оформите заказы после утверждения; в `/orders/:id` для оплаченного заказа можно урегулировать открытую проблему. Загрузите и скачайте документ в панели «Документы» заявки. В `/reports` проверьте выгрузку. Для проверки изоляции войдите как `other@chetverochka.test` или `buyer2@chetverochka.test` — чужие заявки и документы недоступны.
5. **SUPPLIER (`supplier1@chetverochka.test`).** Откройте `/invitations` — приглашения по заявкам; в приглашении по «Посуде и декору для пикника» виден ваш ответ без цен конкурентов (демо — «Ответ получен»). Новое приглашение можно ответить по части позиций с ценами, доставкой и сроком. В `/orders` видны только ваши заказы; откройте оплаченный заказ: «Начать сборку» → распределите количество по посылкам → «Готово к доставке» (разбивка 2 и 3 создаёт две посылки, неполное распределение возвращает 422). В «Документах» заказа загрузите файл (PDF/PNG/JPEG/CSV/XLSX до 10 МиБ). `supplier2@chetverochka.test` не видит приглашения и заказы первого поставщика.
6. **COURIER (`courier@chetverochka.test`).** Откройте `/orders/free` — свободный готовый заказ «Готовая доставка посуды» без цен; нажмите «Взять заказ». В `/deliveries` видны назначенный заказ и две посылки; в `/deliveries/route` — маршрут с сортировкой, внешней картой и отметками «Забрать» → «Доставлено». После доставки ORGANIZER принимает посылки в `/orders/:id`, фиксирует проблему при необходимости, а после последней приёмки заявка становится `COMPLETED` и её можно архивировать (`ARCHIVED`). На ширине 360 px тёмная тема и сценарий курьера не дают горизонтальной прокрутки страницы.

Повторная демонстрация с чистого набора: `docker compose down -v` (удаляет демо-данные и загруженные файлы), затем `docker compose up --build`. Обычный перезапуск без `-v` сохраняет данные и документы.

## Скрипты

| Команда                             | Назначение                                                       |
| ----------------------------------- | ---------------------------------------------------------------- |
| `pnpm lint`                         | ESLint (strict type-checked)                                     |
| `pnpm typecheck`                    | Проверка TypeScript                                              |
| `pnpm test`                         | Модульные тесты Jest                                             |
| `pnpm test:integration`             | Интеграционные тесты (нужен `TEST_DATABASE_URL` на отдельную БД) |
| `pnpm build`                        | Генерация Prisma Client и сборка в `dist/`                       |
| `pnpm openapi:export`               | Сборка и экспорт `docs/openapi.json`                             |
| `pnpm db:migrate`                   | `prisma migrate deploy`                                          |
| `pnpm db:migrate:dev`               | Создание миграции в разработке                                   |
| `pnpm db:seed`                      | Идемпотентный seed                                               |
| `pnpm format` / `pnpm format:check` | Prettier                                                         |

На Windows PowerShell используйте `pnpm.cmd`.

### Интеграционные тесты

Тесты используют только изолированную БД (никогда не демонстрационную). Отдельный контейнер на порту 55432:

```sh
docker run -d --name chetverochka-test-pg -e POSTGRES_USER=chetverochka -e POSTGRES_PASSWORD=<тестовый-пароль> -e POSTGRES_DB=chetverochka_test -p 127.0.0.1:55432:5432 postgres:17-alpine
```

```sh
TEST_DATABASE_URL=postgresql://chetverochka:<тестовый-пароль>@127.0.0.1:55432/chetverochka_test?schema=public pnpm test:integration
```

Для PowerShell: `$env:TEST_DATABASE_URL='...'; pnpm.cmd run test:integration`.

### Контракт OpenAPI

После изменения API:

```sh
pnpm openapi:export
```

Затем во фронтенде:

```sh
pnpm api:generate
```

`docs/openapi.json` коммитится; `src/shared/api/generated.ts` во фронтенде генерируется и вручную не редактируется.

## Безопасность

- Ролевые и владельческие проверки выполняются в каждом запросе (включая экспорт и файлы), состояние `BLOCKED` проверяется даже при действующем JWT.
- Rate limit на вход/восстановление/повторное письмо и отдельный лимит на API; refresh/logout защищены CSRF-guard; JWT access + refresh-cookie.
- Helmet и Nginx с CSP; отдельная CSP только для Swagger UI; неизвестные файлы API отдают JSON-ошибки, SPA fallback — только для страниц.
- `.env`, `uploads/`, дампы, токены и ключи исключены из Git (`.gitignore`); в логах маскируются Authorization, Cookie, Set-Cookie и пароли.
- Наружу опубликованы только loopback-порты `127.0.0.1:8080` (frontend) и `127.0.0.1:8025` (Mailpit); PostgreSQL и backend доступны только внутри сети Compose.
- Стенд локальный учебный: перед внешней эксплуатацией нужны TLS, реальная почта, резервное копирование и решение по персональным данным.
