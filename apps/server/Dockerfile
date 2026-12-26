FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.2 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/domain/package.json packages/domain/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/genie-agent/package.json packages/genie-agent/package.json
COPY apps/server/package.json apps/server/package.json
RUN pnpm install --frozen-lockfile \
  --filter @twiggy/domain... \
  --filter @twiggy/mcp-server... \
  --filter @twiggy/genie-agent... \
  --filter @twiggy/server...

FROM deps AS build
COPY packages/domain packages/domain
COPY packages/mcp-server packages/mcp-server
COPY packages/genie-agent packages/genie-agent
COPY apps/server apps/server
COPY twiggy_genie_v1 twiggy_genie_v1
RUN pnpm --filter @twiggy/domain build \
  && pnpm --filter @twiggy/mcp-server build \
  && pnpm --filter @twiggy/genie-agent build \
  && pnpm --filter @twiggy/server build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/apps/server ./apps/server
COPY --from=build --chown=node:node /app/twiggy_genie_v1 ./twiggy_genie_v1
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "apps/server/dist/main.js"]
