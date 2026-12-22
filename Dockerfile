FROM node:24-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.30.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate

FROM base AS build
RUN pnpm build

FROM base AS tools
CMD ["pnpm", "prisma", "migrate", "deploy"]

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
RUN pnpm prune --prod \
  && mkdir -p /data/uploads \
  && chown -R node:node /app /data/uploads
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
