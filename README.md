# Четверочка — backend

Серверная часть локального веб-приложения «Четверочка»: NestJS 12 (ESM), Prisma 7, PostgreSQL 17, Mailpit, Nginx.

## Версии среды и образов

| Компонент               | Версия                                |
| ----------------------- | ------------------------------------- |
| Node.js (Docker)        | `node:24-bookworm-slim`               |
| pnpm                    | 12.30.1                               |
| TypeScript              | 5.9.3                                 |
| NestJS                  | 12.7.5                                |
| Prisma / @prisma/client | 7.10.1                                |
| PostgreSQL              | `postgres:17-alpine`                  |
| Mailpit                 | `axllent/mailpit:v1.35.1`             |
| Nginx                   | `nginx:1.29-alpine` (образ фронтенда) |

## Требования

- Git
- Docker Engine с Docker Compose и работающим Linux container runtime
- Рядом с этим репозиторием должна лежать папка `../chetverochka-frontend`

## Настройка окружения

```sh
cp .env.example .env
```

Заполните в `.env`:

- `POSTGRES_PASSWORD` — пароль PostgreSQL (без символов, требующих URL-кодирования, либо закодируйте его при ручном `DATABASE_URL`);
- `JWT_ACCESS_SECRET` — минимум 32 случайных байта;
- `DEMO_PASSWORD` — пароль демо-пользователей, от 12 до 128 символов;
- `DATABASE_URL` — можно оставить пустым для Compose: он собирается из `POSTGRES_*`. Для запуска Prisma вне Compose укажите строку вида `postgresql://chetverochka:<пароль>@127.0.0.1:5432/chetverochka?schema=public`.

Генерация секретов:

Windows PowerShell:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

Unix:

```sh
openssl rand -base64 48
```

Файл `.env` не коммитится. Пустые обязательные переменные останавливают запуск с названием переменной.

## Запуск

```sh
cd chetverochka-backend
docker compose up --build
```

Порядок: `postgres` healthy → `migrate` → `seed` → `backend` healthy → `frontend`.

- Приложение: http://localhost:8080
- Swagger UI: http://localhost:8080/api/docs
- OpenAPI JSON: http://localhost:8080/api/openapi.json
- Почта Mailpit: http://localhost:8025
- Готовность: http://localhost:8080/api/health/ready

Остановка: `docker compose down` (данные в volumes сохраняются). Удаление volumes уничтожает данные.

## Демонстрационные пользователи

Пароль всех учётных записей — значение `DEMO_PASSWORD` из `.env`.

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

Seed базовый и идемпотентный: повторный запуск не меняет пароли, версии и существующие записи. Маркер `SEED_BASE_V1` хранится в `AuditLog`. При `DEMO_SEED=false` seed завершается без изменений.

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

Интеграционные тесты запускаются только против изолированной БД. Отдельный контейнер с тестовой БД (порт 55432, чтобы не пересекаться с compose):

```sh
docker run -d --name chetverochka-test-pg -e POSTGRES_USER=chetverochka -e POSTGRES_PASSWORD=<тестовый-пароль> -e POSTGRES_DB=chetverochka_test -p 127.0.0.1:55432:5432 postgres:17-alpine
```

```sh
TEST_DATABASE_URL=postgresql://chetverochka:<тестовый-пароль>@127.0.0.1:55432/chetverochka_test?schema=public pnpm test:integration
```

Для PowerShell: `$env:TEST_DATABASE_URL='...'; pnpm.cmd run test:integration`.

Они применяют миграции к этой БД, проверяют CHECK-ограничения, частичный уникальный индекс открытых `Issue`, идемпотентность seed, health-endpoints, единый формат ошибок и Swagger.

## Структура и паттерны

```text
src/
  common/          фильтр ошибок, ValidationPipe, ApiError, DTO ошибок
  config/          строгая проверка env (loadEnv, токен APP_ENV)
  infrastructure/  PrismaService (адаптер pg), StorageService, логгер pino
  modules/         функциональные модули (сейчас health; далее auth, events, ...)
  generated/prisma сгенерированный Prisma Client (не коммитится)
  app.module.ts, app.setup.ts, main.ts
prisma/            schema.prisma, migrations, seed.ts
prisma.config.ts   конфигурация Prisma 7 (URL из DATABASE_URL)
docs/openapi.json  экспортированный контракт
infrastructure/nginx/nginx.conf
test/integration/  интеграционные тесты Jest + Supertest
```

Правила для следующих этапов:

- Архитектура: контроллеры/DTO/guards → `CommandBus` для изменений и `QueryBus` для чтения → сервисы для общих правил → `PrismaService`. Без Repository поверх Prisma.
- Все ошибки — через `ApiError` и единый формат `{"error":{"code","message","details?","traceId"}}`.
- Глобальный `ValidationPipe`: `whitelist`, `forbidNonWhitelisted`, ошибки преобразуются в `VALIDATION_ERROR` с `details.fields`.
- Префикс API `/api`; Swagger UI `/api/docs`; JSON `/api/openapi.json`.
- `actorId` берётся только из проверенного контекста, не из тела запроса.
- Backend — ESM (`"type": "module"`), относительные импорты указывают расширение `.js`.
- После изменения API: `pnpm openapi:export` здесь, затем `pnpm api:generate` во фронтенде.
- Prisma Client генерируется в `src/generated/prisma` и импортируется как `.../generated/prisma/client.js`.
- `prisma.config.ts` при `prisma generate` не требует `DATABASE_URL`, для остальных команд без него завершается ошибкой с именем переменной.
