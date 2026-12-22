# Четверочка

Техническая спецификация локального веб-приложения. Редакция 1.0 от 22.12.2026. Команда из трёх человек. Документ предназначен для реализации и проверки двумя ИИ-агентами. Интерфейс и документация на русском языке, идентификаторы кода на английском.

## Содержание

- [01. Назначение](#s01)
- [02. Границы](#s02)
- [03. Стек](#s03)
- [04. Архитектура](#s04)
- [05. Репозитории](#s05)
- [06. Модель данных](#s06)
- [07. Ограничения БД](#s07)
- [08. Prisma Schema](#s08)
- [09. Правила закупки](#s09)
- [10. Состояния](#s10)
- [11. Сервер](#s11)
- [12. REST API](#s12)
- [13. Вход и регистрация](#s13)
- [14. Права](#s14)
- [15. Клиент](#s15)
- [16. Интерфейс](#s16)
- [17. Файлы](#s17)
- [18. Уведомления](#s18)
- [19. Фоновые задачи](#s19)
- [20. Ошибки](#s20)
- [21. Безопасность](#s21)
- [22. Проверки](#s22)
- [23. Локальный запуск](#s23)
- [24. Конфигурация](#s24)
- [25. Демо-данные](#s25)
- [26. Порядок реализации](#s26)
- [27. Инструкции агентам](#s27)
- [28. Приёмка](#s28)

<a id="s01"></a>

## 01. Назначение

Организатор собирает список товаров для мероприятия. Закупщик получает цены поставщиков и согласует смету. После имитации оплаты поставщики готовят посылки, курьеры доставляют их, организатор подтверждает получение. Система сохраняет суммы и историю решений.

<a id="s02"></a>

## 02. Границы и приоритет решений

Одна общая система, одна роль у пользователя, доступ через браузер. Роли ORGANIZER, PURCHASER, SUPPLIER, COURIER, ADMIN. Только физические товары и RUB. Поставщик представлен одной учётной записью. Статусы приложения фиксированы в коде. Изменяемые справочники – категории, единицы и товары.

В объём входят регистрация с локальной почтой, согласование ролей, заявки и предложения, смета, версии, оформление заказов, тестовая оплата, частичная доставка, проблемы приёмки, комментарии, файлы, аналитика, CSV и XLSX. Одна заявка относится к одному мероприятию. Заказ относится к одному поставщику. Курьер забирает свободный заказ самостоятельно, а не по назначению закупщиком.

Вне объёма – услуги, мультитенантность, реальные платежи и возвраты, НДС и скидки, склад, чат, встроенная карта, GPS, календарь, импорт XLSX, PDF-генератор, SMS, 1С, ЭДО, облако, WebSocket, резервное копирование, CI/CD и производственный деплой. Загрузка готовых PDF разрешена.

При конфликте с исходным отчётом по смежной дисциплине действуют решения этого документа. Конкретные лимиты, таймеры, коды и правила редких случаев ниже – проектные настройки первой реализации, а не результаты интервью или требования преподавателя. Требования отдельных слайдов курса не проверены. Каталог курса: https://bunkerdev-company.github.io/developer-courses/ .

<a id="s03"></a>

## 03. Технологический стек

| Область              | Решение                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| Среда                | TypeScript strict, актуальный Node.js LTS, pnpm, Git, два репозитория GitHub или локальные Git-репозитории |
| Клиент               | React, Vite, React Router, Tailwind CSS, shadcn/ui, Lucide React, локальный Inter                          |
| Состояние            | TanStack Query для сервера, React Hook Form и Zod для форм, Zustand только при необходимости               |
| Представление        | Recharts, date-fns, Intl, openapi-typescript                                                               |
| Сервер               | NestJS с Express, NestJS CQRS, Schedule, Swagger, Passport, JWT, Throttler                                 |
| Данные               | PostgreSQL, Prisma ORM и Prisma Client, адаптер PostgreSQL, Decimal                                        |
| Сервисные библиотеки | class-validator, class-transformer, Argon2id, Helmet, Pino, Multer, Nodemailer                             |
| Обмен файлами        | csv-parse, csv-stringify, ExcelJS либо совместимая открытая библиотека XLSX                                |
| Тесты                | Vitest, React Testing Library, Jest, Supertest, Playwright, k6 по необходимости                            |
| Инфраструктура       | Docker Engine, Compose, Nginx, Mailpit, локальные volumes                                                  |
| Качество             | ESLint, Prettier, TypeScript, Markdown, Mermaid                                                            |

Только бесплатные открытые зависимости. При инициализации разрешить последние стабильные совместимые версии, проверить peer dependencies, лицензии и сборку. Зафиксировать результат в отдельных pnpm-lock.yaml, версии среды и образов записать в README. Не обновлять автоматически при каждом запуске. Спецификация не привязана к номерам версий. После первичной загрузки зависимостей приложение не требует облачных API, CDN или внешней почты.

<a id="s04"></a>

## 04. Трёхслойная архитектура

```mermaid
flowchart TD
  UI[React SPA] --> NG[Nginx]
  NG --> API[NestJS Controllers + Guards + DTO]
  API --> C[CommandBus]
  API --> Q[QueryBus]
  C --> CH[Command Handlers]
  Q --> QH[Query Handlers]
  CH --> S[Business Services]
  QH --> DB[PrismaService]
  CH --> DB
  S --> DB
  DB --> PG[(PostgreSQL)]
  S --> FS[Private volume]
  S --> M[Mailpit]
```

1. Представление – SPA, HTTP-контроллеры, DTO и единый обработчик ошибок. Контроллер передаёт идентификатор действующего пользователя из проверенного контекста.
2. Бизнес-логика – CommandBus для изменений, QueryBus для чтения. Один обработчик на сценарий, сервисы только для повторяемых правил или транзакций. Запросы чтения не меняют данные.
3. Доступ к данным – PrismaService, PostgreSQL и закрытое локальное хранилище. Одна схема для чтения и записи. Без Repository поверх Prisma, брокеров, Event Sourcing и микросервисов.

Пример: POST /api/requests/{id}/approve → ApproveRequestCommand → ApproveRequestHandler → ApprovalService → транзакция Prisma → уведомления и журнал → DTO результата. Доставка письма не входит в транзакцию БД.

<a id="s05"></a>

## 05. Два репозитория

```text
chetverochka/
  chetverochka-frontend/                 отдельный Git
    src/
      app/                              router, providers, styles
      pages/                            auth, dashboard, events, requests, orders, admin
      widgets/                          sidebar, header, notification-list
      features/                         формы и действия пользователя
      entities/                         модели представления сущностей
      shared/api/                       client.ts, generated.ts
      shared/ui/                        переиспользуемые компоненты
      shared/lib/                       форматирование, проверки, утилиты
      main.tsx
    contracts/openapi.json
    tests/  e2e/  public/
    Dockerfile  .env.example  README.md  pnpm-lock.yaml
  chetverochka-backend/                  отдельный Git
    src/
      common/                           guards, decorators, filters, pipes
      config/                           проверка env
      infrastructure/                   prisma, mail, storage, logger
      modules/                          функциональные модули
      app.module.ts  main.ts
    prisma/schema.prisma  prisma/migrations/  prisma/seed.ts
    prisma.config.ts
    infrastructure/nginx/  test/  docs/openapi.json
    Dockerfile  docker-compose.yml  .env.example
    SPECIFICATION.md  README.md  pnpm-lock.yaml
```

Корневая папка не является третьим репозиторием. В каждом проекте собственные package.json, tsconfig, настройки линтера и форматирования. Общие типы получаются через экспорт OpenAPI на сервере и генерацию TypeScript на клиенте. Хранить снимок контракта в обоих репозиториях, не редактировать generated.ts вручную. Не публиковать общий npm-пакет. Разработка клиента не требует доступа к исходникам сервера после синхронизации контракта.

<a id="s06"></a>

## 06. Предметная модель

Заявка описывает потребность. Смета – неизменяемый снимок выбранных цен и условий в конкретной версии заявки. Заказ – обязательство перед одним поставщиком по принятой смете. Посылка – часть заказа с точным распределением количества по строкам. Статус оплаты не равен факту получения.

```mermaid
erDiagram
  User ||--o{ Event : organizes
  User ||--o| Supplier : represents
  Event ||--o{ PurchaseRequest : contains
  PurchaseRequest ||--o{ Item : includes
  Category ||--o{ Product : groups
  Unit ||--o{ Product : measures
  Product o|--o{ Item : references
  PurchaseRequest ||--o{ Invitation : requests
  Supplier ||--o{ Invitation : receives
  Invitation ||--o{ Offer : provides
  Item ||--o{ Offer : quoted
  PurchaseRequest ||--o{ Revision : snapshots
  Revision ||--o{ Decision : decisions
  Revision ||--o{ PurchaseOrder : produces
  Supplier ||--o{ PurchaseOrder : fulfills
  PurchaseOrder ||--|{ OrderLine : contains
  PurchaseOrder ||--o| Payment : paid
  PurchaseOrder ||--o{ Parcel : splits
  User o|--o{ PurchaseOrder : transports
  Parcel ||--|{ ParcelLine : contains
  OrderLine ||--o{ ParcelLine : allocates
  Parcel ||--o{ Issue : problems
  PurchaseRequest ||--o{ Comment : discussion
  PurchaseRequest ||--o{ Document : attachments
  User ||--o{ Notification : receives
  User ||--o{ Session : owns
```

Диаграмма показывает бизнес-связи. Полная физическая модель, технические таблицы и внешние ключи приведены ниже.

<a id="s07"></a>

## 07. Правила хранения и целостности

| Данные         | Требование                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Идентификаторы | UUID на сервере. Номер заявки REQ- плюс порядковый номер с дополнением нулями до шести цифр. Пропуски последовательности допустимы                                       |
| Деньги         | DECIMAL 16,2, RUB. В JSON строка с двумя знаками, например `1250.00`. Никаких сумм через JS Number                                                                       |
| Количество     | DECIMAL 12,3, больше нуля. Для штучных единиц только целые. В JSON строка                                                                                                |
| Время          | TIMESTAMPTZ, UTC, API ISO 8601 с зоной. Локальное отображение в браузере                                                                                                 |
| Названия       | После trim от 1 до 255 символов. Email в нижнем регистре, уникальный даже для деактивированной записи                                                                    |
| Текст          | Описание и комментарии до 1000 символов, причина решения до 1000, адрес до 500. Обычный текст, без пользовательского HTML                                                |
| История        | Revision, Decision, Payment и AuditLog не изменять и не удалять через API                                                                                                |
| Удаление       | User, Event, Product, PurchaseRequest и Item – soft delete. Только черновики без зависимостей можно удалить. Справочники деактивируются. Исторические ссылки сохраняются |
| Конкуренция    | Изменение агрегата проверяет version. Успех увеличивает version на 1. Конфликт возвращает 409 с актуальной версией без перезаписи                                        |
| Приватность    | Не возвращать пароли, хеши, токены, storageKey, служебные поля и чужие коммерческие условия                                                                              |

Добавить в SQL-миграции CHECK для положительных количеств, неотрицательных денежных полей, paid amount ≥ 0, endAt ≥ startAt, size > 0 и version ≥ 1. Для Product и Item правила fractional проверяются сервисом по Unit. Создать составные индексы из схемы и частичный уникальный индекс на Revision.requestId при locked=true, если используется дополнительный столбец блокировки. В базовой схеме вместо такого столбца действует единственная ссылка current revision через revisionNo и уникальность пары requestId,number. Удалять бизнес-строки каскадом нельзя. Технические токены можно очищать после истечения.

Каждая операция изменения статуса обновляет агрегат, историю и внутренние уведомления в одной транзакции. Бюджетные операции сначала блокируют строку Event, затем PurchaseRequest. Изменение посылок блокирует заявку, заказ и посылку в этом порядке. Для гонок назначения использовать атомарный UPDATE с проверкой свободного исполнителя, статуса и версии. При конфликте сериализации повторить до трёх раз, затем 409. Внешние вызовы и файловый ввод-вывод не держать внутри транзакции. Для разных заявок одного мероприятия согласования сериализуются по Event.

<a id="s08"></a>

## 08. Prisma Schema

Исходная схема для prisma/schema.prisma. URL подключения задаётся через prisma.config.ts и DATABASE_URL. Для выбранного стабильного Prisma проверить актуальный синтаксис генератора и адаптера. Запустить format, validate, generate и миграцию на чистой БД. Схема ниже – проектный исходник, не результат выполненной миграции.

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

enum Role {
  ORGANIZER
  PURCHASER
  SUPPLIER
  COURIER
  ADMIN
}

enum AccountStatus {
  UNVERIFIED
  PENDING
  ACTIVE
  REJECTED
  BLOCKED
}

enum TokenPurpose {
  VERIFY
  RESET
}

enum EventStatus {
  PLANNING
  ACTIVE
  COMPLETED
  CANCELLED
  ARCHIVED
}

enum RequestStatus {
  DRAFT
  NEW
  COLLECTING
  REVIEW
  REWORK
  APPROVED
  ORDERED
  IN_DELIVERY
  PARTIAL
  COMPLETED
  CANCELLED
  ARCHIVED
}

enum InvitationStatus {
  SENT
  ANSWERED
  DECLINED
  EXPIRED
}

enum DecisionKind {
  APPROVE
  REJECT
  REOPEN
}

enum OrderStatus {
  AWAITING_PAYMENT
  PAID
  PACKING
  READY
  IN_DELIVERY
  DELIVERED
  ACCEPTED
}

enum ParcelStatus {
  PREPARED
  PICKED_UP
  DELIVERED
  ISSUE
  ACCEPTED
}

enum IssueKind {
  SHORTAGE
  DAMAGED
  REFUSED
}

enum DocumentKind {
  CONTRACT
  INVOICE
  RECEIPT
  WAYBILL
  OFFER
  PHOTO
  OTHER
}

model User {
  id           String @id @default(uuid()) @db.Uuid
  email        String @unique @db.VarChar(254)
  passwordHash String
  fullName     String @db.VarChar(255)
  phone        String? @db.VarChar(32)
  role         Role
  status       AccountStatus @default(UNVERIFIED)
  verifiedAt   DateTime? @db.Timestamptz(3)
  createdAt    DateTime @default(now()) @db.Timestamptz(3)
  updatedAt    DateTime @updatedAt @db.Timestamptz(3)
  deletedAt    DateTime? @db.Timestamptz(3)
  version      Int @default(1)
  supplier     Supplier?
  sessions     Session[]
  tokens       ActionToken[]
  events       Event[]
  assignments  PurchaseRequest[]
  revisions    Revision[]
  decisions    Decision[]
  deliveries   PurchaseOrder[]
  payments     Payment[]
  accepted     Parcel[]
  issues       Issue[]
  comments     Comment[]
  documents    Document[]
  notifications Notification[]
  logs         AuditLog[]
  @@index([role, status])
}

model Session {
  id          String @id @default(uuid()) @db.Uuid
  userId      String @db.Uuid
  user        User @relation(fields: [userId], references: [id], onDelete: Cascade)
  refreshHash String @unique
  expiresAt   DateTime @db.Timestamptz(3)
  revokedAt   DateTime? @db.Timestamptz(3)
  createdAt   DateTime @default(now()) @db.Timestamptz(3)
  @@index([userId, expiresAt])
}

model ActionToken {
  id        String @id @default(uuid()) @db.Uuid
  userId    String @db.Uuid
  user      User @relation(fields: [userId], references: [id], onDelete: Cascade)
  purpose   TokenPurpose
  tokenHash String @unique
  expiresAt DateTime @db.Timestamptz(3)
  usedAt    DateTime? @db.Timestamptz(3)
  @@index([userId, purpose])
}

model Supplier {
  id        String @id @default(uuid()) @db.Uuid
  userId    String @unique @db.Uuid
  user      User @relation(fields: [userId], references: [id], onDelete: Restrict)
  name      String @db.VarChar(255)
  pickupAddress String @db.VarChar(500)
  version   Int @default(1)
  invites   Invitation[]
  orders    PurchaseOrder[]
}

model Event {
  id          String @id @default(uuid()) @db.Uuid
  organizerId String @db.Uuid
  organizer   User @relation(fields: [organizerId], references: [id], onDelete: Restrict)
  name        String @db.VarChar(255)
  description String?
  type        String @db.VarChar(100)
  location    String @db.VarChar(500)
  startAt     DateTime @db.Timestamptz(3)
  endAt       DateTime @db.Timestamptz(3)
  budget      Decimal @db.Decimal(16, 2)
  status      EventStatus @default(PLANNING)
  version     Int @default(1)
  createdAt   DateTime @default(now()) @db.Timestamptz(3)
  updatedAt   DateTime @updatedAt @db.Timestamptz(3)
  deletedAt   DateTime? @db.Timestamptz(3)
  requests    PurchaseRequest[]
  @@index([organizerId, status, startAt])
}

model Category {
  id       String @id @default(uuid()) @db.Uuid
  name     String @unique @db.VarChar(255)
  active   Boolean @default(true)
  version  Int @default(1)
  products Product[]
  items    Item[]
}

model Unit {
  id         String @id @default(uuid()) @db.Uuid
  code       String @unique @db.VarChar(20)
  name       String @db.VarChar(100)
  fractional Boolean @default(false)
  active     Boolean @default(true)
  version    Int @default(1)
  products   Product[]
  items      Item[]
}

model Product {
  id         String @id @default(uuid()) @db.Uuid
  name       String @db.VarChar(255)
  details    String?
  categoryId String @db.Uuid
  category   Category @relation(fields: [categoryId], references: [id], onDelete: Restrict)
  unitId     String @db.Uuid
  unit       Unit @relation(fields: [unitId], references: [id], onDelete: Restrict)
  version    Int @default(1)
  deletedAt  DateTime? @db.Timestamptz(3)
  items      Item[]
  @@index([categoryId, name])
}

model PurchaseRequest {
  id          String @id @default(uuid()) @db.Uuid
  serial      Int @unique @default(autoincrement())
  eventId     String @db.Uuid
  event       Event @relation(fields: [eventId], references: [id], onDelete: Restrict)
  purchaserId String? @db.Uuid
  purchaser   User? @relation(fields: [purchaserId], references: [id], onDelete: Restrict)
  title       String @db.VarChar(255)
  deadline    DateTime @db.Timestamptz(3)
  budgetLimit Decimal @db.Decimal(16, 2)
  note        String?
  status      RequestStatus @default(DRAFT)
  round       Int @default(1)
  revisionNo  Int @default(0)
  committed   Decimal @default(0) @db.Decimal(16, 2)
  version     Int @default(1)
  createdAt   DateTime @default(now()) @db.Timestamptz(3)
  updatedAt   DateTime @updatedAt @db.Timestamptz(3)
  deletedAt   DateTime? @db.Timestamptz(3)
  items       Item[]
  invites     Invitation[]
  revisions   Revision[]
  comments    Comment[]
  documents   Document[]
  @@index([eventId, status])
  @@index([purchaserId, status])
  @@index([status, deadline])
  @@index([createdAt])
}

model Item {
  id         String @id @default(uuid()) @db.Uuid
  requestId  String @db.Uuid
  request    PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)
  productId  String? @db.Uuid
  product    Product? @relation(fields: [productId], references: [id], onDelete: Restrict)
  name       String @db.VarChar(255)
  categoryId String @db.Uuid
  category   Category @relation(fields: [categoryId], references: [id], onDelete: Restrict)
  unitId     String @db.Uuid
  unit       Unit @relation(fields: [unitId], references: [id], onDelete: Restrict)
  quantity   Decimal @db.Decimal(12, 3)
  details    String?
  deletedAt  DateTime? @db.Timestamptz(3)
  offers     Offer[]
  @@index([requestId, deletedAt])
}

model Invitation {
  id         String @id @default(uuid()) @db.Uuid
  requestId  String @db.Uuid
  request    PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)
  supplierId String @db.Uuid
  supplier   Supplier @relation(fields: [supplierId], references: [id], onDelete: Restrict)
  round      Int
  status     InvitationStatus @default(SENT)
  delivery   Decimal @default(0) @db.Decimal(16, 2)
  terms      String?
  expiresAt  DateTime @db.Timestamptz(3)
  supplyAt   DateTime? @db.Timestamptz(3)
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  version    Int @default(1)
  offers     Offer[]
  @@unique([requestId, supplierId, round])
  @@index([supplierId, status])
  @@index([status, expiresAt])
}

model Offer {
  id           String @id @default(uuid()) @db.Uuid
  invitationId String @db.Uuid
  invitation   Invitation @relation(fields: [invitationId], references: [id], onDelete: Restrict)
  itemId       String @db.Uuid
  item         Item @relation(fields: [itemId], references: [id], onDelete: Restrict)
  price        Decimal @db.Decimal(16, 2)
  lines        OrderLine[]
  @@unique([invitationId, itemId])
  @@index([itemId])
}

model Revision {
  id        String @id @default(uuid()) @db.Uuid
  requestId String @db.Uuid
  request   PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)
  number    Int
  authorId  String @db.Uuid
  author    User @relation(fields: [authorId], references: [id], onDelete: Restrict)
  snapshot  Json
  total     Decimal @db.Decimal(16, 2)
  createdAt DateTime @default(now()) @db.Timestamptz(3)
  decisions Decision[]
  orders    PurchaseOrder[]
  @@unique([requestId, number])
}

model Decision {
  id         String @id @default(uuid()) @db.Uuid
  revisionId String @db.Uuid
  revision   Revision @relation(fields: [revisionId], references: [id], onDelete: Restrict)
  actorId    String @db.Uuid
  actor      User @relation(fields: [actorId], references: [id], onDelete: Restrict)
  kind       DecisionKind
  reason     String?
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  @@unique([revisionId, kind])
}

model PurchaseOrder {
  id         String @id @default(uuid()) @db.Uuid
  revisionId String @db.Uuid
  revision   Revision @relation(fields: [revisionId], references: [id], onDelete: Restrict)
  supplierId String @db.Uuid
  supplier   Supplier @relation(fields: [supplierId], references: [id], onDelete: Restrict)
  courierId  String? @db.Uuid
  courier    User? @relation(fields: [courierId], references: [id], onDelete: Restrict)
  pickup     String @db.VarChar(500)
  destination String @db.VarChar(500)
  delivery   Decimal @db.Decimal(16, 2)
  total      Decimal @db.Decimal(16, 2)
  status     OrderStatus @default(AWAITING_PAYMENT)
  version    Int @default(1)
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  updatedAt  DateTime @updatedAt @db.Timestamptz(3)
  lines      OrderLine[]
  payment    Payment?
  parcels    Parcel[]
  documents  Document[]
  @@unique([revisionId, supplierId])
  @@index([supplierId, status])
  @@index([status, courierId])
}

model OrderLine {
  id       String @id @default(uuid()) @db.Uuid
  orderId  String @db.Uuid
  order    PurchaseOrder @relation(fields: [orderId], references: [id], onDelete: Restrict)
  offerId  String @unique @db.Uuid
  offer    Offer @relation(fields: [offerId], references: [id], onDelete: Restrict)
  name     String @db.VarChar(255)
  unitCode String @db.VarChar(20)
  quantity Decimal @db.Decimal(12, 3)
  price    Decimal @db.Decimal(16, 2)
  subtotal Decimal @db.Decimal(16, 2)
  parts    ParcelLine[]
  @@index([orderId])
}

model Payment {
  id        String @id @default(uuid()) @db.Uuid
  orderId   String @unique @db.Uuid
  order     PurchaseOrder @relation(fields: [orderId], references: [id], onDelete: Restrict)
  actorId   String @db.Uuid
  actor     User @relation(fields: [actorId], references: [id], onDelete: Restrict)
  amount    Decimal @db.Decimal(16, 2)
  requestKey String @unique @db.Uuid
  paidAt    DateTime @default(now()) @db.Timestamptz(3)
}

model Parcel {
  id         String @id @default(uuid()) @db.Uuid
  orderId    String @db.Uuid
  order      PurchaseOrder @relation(fields: [orderId], references: [id], onDelete: Restrict)
  number     Int
  status     ParcelStatus @default(PREPARED)
  version    Int @default(1)
  pickedAt   DateTime? @db.Timestamptz(3)
  deliveredAt DateTime? @db.Timestamptz(3)
  acceptedAt DateTime? @db.Timestamptz(3)
  acceptedById String? @db.Uuid
  acceptedBy User? @relation(fields: [acceptedById], references: [id], onDelete: Restrict)
  lines      ParcelLine[]
  issues     Issue[]
  @@unique([orderId, number])
}

model ParcelLine {
  parcelId    String @db.Uuid
  parcel      Parcel @relation(fields: [parcelId], references: [id], onDelete: Restrict)
  orderLineId String @db.Uuid
  orderLine   OrderLine @relation(fields: [orderLineId], references: [id], onDelete: Restrict)
  quantity    Decimal @db.Decimal(12, 3)
  @@id([parcelId, orderLineId])
}

model Issue {
  id         String @id @default(uuid()) @db.Uuid
  parcelId   String @db.Uuid
  parcel     Parcel @relation(fields: [parcelId], references: [id], onDelete: Restrict)
  actorId    String @db.Uuid
  actor      User @relation(fields: [actorId], references: [id], onDelete: Restrict)
  kind       IssueKind
  comment    String
  resolution String?
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  resolvedAt DateTime? @db.Timestamptz(3)
  @@index([parcelId, resolvedAt])
}

model Comment {
  id        String @id @default(uuid()) @db.Uuid
  requestId String @db.Uuid
  request   PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)
  authorId  String @db.Uuid
  author    User @relation(fields: [authorId], references: [id], onDelete: Restrict)
  text      String
  createdAt DateTime @default(now()) @db.Timestamptz(3)
  @@index([requestId, createdAt])
}

model Document {
  id         String @id @default(uuid()) @db.Uuid
  requestId  String @db.Uuid
  request    PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Restrict)
  orderId    String? @db.Uuid
  order      PurchaseOrder? @relation(fields: [orderId], references: [id], onDelete: Restrict)
  authorId   String @db.Uuid
  author     User @relation(fields: [authorId], references: [id], onDelete: Restrict)
  kind       DocumentKind
  name       String
  mime       String
  size       Int
  storageKey String @unique
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  deletedAt  DateTime? @db.Timestamptz(3)
  @@index([requestId, createdAt])
  @@index([orderId])
}

model Notification {
  id        String @id @default(uuid()) @db.Uuid
  userId    String @db.Uuid
  user      User @relation(fields: [userId], references: [id], onDelete: Restrict)
  dedupKey  String
  type      String
  text      String
  path      String?
  readAt    DateTime? @db.Timestamptz(3)
  createdAt DateTime @default(now()) @db.Timestamptz(3)
  @@unique([userId, dedupKey])
  @@index([userId, readAt, createdAt])
}

model AuditLog {
  id        String @id @default(uuid()) @db.Uuid
  actorId   String? @db.Uuid
  actor     User? @relation(fields: [actorId], references: [id], onDelete: Restrict)
  entity    String
  entityId  String @db.Uuid
  action    String
  changes   Json
  traceId   String
  createdAt DateTime @default(now()) @db.Timestamptz(3)
  @@index([entity, entityId, createdAt])
  @@index([actorId, createdAt])
}
```

Дополнительные инварианты миграций: уникальный частичный индекс Issue по parcelId для resolvedAt IS NULL. Состав заказа проверять по связи OrderLine → Offer → Invitation → PurchaseRequest. ParcelLine обязан ссылаться на строку своего заказа. Document.orderId допустим только внутри Document.requestId. У каждого Invite позиции той же заявки и текущего раунда. Проверять все эти связи сервером в транзакции и негативными интеграционными тестами.

<a id="s09"></a>

## 09. Бизнес-правила и алгоритмы

### BR-01. Мероприятие и заявка

Владельцем автоматически становится текущий организатор, автор заявки определяется через мероприятие. При создании конец не раньше начала, лимиты положительные. Заявка имеет заголовок, срок поставки не позднее окончания мероприятия, лимит и необязательное примечание. Черновик может не иметь строк. При публикации требуется хотя бы одна строка и будущий срок. Изменение сроков мероприятия не должно делать действующие заявки недопустимыми, адрес блокируется после первого заказа. Завершить мероприятие можно только без открытых заявок. Отмена допустима до появления заказов с отменой незакрытых заявок и снятием резервов в одной транзакции.

### BR-02. Позиции и дубли

Использовать активный Product или ручное название с categoryId и unitId. Из каталога копируются название, единица и категория, изменение каталога не переписывает закупку. Для дублей сравнивать productId и нормализованные характеристики либо название, единицу и характеристики без регистра, краевых и повторных пробелов. Первое сохранение дубля возвращает 409 DUPLICATE_ITEM с совпадениями, повтор с allowDuplicate=true разрешён. Не объединять строки без согласия. Поддержать положительные дробные значения до трёх знаков для разрешённых единиц.

### BR-03. Самоназначение

Опубликованные NEW видны закупщикам как свободные краткие записи. Первый успешный claim назначает текущего закупщика и переводит заявку в COLLECTING. Второй получает 409 ALREADY_CLAIMED. Нельзя назначить другого пользователя через тело запроса. Для курьера аналогично по READY с courierId=null. Заказ закрепляется за одним курьером целиком, не за отдельными посылками. Заказы одной заявки могут выполнять разные курьеры. Вернуть заказ в очередь можно только до первого забора.

### BR-04. Предложения

Закупщик приглашает активных поставщиков для всей заявки, не более одного приглашения каждому за раунд. Срок ответа в будущем и не позже срока поставки. Поставщик видит только свои приглашения и позиции без чужих цен и бюджета. Один окончательный ответ или отказ. Разрешено ответить по части списка, по каждой выбранной позиции – цена за единицу на всё количество. Срок готовности не позже deadline. Стоимость доставки задаётся один раз для всего предложения и применяется один раз при выборе хотя бы одной строки. Истёкшие неотвеченные приглашения закрываются. Своевременно принятые ответы остаются доступными для сравнения.

### BR-05. Смета и версии

Сравнение показывает поставщика, цену, сумму строки, доставку, срок и условия. Минимальную цену строки можно подсветить. Победителя по каждой позиции вручную выбирает закупщик. Для одной строки нужен ровно один ответ активного поставщика текущего раунда. Нельзя выбрать часть количества или чужой offerId. Допустим единственный ответ. Если хоть одна строка без ответа, отправка невозможна.

```
subtotal = roundHalfUp(quantity * price, 2)
orderTotal = sum(subtotal for selected supplier) + delivery
revisionTotal = sum(orderTotal)
committedEvent = sum(request.committed for event)
remaining = event.budget - committedEvent
paid = sum(Payment.amount for event)
```

Пример: 3 × 125.50 и 2 × 80.00 у первого поставщика плюс доставка 100.00 дают 636.50. Второй поставщик выставляет 1 × 250.00 плюс 50.00. Смета равна 936.50. При бюджете 1000.00 остаток 63.50. Оплата не списывает резерв второй раз. Завершённые и архивные заявки сохраняют расходы.

Отправка на проверку создаёт Revision с очередным number и snapshot следующей формы: `{requestId,round,deadline,budgetLimit,groups:[{supplierId,supplierName,pickup,delivery,supplyAt,terms,lines:[{itemId,offerId,name,details,unitCode,quantity,price,subtotal}],total}],total}`. Сервер строит его из БД, не принимает цены сметы от браузера. Все суммы и количества в снимке – строки. Изменение каталога или адреса поставщика не меняет снимок. Проверка и создание заказов всегда используют конкретную версию.

### BR-06. Решение и бюджет

Утверждает только владелец мероприятия. Отклонение требует комментария и переводит в REWORK. Можно повторно выбрать предложения, не меняя строки. Для изменения позиций закупщик явно начинает новый раунд, после чего старые ответы недействительны. В REWORK разрешена правка строк только если новый раунд ещё без приглашений. Первая новая рассылка возвращает COLLECTING. Для ранее утверждённой сметы до оформления заказов доступно только явное REOPEN с причиной, снятием резерва и повторной проверкой. Изменять принятую версию на месте запрещено.

При approve заблокировать мероприятие и заявку, проверить совпадение revisionNo и version. Требуемый лимит заявки равен итогу сметы, требуемый бюджет мероприятия равен сумме остальных обязательств плюс итог. Если хотя бы один лимит превышен, вернуть 409 BUDGET_EXCEEDED с обеими требуемыми суммами. Пользователь видит старое и новое значения. Повторный запрос с confirmIncrease=true и явными новыми лимитами достаточного размера меняет лимиты, создаёт решение APPROVE и резервирует сумму атомарно. Устаревший eventVersion – 409. Нельзя уменьшить лимит ниже действующих обязательств.

### BR-07. Заказы и учебная оплата

Закупщик нажимает создание заказов один раз для всей утверждённой сметы. Одна транзакция создаёт по заказу на поставщика и строки из снимка. Повтор того же действия не дублирует заказы. Изменение заказа после оформления в первой версии не поддерживается.

На странице оплаты постоянно показывать надпись "Учебная оплата. Используйте только тестовую карту. Деньги не списываются". Поля: номер, имя на карте, месяц и год, CVC. Предусмотреть кнопку "Заполнить тестовыми данными". Единственный допустимый номер – 4242 4242 4242 4242, имя TEST USER, CVC 123, срок – любой действующий тестовый месяц, автозаполнение задаёт декабрь следующего года. Удалять пробелы, требовать 16 цифр, проверять контрольную сумму Луна и совпадение с разрешённым тестовым номером. Для Луна идти справа налево, удвоить каждую вторую цифру, вычесть 9 из результатов больше 9, сумма должна делиться на 10. Месяц 01–12, истечение в конце указанного месяца. Любой другой номер, даже с верной суммой, отклонить. Выключить сохранение формы, не использовать аналитику, не включать поля в глобальное состояние, журналы, трассы, URL или storage. Форма не имеет нативной отправки реквизитов. Данные существуют только во временном состоянии компонента и очищаются при уходе или успехе.

После клиентской проверки отправлять POST /api/orders/{id}/pay с `{version}` и заголовком `Idempotency-Key` со случайным UUID. Номер, срок, имя, CVC, данные карты и сумма не передаются. Сервер отклоняет лишние поля. Это симуляция, не доказательство владения картой. Сервер проверяет владельца, актуальность заказа и сумму из БД. Создаёт Payment, меняет статус PAID, уведомляет поставщика. При повторе тем же ключом и тем же заказом возвращает прежний результат до проверки устаревшей версии. Ключ другого заказа или второй платёж другим ключом – 409. После ответа клиент открывает `/orders/{id}` через replace, повторно загружает заказ и показывает "Оплачено". При потере ответа проверить статус и повторить с тем же ключом. Не показывать успешную оплату до подтверждения сервера.

### BR-08. Частичная доставка

Поставщик начинает PACKING после оплаты, затем одной командой ready отправляет массив непустых посылок. На каждую строку заказа сумма qty по посылкам ровно равна заказанному количеству. Ноль, превышение, недостача, чужие строки и повтор строки внутри посылки запрещены. Сервер создаёт PREPARED и открывает READY. После назначения курьер видит адреса и маршрутный лист, упорядоченный по сроку и номеру заказа. Точки забора предшествуют соответствующим адресам доставки. Открытие внешней карты по явному нажатию с кодированием адреса, без встроенного API. При отсутствии интернета адрес остаётся доступен текстом.

Курьер отмечает забор и прибытие отдельно по каждой посылке. Доставлять можно до забора всех остальных посылок. Поставщик не может отмечать приёмку. Организатор принимает каждую доставленную посылку или регистрирует SHORTAGE, DAMAGED либо REFUSED с комментарием. При ISSUE закупщик описывает внешнее урегулирование, посылка возвращается в DELIVERED для повторной проверки. Решение проблемы само по себе не подтверждает приёмку. Допускается новое замечание. Возвраты денег, претензии и отдельные заказы на замену не моделируются.

<a id="s10"></a>

## 10. Состояния и переходы

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> NEW: submit
  NEW --> COLLECTING: claim
  COLLECTING --> REVIEW: review
  REVIEW --> REWORK: reject
  REWORK --> REVIEW: review
  REWORK --> COLLECTING: invite
  REVIEW --> APPROVED: approve
  APPROVED --> REWORK: reopen
  APPROVED --> ORDERED: create orders
  ORDERED --> IN_DELIVERY: first pickup
  IN_DELIVERY --> PARTIAL: some accepted
  IN_DELIVERY --> COMPLETED: all accepted
  PARTIAL --> COMPLETED: all accepted
  COMPLETED --> ARCHIVED: archive
  CANCELLED --> ARCHIVED: archive
```

Отменить заявку с обязательной причиной может владелец из DRAFT, NEW, COLLECTING, REVIEW, REWORK, APPROVED, если заказов нет. При этом committed=0, новые ответы запрещены. Завершение автоматически после последней приёмки, архивирование вручную владельцем. Архив только для чтения. Статус мероприятия меняет владелец: PLANNING → ACTIVE → COMPLETED → ARCHIVED, также PLANNING или ACTIVE → CANCELLED → ARCHIVED. Закупки допустимы только в PLANNING и ACTIVE.

| Агрегат     | Событие                    | Результат                                                          |
| ----------- | -------------------------- | ------------------------------------------------------------------ |
| Приглашение | Ответ, отказ или срок      | SENT → ANSWERED, DECLINED или EXPIRED                              |
| Заказ       | Оплата, сборка, готовность | AWAITING_PAYMENT → PAID → PACKING → READY                          |
| Заказ       | Назначение                 | READY сохраняется, courierId заполнен, заказ исчезает из свободных |
| Посылка     | Действия курьера           | PREPARED → PICKED_UP → DELIVERED                                   |
| Посылка     | Проблема и решение         | DELIVERED → ISSUE → DELIVERED                                      |
| Посылка     | Приёмка                    | DELIVERED → ACCEPTED, время и пользователь обязательны             |

При каждом изменении пересчитать статусы в транзакции. Заказ ACCEPTED, если все его посылки приняты; иначе DELIVERED, если все прибыли, включая ISSUE и ACCEPTED; иначе IN_DELIVERY при любом заборе; иначе READY. Не применять правило ко множеству без посылок. Для заявки сначала проверить все заказы ACCEPTED и непустой набор заказов, затем хотя бы одну принятую посылку для PARTIAL, затем любой забор для IN_DELIVERY, иначе ORDERED. Нельзя закрыть заявку, когда второй заказ ещё не упакован. Неразрешённый переход – 409 INVALID_STATE. Универсального API для произвольной смены статуса нет.

<a id="s11"></a>

## 11. Серверные модули

| Модуль                   | Задачи                                                     |
| ------------------------ | ---------------------------------------------------------- |
| auth, users              | Регистрация, токены, роли, одобрение и блокировка          |
| events, requests         | Владелец, лимиты, черновики, раунды, импорт, комментарии   |
| catalog, suppliers       | Категории, единицы, товары и профили поставщиков           |
| offers, approvals        | Приглашения, ответы, сравнение, расчёт и снимки            |
| orders, payments         | Группировка по поставщику, проверка суммы, имитация оплаты |
| deliveries               | Комплектация, выбор заказа, маршрут, приёмка, проблемы     |
| documents, notifications | Выдача файлов по правам и центр уведомлений                |
| reports, audit           | Сводки, выгрузки и история без секретов                    |
| health, infrastructure   | Диагностика, Prisma, журналирование, почта, расписание     |

Шаблон модуля: `module.ts`, `controller.ts`, `dto/`, `commands/`, `queries/`, `handlers/`, `service.ts` при необходимости. Контроллеры не вычисляют стоимость. Команды не доверяют actorId из тела. Для общего поведения использовать ValidationPipe с whitelist и forbidNonWhitelisted, глобальные Guards, фильтр ошибок и сериализацию DTO через явно заданные поля. Подключать NestJS DI штатно, без самописной шины. Не дублировать проверки в нескольких обработчиках, вынести политики доступа и расчёты в тестируемые функции.

<a id="s12"></a>

## 12. REST API без версии в URL

Префикс `/api`. В таблицах он опущен. HTTPS для нелокальной среды, в локальной конфигурации единый origin через Nginx. Swagger UI `/api/docs`, JSON `/api/openapi.json`. Все операции, кроме явно открытых, требуют Bearer access token. Идентификаторы в путях – UUID. Время в ISO 8601. Данные JSON в camelCase. Имена полей совпадают с Prisma, если не переопределены. `?` обозначает необязательность, `[]` массив, `v` в таблицах означает обязательное поле `version` целым числом, не буквальное имя v. Для DELETE версия передаётся параметром `?version=...`. `rid` – ID заявки, `oid` – заказа. Вложенный ресурс проверять по родителю.

Ответ единственного ресурса `{"data":{...}}`. Для действий без ресурса `{"data":{"ok":true}}`. Создание – 201, чтение и команды – 200, удаление – 204 без тела, запрос восстановления – 202. Для списков:

```json
{ "data": [], "meta": { "page": 1, "pageSize": 20, "total": 0, "totalPages": 0 } }
```

Общие параметры списков: page от 1, pageSize от 1 до 100, по умолчанию 20, q до 100 символов, sort из разрешённых для ресурса полей, direction asc или desc. По умолчанию createdAt desc, id desc, для справочников name asc. Неизвестная сортировка – 400. Период from включительно, to исключительно. Фильтрация прав до подсчёта total. Списки в карточках, снимках и сравнении – массивы внутри data без отдельной пагинации. Файловые ответы не оборачиваются в JSON.

### DTO ответа

| Имя          | Поля                                                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User         | id, email, fullName, phone, role, status, verifiedAt, createdAt, version, supplier при наличии                                                                      |
| Auth         | accessToken, expiresIn, user:User. Refresh только в Set-Cookie                                                                                                      |
| Supplier     | id, name, pickupAddress, version. Для каталога выбора только id и name                                                                                              |
| Event        | id, organizerId, name, type, description, location, startAt, endAt, budget, committed, remaining, paid, status, version, createdAt, updatedAt                       |
| Request      | id, number, eventId, title, deadline, budgetLimit, note, purchaserId, status, round, revisionNo, committed, version, createdAt, updatedAt. Карточка добавляет items |
| Item         | id, productId, name, categoryId, unitId, details, quantity                                                                                                          |
| Invite       | id, requestId, supplierId, round, expiresAt, status, version, items, offers, supplyAt, delivery, terms                                                              |
| Offer        | id, itemId, price                                                                                                                                                   |
| Comparison   | requestId, version, items с массивом вариантов offerId, supplierId, name, price, subtotal, delivery, supplyAt, terms                                                |
| Revision     | id, requestId, number, snapshot, total, authorId, createdAt, decisions с kind, actorId, reason, createdAt                                                           |
| Order        | id, revisionId, requestId, supplierId, courierId, pickup, destination, delivery, total, status, version, paidAt, createdAt. Карточка добавляет lines и parcels      |
| OrderLine    | id, name, unitCode, quantity, price, subtotal                                                                                                                       |
| Parcel       | id, orderId, number, status, version, pickedAt, deliveredAt, acceptedAt, acceptedById, lines с orderLineId и quantity, issues                                       |
| Payment      | id, orderId, amount, paidAt, mode со значением SIMULATED                                                                                                            |
| QueueRequest | id, number, title, deadline, itemCount, version                                                                                                                     |
| QueueOrder   | id, pickup, destination, deadline, parcelCount, version. Никаких цен                                                                                                |
| Document     | id, requestId, orderId, authorId, name, kind, mime, size, createdAt                                                                                                 |
| Notification | id, type, text, path, readAt, createdAt                                                                                                                             |
| Audit        | id, actorId, entity, entityId, action, changes, createdAt, traceId                                                                                                  |

Для остальных справочников и комментариев использовать публичные скалярные поля соответствующей модели, кроме deletedAt. Опциональные отсутствующие поля ответа возвращать null. Для курьера из заказа убрать цены, суммы, оплату и коммерческие условия; вместо OrderLine отдавать только id, name, unitCode, quantity. Участники получают строго свои проекции. В Swagger задать независимые response DTO, перечисления, ограничения, operationId, примеры успешного ответа и ошибок для каждой операции.

### 12.1. Учётные записи

| Метод и путь                   | Ввод                                                                   | Результат и доступ                                       |
| ------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| POST /auth/register            | email, password, fullName, phone?, role, supplierName?, pickupAddress? | 201 id, status; открыто кроме ADMIN                      |
| POST /auth/verify              | token                                                                  | status; открыто                                          |
| POST /auth/resend              | email                                                                  | 202 ok; открыто                                          |
| POST /auth/login               | email, password                                                        | Auth; открыто                                            |
| POST /auth/refresh             | Cookie, пустое тело                                                    | Auth с ротацией                                          |
| POST /auth/logout              | Cookie, пустое тело                                                    | ok, отзыв и очистка cookie                               |
| POST /auth/forgot-password     | email                                                                  | 202 ok; открыто                                          |
| POST /auth/reset-password      | token, newPassword                                                     | ok, отзыв сессий; открыто                                |
| GET /users/me                  | нет                                                                    | User                                                     |
| PATCH /users/me                | v, fullName?, phone?                                                   | User; роль и email неизменяемы                           |
| POST /users/me/password        | currentPassword, newPassword                                           | ok, повторный вход                                       |
| GET /admin/users               | role?, status?, q?                                                     | список User, ADMIN                                       |
| GET /admin/users/{id}          | нет                                                                    | User, ADMIN                                              |
| POST /admin/users/{id}/approve | v                                                                      | User, ADMIN для PENDING                                  |
| POST /admin/users/{id}/reject  | v, reason                                                              | User, ADMIN для PENDING                                  |
| POST /admin/users/{id}/block   | v, reason                                                              | User, ADMIN для ACTIVE                                   |
| POST /admin/users/{id}/unblock | v                                                                      | User, ADMIN для BLOCKED                                  |
| POST /admin/admins             | fullName, email                                                        | 201 User, действующий ADMIN, письмо для установки пароля |
| GET /admin/audit               | entity?, entityId?, actorId?, from?, to?                               | список Audit, ADMIN                                      |

### 12.2. Мероприятия и справочники

| Метод и путь               | Ввод                                                       | Результат                              |
| -------------------------- | ---------------------------------------------------------- | -------------------------------------- |
| GET /events                | status?, from?, to?, q?                                    | список Event владельца                 |
| POST /events               | name, type, location, startAt, endAt, budget, description? | 201 Event                              |
| GET /events/{id}           | нет                                                        | Event владельца                        |
| PATCH /events/{id}         | v и изменяемые поля создания                               | Event                                  |
| DELETE /events/{id}        | version                                                    | 204, PLANNING без заявок               |
| POST /events/{id}/activate | v                                                          | Event                                  |
| POST /events/{id}/complete | v                                                          | Event                                  |
| POST /events/{id}/cancel   | v, reason                                                  | Event                                  |
| POST /events/{id}/archive  | v                                                          | Event                                  |
| GET /categories            | active?, q?                                                | список Category                        |
| POST /categories           | name                                                       | 201 Category, ADMIN                    |
| PATCH /categories/{id}     | v, name?, active?                                          | Category, ADMIN                        |
| GET /units                 | active?, q?                                                | список Unit                            |
| POST /units                | code, name, fractional                                     | 201 Unit, ADMIN                        |
| PATCH /units/{id}          | v, name?, active?                                          | Unit, ADMIN; код и дробность не менять |
| GET /products              | categoryId?, q?                                            | список Product                         |
| GET /products/{id}         | нет                                                        | Product                                |
| POST /products             | name, categoryId, unitId, details?                         | 201 Product, ADMIN или PURCHASER       |
| PATCH /products/{id}       | v и поля создания                                          | Product                                |
| DELETE /products/{id}      | version                                                    | 204, soft delete                       |
| GET /suppliers             | q?                                                         | список активных Supplier для закупщика |
| GET /suppliers/me          | нет                                                        | Supplier текущего поставщика           |
| PATCH /suppliers/me        | v, name?, pickupAddress?                                   | Supplier                               |

### 12.3. Заявки и строки

| Метод и путь                      | Ввод                                                                          | Результат                                                   |
| --------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| GET /requests                     | eventId?, status?, purchaserId?, from?, to?, q?                               | список Request в области доступа                            |
| GET /requests/free                | q?, from?, to?                                                                | список QueueRequest для закупщика                           |
| POST /requests                    | eventId, title, deadline, budgetLimit, note?                                  | 201 Request                                                 |
| GET /requests/{rid}               | нет                                                                           | Request с items                                             |
| PATCH /requests/{rid}             | v, title?, deadline?, budgetLimit?, note?                                     | Request, черновик                                           |
| DELETE /requests/{rid}            | version                                                                       | 204, только черновик                                        |
| POST /requests/{rid}/items        | v, productId либо name+categoryId+unitId, quantity, details?, allowDuplicate? | 201 обновлённая Request                                     |
| PATCH /requests/{rid}/items/{id}  | v заявки, изменённые поля строки                                              | Request                                                     |
| DELETE /requests/{rid}/items/{id} | version заявки                                                                | 204, обновить карточку                                      |
| POST /requests/{rid}/import       | multipart file, version, allowDuplicate?                                      | Request, весь CSV в одной транзакции                        |
| POST /requests/{rid}/submit       | v                                                                             | Request NEW                                                 |
| POST /requests/{rid}/claim        | v                                                                             | Request COLLECTING                                          |
| POST /requests/{rid}/next-round   | v, reason                                                                     | Request REWORK, round увеличен                              |
| POST /requests/{rid}/cancel       | v, reason                                                                     | Request CANCELLED                                           |
| POST /requests/{rid}/archive      | v                                                                             | Request ARCHIVED                                            |
| GET /requests/{rid}/comments      | page?, pageSize?                                                              | список Comment                                              |
| POST /requests/{rid}/comments     | text                                                                          | 201 Comment                                                 |
| GET /requests/{rid}/history       | page?, pageSize?                                                              | действия и смены статуса по заявке без технических секретов |

CSV UTF-8 c необязательным BOM, разделитель точка с запятой, заголовок `name;category;unitCode;quantity;details`. До 500 строк и 1 МиБ. Категорию искать по имени без регистра, единицу по коду. Допустить десятичную запятую или точку без разделителей тысяч. Ошибки включают номер строки и колонку. Пример:

```csv
name;category;unitCode;quantity;details
Стаканы;Посуда;шт;50;Бумажные
```

### 12.4. Предложения и согласование

| Метод и путь                       | Ввод                                                                            | Результат                                      |
| ---------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------- |
| POST /requests/{rid}/invitations   | v, supplierIds[], expiresAt                                                     | 201 requestVersion, invitations[]              |
| GET /requests/{rid}/invitations    | round?                                                                          | список Invite для закупщика                    |
| GET /invitations                   | status?                                                                         | свои Invite поставщика                         |
| GET /invitations/{id}              | нет                                                                             | свой Invite                                    |
| POST /invitations/{id}/respond     | v, lines с itemId и price, delivery, supplyAt, terms?                           | Invite ANSWERED                                |
| POST /invitations/{id}/decline     | v, reason?                                                                      | Invite DECLINED                                |
| GET /requests/{rid}/comparison     | нет                                                                             | Comparison                                     |
| POST /requests/{rid}/estimate      | offerIds[]                                                                      | расчёт snapshot без записи, total и превышения |
| POST /requests/{rid}/review        | v, offerIds[]                                                                   | 201 revision:Revision, request:Request         |
| GET /requests/{rid}/revisions      | нет                                                                             | список Revision                                |
| GET /requests/{rid}/revisions/{id} | нет                                                                             | Revision                                       |
| POST /requests/{rid}/approve       | v, revisionNo, eventVersion, confirmIncrease?, newEventBudget?, newBudgetLimit? | Request APPROVED                               |
| POST /requests/{rid}/reject        | v, revisionNo, reason                                                           | Request REWORK                                 |
| POST /requests/{rid}/reopen        | v, reason                                                                       | Request REWORK, резерв снят                    |
| POST /requests/{rid}/orders        | v, revisionNo                                                                   | 201 orders[], requestVersion; повтор 200       |

В `estimate` нет побочных эффектов, он обрабатывается QueryBus. До review ответ поставщика проверяет статус заявки под блокировкой. После review новые ответы запрещены до возврата в работу. Просроченный или закрытый раунд не оживлять фоновым заданием.

### 12.5. Заказы, оплата и доставка

| Метод и путь               | Ввод                                         | Результат                                           |
| -------------------------- | -------------------------------------------- | --------------------------------------------------- |
| GET /orders                | requestId?, status?, from?, to?              | список доступных Order                              |
| GET /orders/free           | q?                                           | список QueueOrder только для курьера                |
| GET /orders/{oid}          | нет                                          | Order по роли                                       |
| POST /orders/{oid}/pay     | v, заголовок Idempotency-Key                 | Payment и orderStatus                               |
| POST /orders/{oid}/pack    | v                                            | Order PACKING                                       |
| POST /orders/{oid}/ready   | v, parcels с lines из orderLineId и quantity | Order READY с посылками                             |
| POST /orders/{oid}/claim   | v                                            | Order с назначенным курьером                        |
| POST /orders/{oid}/release | v                                            | ok, снято назначение                                |
| GET /deliveries/route      | нет                                          | stops с orderId, parcelIds, kind, address, deadline |
| GET /orders/{oid}/parcels  | нет                                          | parcels[] в области доступа                         |
| GET /parcels/{id}          | нет                                          | Parcel                                              |
| POST /parcels/{id}/pickup  | v посылки                                    | Parcel PICKED_UP                                    |
| POST /parcels/{id}/deliver | v посылки                                    | Parcel DELIVERED                                    |
| POST /parcels/{id}/accept  | v посылки                                    | Parcel ACCEPTED                                     |
| POST /parcels/{id}/issues  | v посылки, kind, comment                     | 201 Parcel ISSUE                                    |
| POST /issues/{id}/resolve  | version посылки, resolution                  | Parcel DELIVERED                                    |

Пример запроса готовности для строки из пяти единиц:

```json
{
  "version": 3,
  "parcels": [
    { "lines": [{ "orderLineId": "fbd672de-fb6e-497b-8c37-0105527fc335", "quantity": "2.000" }] },
    { "lines": [{ "orderLineId": "fbd672de-fb6e-497b-8c37-0105527fc335", "quantity": "3.000" }] }
  ]
}
```

Пример учебной оплаты:

```http
POST /api/orders/adebd782-fb15-4837-8b64-15cf54a18809/pay
Content-Type: application/json
Authorization: Bearer <access-token>
Idempotency-Key: 13979c52-05f0-4770-a1ce-544ef0c607a1

{"version":1}
```

```json
{
  "data": {
    "payment": {
      "id": "5eb311fc-f901-48d3-90c7-f6605d99e095",
      "orderId": "adebd782-fb15-4837-8b64-15cf54a18809",
      "amount": "636.50",
      "paidAt": "2026-12-22T12:00:00Z",
      "mode": "SIMULATED"
    },
    "orderStatus": "PAID"
  }
}
```

### 12.6. Документы, уведомления и отчёты

| Метод и путь                   | Ввод                                                   | Результат                                                    |
| ------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------ |
| GET /requests/{rid}/documents  | orderId?, kind?                                        | список Document                                              |
| POST /requests/{rid}/documents | multipart file, kind, orderId?                         | 201 Document                                                 |
| GET /documents/{id}/download   | нет                                                    | поток файла, Content-Disposition attachment                  |
| DELETE /documents/{id}         | нет                                                    | 204 только автор до архивирования                            |
| GET /notifications             | unread?, page?, pageSize?                              | список Notification и meta.unreadCount                       |
| POST /notifications/{id}/read  | нет                                                    | Notification                                                 |
| POST /notifications/read-all   | нет                                                    | count                                                        |
| GET /dashboard                 | from?, to?, eventId?                                   | role, counters, tasks[], recent[], spending[] в области роли |
| GET /reports/requests          | from, to, eventId?, status?, purchaserId?, closedOnly? | строки отчёта, meta и totals                                 |
| GET /reports/requests/export   | те же фильтры, format=csv либо xlsx                    | поток всех разрешённых строк                                 |
| GET /health/live               | нет                                                    | status=ok, открыто локально                                  |
| GET /health/ready              | нет                                                    | status=ok либо 503 при недоступности БД или хранилища        |

В отчёте по одной строке на заявку: number, eventName, title, status, createdAt, deadline, organizerName, purchaserName, budgetLimit, committed, paid, remainingToPay, acceptedAt. Дата отбора – дата создания заявки. closedOnly включает COMPLETED и архивные с подтверждённой приёмкой, не отменённые. Сначала агрегировать платежи по заказам, затем по заявке, не умножать их при соединении с посылками. CSV – UTF-8 с BOM, разделитель точка с запятой. В XLSX суммы числовые с форматом двух десятичных знаков, пользовательские строки записывать как текст. В CSV нейтрализовать строки, начинающиеся после пробелов с `=`, `+`, `-`, `@`, табуляции или перевода строки. Итоги экрана и экспорта совпадают при одинаковых фильтрах.

<a id="s13"></a>

## 13. Регистрация, вход и сессии

1. Саморегистрация разрешена ORGANIZER, PURCHASER, SUPPLIER и COURIER. Для SUPPLIER требуются supplierName и pickupAddress. Поле role содержит ровно одно значение. Публичный выбор ADMIN запрещён.
2. Пользователь получает письмо в Mailpit. До проверки email состояние UNVERIFIED. Проверенный ORGANIZER становится ACTIVE без одобрения администратора. Все остальные публичные роли переходят PENDING. Только ADMIN может подтвердить или отклонить заявку. Ожидающий пользователь видит понятное сообщение при входе и не получает сессию.
3. Первый ADMIN создаётся только seed. Следующего может пригласить только действующий ADMIN. Приглашение уже содержит административное подтверждение; пароль устанавливается одноразовой ссылкой, email подтверждается этим действием. Не разрешать самостоятельное повышение прав, смену роли через профиль или блокировку последнего администратора.
4. Пароль от 12 до 128 символов, не обрезать пробелы, хранить только Argon2id с индивидуальной солью. Токены подтверждения действуют 24 часа, сброса – 30 минут. Одноразовые случайные значения, в БД только хеш, повторная выдача отменяет старые того же назначения. Ссылка ведёт на локальный клиент, токен передаётся во фрагменте и удаляется из адресной строки после считывания. Сброс не активирует заблокированные или ожидающие аккаунты. Для приглашённого ADMIN без установленного пароля использовать отдельную проверку приглашения в обработчике сброса, с аудируемым фактом создания администратором.
5. Вход возвращает JWT на 15 минут с sub, sid, role, exp, iss и aud. Проверять подпись, разрешённый алгоритм, срок, issuer, audience, действующую сессию и статус пользователя. Access хранится только в памяти клиента. Refresh – случайный непрозрачный токен на 7 дней, хеш в Session. Ротация атомарная, старый токен недействителен. При выходе, блокировке, смене или сбросе пароля отзывать соответствующие сессии.
6. Cookie refresh: HttpOnly, SameSite=Strict, Path=/api/auth, без Domain, Secure для HTTPS. Только при явном локальном HTTP на localhost разрешено Secure=false. Для refresh и logout проверять точный Origin и заголовок X-CSRF-Guard: 1, не разрешать сторонние origin с credentials. При перезагрузке клиента один refresh, затем GET /users/me. При одновременных 401 один запрос обновления, повтор оригинальных запросов не более одного раза.
7. Стандартный ответ forgot и resend не раскрывает существование email. Не раскрывать причину неверного пароля. Mailpit не доставляет письма в интернет. Проверка почты в этом стенде демонстрационная, все участники с доступом к интерфейсу Mailpit видят письма.

<a id="s14"></a>

## 14. Матрица доступа

О – организатор, З – закупщик, П – поставщик, К – курьер, А – администратор. Прочерк означает запрет. Все права проверяются на сервере для конкретного объекта.

| Действие                         | О        | З                     | П           | К                   | А      |
| -------------------------------- | -------- | --------------------- | ----------- | ------------------- | ------ |
| Профиль, уведомления             | свои     | свои                  | свои        | свои                | свои   |
| Управление пользователями, аудит | -        | -                     | -           | -                   | да     |
| Чтение каталога                  | да       | да                    | да          | -                   | да     |
| Ведение товаров                  | -        | да                    | -           | -                   | да     |
| Категории, единицы               | чтение   | чтение                | чтение      | -                   | запись |
| Мероприятия и черновики          | свои     | -                     | -           | -                   | -      |
| Свободные заявки и claim         | -        | да                    | -           | -                   | -      |
| Просмотр полной заявки           | свои     | назначенные           | -           | -                   | -      |
| Правка строк                     | черновик | разрешённая доработка | -           | -                   | -      |
| Выбор поставщиков, запрос цен    | -        | назначенные           | -           | -                   | -      |
| Ответ на приглашение             | -        | -                     | свои        | -                   | -      |
| Сравнение и история смет         | свои     | назначенные           | -           | -                   | -      |
| Отправка на согласование         | -        | назначенные           | -           | -                   | -      |
| Согласование, лимиты, оплата     | свои     | -                     | -           | -                   | -      |
| Оформление заказа                | -        | назначенные           | -           | -                   | -      |
| Просмотр заказов                 | свои     | назначенные           | свои        | назначенные без цен | -      |
| Упаковка и готовность            | -        | -                     | свои        | -                   | -      |
| Свободные заказы, claim          | -        | -                     | -           | да                  | -      |
| Забор и доставка                 | -        | -                     | -           | назначенные         | -      |
| Приёмка и открытие проблемы      | свои     | -                     | -           | -                   | -      |
| Фиксация урегулирования          | -        | назначенные           | -           | -                   | -      |
| Комментарии и история заявки     | свои     | назначенные           | -           | -                   | -      |
| Документы                        | свои     | назначенные           | свои заказы | -                   | -      |
| Отчёты и экспорт                 | свои     | назначенные           | -           | -                   | -      |
| Dashboard                        | свой     | свой                  | свой        | свой                | свой   |

Поставщик может загрузить и скачать только документы своего заказа, не общие файлы заявки. Запрос списка документов поставщиком требует orderId. Комментарии не общедоступны. Администратор не получает право оплатить, просмотреть чужие документы или утвердить закупку из-за своей роли. При блокировке пользователя с незавершёнными задачами показать предупреждение. Блокировка отзывает сессии и не меняет исторического автора. В MVP для возобновления закреплённых операций администратор снимает блокировку; перенос выполненных операций на другого автора не предусмотрен.

<a id="s15"></a>

## 15. Клиентская реализация

Упрощённый Feature-Sliced Design. Зависимости направлены app → pages → widgets → features → entities → shared. Пустые слои создавать не требуется. Общий fetch-клиент знает base URL, AbortSignal, refresh, формат ошибок и requestId. Суммы от сервера отображать с Intl для ru-RU, не использовать клиентский итог как источник принятия решения. Ролевые маршруты защищать на уровне роутера и API.

| Маршруты                                                      | Назначение                                                |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| /login, /register, /verify, /forgot-password, /reset-password | Вход, почта, ожидание подтверждения                       |
| /, /profile, /notifications                                   | Персональная сводка, настройки, уведомления               |
| /events, /events/:id                                          | Список и карточка мероприятия                             |
| /requests, /requests/free, /requests/:id                      | Реестр, очередь, позиции, история, комментарии, документы |
| /requests/:id/comparison, /requests/:id/review                | Выбор предложений, смета, решение                         |
| /products, /suppliers, /invitations, /invitations/:id         | Каталог, поставщики и ответы                              |
| /orders, /orders/free, /orders/:id, /orders/:id/pay           | Очередь, заказ, посылки и тестовая оплата                 |
| /deliveries, /deliveries/route                                | Назначенные заказы и маршрут                              |
| /reports, /admin/users, /admin/catalog, /admin/audit          | Отчёт и администрирование                                 |
| /403, /404, /500                                              | Статус ошибки и переход на главную                        |

Ключи TanStack Query включают пользователя и параметры фильтров. Сбрасывать кэш при выходе и смене аккаунта. Изменение статуса инвалидирует детали, очереди, сводку и уведомления. Не отмечать оплату и согласование оптимистически. При 409 сохранить введённые данные формы и предложить перечитать актуальную версию. Обновлять очереди и уведомления раз в 30 секунд только в активной вкладке; при возврате фокуса перечитывать устаревшее. Не стирать ввод фоновым обновлением. Запросы изменения состояния автоматически не повторять, кроме явно идемпотентной оплаты тем же ключом.

<a id="s16"></a>

## 16. Требования к интерфейсу

Спокойный стиль по мотивам Notion без копирования фирменных активов. Боковая навигация, заголовок, рабочая область, табличные реестры. Нейтральная палитра, приглушённый синий акцент, тонкие границы, минимум теней. Светлая и тёмная темы, по умолчанию системная. В localStorage допустима только несекретная настройка темы. Ролевое меню скрывает недоступные действия. Dashboard организатора показывает лимит, обязательства, оплату, остаток и ближайшие сроки. Закупщик видит свободные и взятые заявки; поставщик – запросы и готовящиеся заказы; курьер – очередь и маршрут; администратор – регистрации на проверке.

| Ширина       | Поведение                                                                        |
| ------------ | -------------------------------------------------------------------------------- |
| 320–767 px   | Меню в выдвижной панели, формы в один столбец, карточки посылок и крупные кнопки |
| 768–1023 px  | Сворачиваемое меню, адаптивные формы                                             |
| 1024–1439 px | Постоянная боковая панель и таблицы                                              |
| От 1440 px   | Больше места для сравнения и аналитики                                           |

Не допускать горизонтального скролла всей страницы. Широкая матрица цен может прокручиваться в собственном контейнере. Подписывать поля, показывать видимый фокус, статус текстом, возврат фокуса после модального окна, ошибки у полей. Основные операции доступны с клавиатуры. Предусмотреть загрузку, пустое состояние, отсутствие результатов, ошибку и повтор. Поддержать актуальные Chrome, Edge, Firefox и Safari, в том числе мобильные браузеры. Для разработки на localhost тестировать мобильные ширины через эмуляцию. Физический телефон не видит localhost компьютера.

<a id="s17"></a>

## 17. Файлы

Разрешить PDF, PNG, JPEG, CSV и XLSX до 10 МиБ на файл. Для импорта CSV действуют отдельные ограничения раздела 12. Запрещены исполняемые, HTML, SVG и файлы с макросами. Проверять размер в Nginx и Multer, тип по содержимому, сигнатуру и расширение, для CSV валидную кодировку, для XLSX структуру контейнера с ограничением распаковки. При сохранении присваивать случайный UUID, исходное имя только для отображения. Не строить путь из пользовательского имени. Файлы вне web-root в volume `/data/uploads`. Сначала временный файл, затем проверка, перемещение и запись метаданных. При сбое удалить временную или бесхозную копию. Скачивание через авторизованный endpoint с Content-Disposition attachment и nosniff. Soft delete немедленно прекращает выдачу. Не публиковать каталог через Nginx.

<a id="s18"></a>

## 18. Уведомления и журнал

| Событие                                     | Адресат                                      |
| ------------------------------------------- | -------------------------------------------- |
| Подтверждена почта привилегированной роли   | Действующие администраторы                   |
| Одобрение или отказ регистрации             | Заявитель, локальное письмо                  |
| Публикация, взятие заявки                   | Активные закупщики, затем организатор        |
| Приглашение и ответ                         | Поставщик, затем закупщик                    |
| Новая смета                                 | Организатор                                  |
| Утверждение, возврат, открытие новой версии | Закупщик                                     |
| Создание заказов                            | Организатор и соответствующие поставщики     |
| Оплата                                      | Поставщик и закупщик                         |
| Готовность                                  | Активные курьеры                             |
| Взятие заказа                               | Поставщик и закупщик                         |
| Доставка посылки                            | Организатор                                  |
| Проблема и урегулирование                   | Закупщик, затем организатор                  |
| Полная приёмка                              | Закупщик и поставщик соответствующего заказа |

Уведомления в приложении создаются вместе с изменением данных, ключ дедупликации включает событие, объект и версию. Ссылка только на доступный внутренний маршрут. AuditLog хранит время UTC, actorId или системное событие, объект, действие, traceId и разрешённые изменения статуса, версии или суммы. Отмечать входы и решения по ролям без секретов. Не хранить копии тела HTTP-запроса, содержимое файлов, пароль и данные оплаты. В истории заявки отображать только относящиеся к ней события в безопасной проекции.

<a id="s19"></a>

## 19. Расписание

- Каждую минуту помечать EXPIRED только SENT с прошедшим expiresAt. При ответе независимо проверять время на сервере.
- Раз в час уведомлять владельца и назначенного закупщика о сроке в ближайшие 24 часа и отдельно о просрочке незавершённой заявки. Учитывать изменённый deadline в dedupKey.
- Ежедневно удалять истёкшие технические токены и очищать временные загрузки старше суток. Не удалять бизнес-данные или файлы активных документов.

Один экземпляр backend. Фоновые операции идемпотентны, ошибки фиксируются без остановки сервера. Недоступность Mailpit не должна откатывать регистрацию; доступен повтор отправки. Данные писем не выводить в журнал.

<a id="s20"></a>

## 20. Единый формат ошибок

```json
{
  "error": {
    "code": "BUDGET_EXCEEDED",
    "message": "Согласуйте увеличение бюджета",
    "details": { "requiredEventBudget": "1036.50", "requiredRequestLimit": "936.50" },
    "traceId": "demo-001"
  }
}
```

| HTTP | Коды и правила клиента                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------- |
| 400  | VALIDATION_ERROR, INVALID_CSV, INVALID_QUANTITY. details.fields с путём, строкой CSV и причиной                |
| 401  | UNAUTHENTICATED, SESSION_EXPIRED. Одна попытка refresh, затем вход                                             |
| 403  | FORBIDDEN, EMAIL_UNVERIFIED, ACCOUNT_PENDING, ACCOUNT_BLOCKED. Объяснить доступное действие                    |
| 404  | NOT_FOUND. Также для чужого закрытого объекта, чтобы не раскрывать существование                               |
| 409  | VERSION_CONFLICT, ALREADY_CLAIMED, INVALID_STATE, DUPLICATE_ITEM, BUDGET_EXCEEDED, PAYMENT_EXISTS, EMAIL_TAKEN |
| 413  | FILE_TOO_LARGE                                                                                                 |
| 415  | UNSUPPORTED_MEDIA_TYPE                                                                                         |
| 422  | INCOMPLETE_OFFERS, ALLOCATION_MISMATCH, INVITE_EXPIRED, INVALID_TEST_PAYMENT                                   |
| 429  | RATE_LIMITED и Retry-After                                                                                     |
| 500  | INTERNAL_ERROR. Клиенту только сообщение и traceId                                                             |
| 503  | SERVICE_UNAVAILABLE при недоступном обязательном ресурсе                                                       |

Непредусмотренные поля оплаты отклонять 400 без отражения их содержимого. Не возвращать stack trace, SQL, приватные пути и конфигурацию. Клиент не показывает сырой текст внутреннего исключения.

<a id="s21"></a>

## 21. Ограничения безопасности

- По умолчанию доступ запрещён. Проверять роли, состояние и принадлежность в каждом запросе, включая экспорт и файлы. Состояние BLOCKED проверять даже при неистёкшем JWT.
- Для локального входа ограничить 10 попытками за минуту на сочетание IP и учётной записи, восстановление и повторное письмо – 3 за 15 минут. Для обычного API задать отдельный лимит, не мешающий polling.
- В Nginx и Helmet использовать ограничения загружаемых ресурсов с собственным origin. Swagger UI допускает отдельную локальную политику. Не отключать защиту всего сайта ради документации.
- Не подставлять ввод в сырой SQL. Только типизированные запросы Prisma или параметризованные выражения для блокировки. Не интерпретировать пользовательский текст как HTML.
- Исключить .env, uploads, дампы, токены и ключи из Git. В логах маскировать Authorization, Cookie, Set-Cookie и пароли. В клиентский bundle не включать серверные env. Никаких настоящих реквизитов, реальных персональных данных или реальных платежей на стенде.
- Публиковать только loopback-порты. Не выдавать локальный стенд за production. Перед внешней эксплуатацией потребуются отдельные решения по TLS, персональным данным, резервированию и настоящей доставке писем.

<a id="s22"></a>

## 22. Тестирование и критерии проверки

Vitest и React Testing Library для форм и компонентов, Jest для правил, Supertest с изолированной PostgreSQL для API, Playwright для пользовательских сценариев. Тестовые миграции не должны затрагивать демонстрационную БД. Порог покрытия не задан. Проверить контракты через Swagger и генерацию типов. Нагрузочный тест k6 дополнительный, не блокирует локальную демонстрацию.

| ID  | Проверка                                                             | Ожидаемый результат                                                                        |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| T01 | Чистый запуск и повтор seed                                          | Сервисы готовы, записи не дублируются                                                      |
| T02 | Проверить email организатора и поставщика                            | Первый ACTIVE, второй PENDING до решения ADMIN                                             |
| T03 | Передать ADMIN в публичной регистрации                               | Отказ, права не выданы                                                                     |
| T04 | Попытка открыть чужую заявку, документ или экспорт                   | 403 либо 404, чужих данных нет                                                             |
| T05 | Два закупщика одновременно берут NEW                                 | Один успех, один 409, в БД один исполнитель                                                |
| T06 | Строка с нулём, дробным шт или дублем                                | Невалидные не сохранены, дубль требует подтверждения                                       |
| T07 | CSV с одной ошибкой среди корректных строк                           | Импорт отменён целиком, указан номер строки                                                |
| T08 | Поставщик пытается прочитать чужой ответ                             | Нет доступа, в своём Invite не видит конкурентов                                           |
| T09 | Смета из BR-05                                                       | 936.50, доставка учтена по одному разу, остаток 63.50                                      |
| T10 | 0.125 кг по 10.04                                                    | Строка 1.26 по HALF_UP                                                                     |
| T11 | Отклонить без комментария, затем с причиной и новой версией          | Сначала отказ, затем REWORK, старая версия неизменна                                       |
| T12 | Два утверждения по одному бюджету одновременно                       | Нет скрытого перерасхода, конфликт либо явное повышение                                    |
| T13 | Правка утверждённых строк или повторное создание заказов             | Изменение запрещено, заказ на поставщика один                                              |
| T14 | Неверный номер, просроченный месяц, другая карта с правильной суммой | Запрос pay не отправляется                                                                 |
| T15 | Оплата разрешённым набором и повтор с тем же ключом                  | Одна Payment и переход к оплаченному заказу; в сети только version и технические заголовки |
| T16 | Передать лишнее поле в pay или оплатить чужой заказ                  | 400 либо отказ доступа, запись не создана                                                  |
| T17 | Разбить пять единиц на 2 и 2, затем 2 и 3                            | Сначала 422, затем ровно две посылки                                                       |
| T18 | Два курьера одновременно берут заказ                                 | Один назначен, один 409                                                                    |
| T19 | Принять одну из двух посылок, вторую отметить повреждённой           | PARTIAL, закрытие до решения и повторной приёмки невозможно                                |
| T20 | Первый заказ принят, второй ещё не упакован                          | Заявка не завершена                                                                        |
| T21 | Последняя приёмка и архивирование                                    | COMPLETED, затем ARCHIVED, видна история и фактическая оплата                              |
| T22 | Выйти, повторить refresh старым токеном, заблокировать пользователя  | Сессия недействительна                                                                     |
| T23 | Повторный проход фоновых задач                                       | Нет дубликатов уведомлений                                                                 |
| T24 | Экспорт CSV и XLSX по одному фильтру                                 | Совпадают суммы, нет формул из пользовательского текста                                    |
| T25 | Перезапуск Compose без удаления volumes                              | Данные и разрешённые документы доступны                                                    |
| T26 | Тёмная тема и основной сценарий курьера на 360 px                    | Читаемые статусы, нет прокрутки всей страницы по горизонтали                               |
| T27 | Загрузка неподдерживаемого типа или файла более 10 МиБ               | 415 или 413, лишние файлы не остаются                                                      |
| T28 | Ротация refresh, смена пароля и повторная ссылка сброса              | Новый токен действует, старые и одноразовая ссылка недействительны                         |

Проверить Chrome, Edge, Firefox и Safari на доступных устройствах, отдельно указать фактически проверенные браузеры. WebKit в Playwright не объявлять проверкой реального Safari. Учебные ориентиры из отчёта: создание подготовленной заявки до трёх минут, поиск до двух секунд при 50 одновременных запросах. Если измеряются, указать оборудование, объём данных и фактические результаты; не объявлять достигнутыми без запуска.

<a id="s23"></a>

## 23. Локальная инфраструктура и запуск

Предпосылки: Git, совместимая контейнерная среда с Docker Compose, работающий Linux container runtime под Windows, Linux или macOS. Нативный Node.js нужен только при работе вне контейнеров. Nginx отдаёт сборку SPA и проксирует `/api/` без потери префикса. Для навигации SPA использовать fallback index.html, но никогда для ошибок API. Внешние порты привязывать к 127.0.0.1. Рабочий адрес браузера всегда localhost, не смешивать hostname с IP при авторизации.

| Сервис   | Назначение и доступ                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------- |
| frontend | Многостадийная сборка из `../chetverochka-frontend`, Nginx с конфигом из backend, `127.0.0.1:8080:80`   |
| backend  | NestJS на `backend:3000`, только внутренняя сеть, volume uploads                                        |
| postgres | `postgres:5432` без публичного проброса, volume pgdata на фактическом каталоге данных выбранного образа |
| migrate  | Однократный `prisma migrate deploy` после готовности PostgreSQL                                         |
| seed     | Однократный идемпотентный seed после миграций, если DEMO_SEED=true                                      |
| mailpit  | SMTP `mailpit:1025` только внутри сети, UI `127.0.0.1:8025:8025`, без relay                             |

Порядок запуска: postgres healthy → migrate успешно → seed успешно → backend ready → frontend. Mailpit стартует параллельно с БД. Разделить liveness и readiness. Проверить что команда миграции доступна в соответствующем образе. При создании клиента Prisma в контейнере использовать совместимую сборочную ОС. Не монтировать нативные node_modules между разными ОС.

После клонирования обоих репозиториев рядом перейти в backend, один раз скопировать `.env.example` в `.env`, задать случайные секреты и тестовый пароль по README. README должен содержать способ генерации секретов для Windows и Unix. Основная команда запуска после настройки:

```sh
cd chetverochka-backend
docker compose up --build
```

- Приложение http://localhost:8080
- Swagger http://localhost:8080/api/docs
- OpenAPI http://localhost:8080/api/openapi.json
- Локальная почта http://localhost:8025
- Готовность http://localhost:8080/api/health/ready

Остановка `docker compose down` сохраняет данные. Удаление volumes уничтожает данные и не должно входить в обычный запуск или автоматическую диагностику. Для разработки допускается Vite с proxy `/api` и теми же правилами origin. Не требовать развёртывания GitHub Actions или внешнего сервера.

<a id="s24"></a>

## 24. Конфигурация

Пример для backend. Compose формирует согласованную DATABASE_URL из тех же параметров подключения. Если URL задаётся вручную, пароль кодировать как компонент URL. При пустых обязательных секретах запуск останавливается с названием переменной, не её значением.

```dotenv
NODE_ENV=development
APP_ORIGIN=http://localhost:8080
PORT=3000
POSTGRES_DB=chetverochka
POSTGRES_USER=chetverochka
POSTGRES_PASSWORD=
DATABASE_URL=
JWT_ACCESS_SECRET=
JWT_ISSUER=chetverochka-local
JWT_AUDIENCE=chetverochka-spa
ACCESS_TTL_SECONDS=900
REFRESH_TTL_SECONDS=604800
COOKIE_SECURE=false
SMTP_HOST=mailpit
SMTP_PORT=1025
MAIL_FROM=no-reply@chetverochka.test
UPLOAD_DIR=/data/uploads
MAX_UPLOAD_BYTES=10485760
DEMO_SEED=true
DEMO_PASSWORD=
LOG_LEVEL=info
```

Клиент:

```dotenv
VITE_API_BASE_URL=/api
VITE_POLL_INTERVAL_MS=30000
```

JWT_ACCESS_SECRET – минимум 32 случайных байта, не использовать тестовый пароль как секрет. DEMO_PASSWORD должен соответствовать правилам паролей. Отсутствие DATABASE_URL допустимо только при фактической сборке её Compose до запуска Prisma. В режиме разработки без Compose заполнить вручную. Файлы env с реальными значениями не коммитить.

<a id="s25"></a>

## 25. Демонстрационные данные

Seed использует стабильные идентификаторы и upsert по уникальным полям. Не сбрасывать существующие пароли, решения, версии и тестовые платежи на каждом перезапуске. Вставлять цельный демонстрационный набор только при отсутствии его маркера, например технического события SEED_V1 в AuditLog в той же транзакции. Для отдельной тестовой БД использовать независимый seed. Только вымышленные данные.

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

Для демо использовать заданный локально DEMO_PASSWORD с индивидуальным хешированием. Первые девять аккаунтов активны. Добавить категории Посуда, Декор, Напитки, единицы шт, кг, л, товары и два мероприятия с датами относительно первого запуска. Для демонстрации создать независимые согласованные примеры DRAFT, NEW, REVIEW, ORDERED с ожидающим оплаты заказом, READY с двумя посылками и COMPLETED с историей. Для каждого примера создать всю цепочку данных, а не только проставить статус. Один пример сравнения использует расчёт 936.50 из BR-05. Готовый заказ остаётся свободным для курьера. В README дать сценарий показа по ролям и адрес Mailpit.

<a id="s26"></a>

## 26. Порядок реализации

Каждый этап завершать проверкой описанного результата. Серверный контракт соответствующего сценария создаётся до связывания с интерфейсом. Параллельная работа допустима только при согласованном OpenAPI.

| Этап | Зависит от | Реализация                                     | Проверяемый результат                          |
| ---- | ---------- | ---------------------------------------------- | ---------------------------------------------- |
| 01   | Нет        | Два репозитория, TypeScript, pnpm              | Обе пустые сборки проходят                     |
| 02   | 01         | Compose, Postgres, Mailpit, Nginx              | Страница и health доступны                     |
| 03   | 02         | Prisma, SQL CHECK, миграции и минимальный seed | Чистая БД разворачивается повторяемо           |
| 04   | 03         | Общий API, ошибки, OpenAPI и типы              | Клиент компилируется по контракту              |
| 05   | 04         | Вход, проверка email, роли, администратор      | T02, T03, T22, T28                             |
| 06   | 05         | Навигация, профиль, темы, уведомления          | Разные роли видят нужные меню                  |
| 07   | 06         | Каталог и мероприятия                          | CRUD, ограничения владельца и дат              |
| 08   | 07         | Заявки, строки, CSV, claim                     | T04–T07                                        |
| 09   | 08         | Приглашения и ответы                           | T08 и срок ответа                              |
| 10   | 09         | Смета, сравнение и версии                      | T09–T11                                        |
| 11   | 10         | Согласование и группировка заказов             | T12–T13                                        |
| 12   | 11         | Только тестовая оплата                         | T14–T16                                        |
| 13   | 12         | Упаковка, очередь курьера, маршрут             | T17–T18                                        |
| 14   | 13         | Приёмка, проблемы, архив                       | T19–T21                                        |
| 15   | 14         | Файлы, аудит, расписание, отчёты               | T23, T24, T27                                  |
| 16   | 15         | Полный seed и проверка стенда                  | T01, T25, T26                                  |
| 17   | 16         | Сквозная демонстрация и README                 | Весь сценарий воспроизводится из чистого клона |

<a id="s27"></a>

## 27. Работа ИИ-агентов

Названия моделей указаны командой как рабочие роли. Архитектор – Claude Opus 5.5, исполнитель – DeepSeek Flash 4.1 1214. Приложение не вызывает эти модели и не хранит ключи к ним.

Архитектор читает спецификацию и состояние обоих репозиториев, проверяет предпосылки, разбивает очередной этап на небольшие задачи и проверяет результат. Исполнитель реализует одну задачу с тестами. Пример карточки задания:

```text
ID: ORDER-CLAIM
Основание: BR-03, разделы 10, 12.5, 14 и T18
Цель: один курьер получает свободный READY, второй получает 409
Разрешённая область: deliveries, связанные DTO, контракт, очередь клиента, тесты
Вход: orderId, version, пользователь из JWT
Запрещено: принимать courierId из тела и менять состояние оплаты
Проверки: два параллельных POST, один победитель, обновление очереди
Отчёт: файлы, команды, результаты, ограничения
```

1. Перед изменениями прочитать текущие исходники, миграции, lock-файлы, README и релевантные разделы спецификации. Не перезаписывать чужую работу.
2. Не менять стек, схему прав, денежные правила, контракты или состав MVP без явного решения архитектора и согласования значимого изменения с командой. При противоречии зафиксировать конкретный вопрос, не придумывать скрытое поведение.
3. Не добавлять дополнительные сервисы, платные API, фиктивные данные вместо реального сервера, заглушки или TODO вместо функций. Явное исключение – тестовая оплата и локальная почта. Демо-данные хранятся в PostgreSQL, а не в компонентах.
4. Применённые миграции не редактировать. Создавать новые. Никакого сброса базы, удаления volumes, секретов в Git или отключения проверок для прохождения сборки. Не использовать any как обход типизации.
5. При изменении API обновить OpenAPI, клиентский снимок и generated.ts. Проверить оба репозитория. При отсутствии доступа ко второму перечислить оставшиеся действия, не заявлять интеграцию завершённой.
6. В каждом репозитории организовать scripts `lint`, `typecheck`, `test`, `build`. Сервер также `test:integration`, `openapi:export`, `db:seed`. Клиент также `api:generate`, `test:e2e`. Запускать релевантные команды и сообщать фактические результаты. Если Docker или браузер недоступен, отдельно указать непроверенные пункты.
7. Архитектор принимает этап по тестам, API, изоляции ролей и проверяемому поведению, а не по количеству файлов. В конце задачи передавать следующему агенту список затронутых файлов обоих репозиториев, изменения контракта, миграции, команды и нерешённые вопросы.

<a id="s28"></a>

## 28. Критерии готовности

- Оба репозитория собираются с зафиксированными lock-файлами. В README есть установка, переменные, команда запуска, почта и данные демо-пользователей без секретов.
- Чистый стенд запускается через Compose после заполнения env. Повторный запуск сохраняет данные. SPA, Swagger, API, локальная почта и readiness доступны по указанным адресам.
- Prisma проходит validate и generate. Миграции созданы и реально применены на пустой PostgreSQL. Внешние ключи, ограничения и гонки назначения проверены интеграционными тестами.
- Организатор регистрируется без ручного одобрения после email. Все остальные публичные роли ждут администратора. Через публичный API нельзя получить ADMIN.
- Через пять кабинетов можно пройти процесс от создания мероприятия до согласования, тестовой оплаты, раздельной доставки и закрытия. Старые версии и решения сохраняются.
- Реквизиты тестовой карты не попадают в сеть, логи и хранилища. Повторный запрос не создаёт платёж повторно. Реальных списаний нет.
- Пользователи не видят чужие документы и коммерческие предложения. Выгрузки совпадают с данными интерфейса. Ошибки и пустые состояния отображаются на русском языке.
- Проверены обе темы и мобильный сценарий курьера. Пройдены lint, typecheck, сборки, модульные, интеграционные и сквозные проверки. Каждый T01–T28 имеет результат и доказательство либо явную отметку о блокировке. Непроверенные обязательные пункты не считать выполненными.

Статус этого файла – спецификация для реализации. Он не подтверждает наличие исходного кода, работающей инфраструктуры или пройденных тестов.
