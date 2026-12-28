# Multi-stage production Dockerfile for Draftcube (non-root Node 22)
FROM node:22-alpine AS build

WORKDIR /app

# Copy workspace manifests first for deterministic layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/draftcube-core/package.json ./packages/draftcube-core/
COPY packages/draftcube-app/package.json ./packages/draftcube-app/
COPY packages/draftcube-server/package.json ./packages/draftcube-server/
COPY packages/draftcube-mcp/package.json ./packages/draftcube-mcp/

RUN npm ci

# Copy monorepo sources and build core, web app, MCP server, and server
COPY packages ./packages

RUN npm run build --workspace=packages/draftcube-core \
  && npm run build --workspace=packages/draftcube-app \
  && npm run build --workspace=packages/draftcube-mcp \
  && npm run build --workspace=packages/draftcube-server \
  && npm prune --omit=dev

# Runtime image
FROM node:22-alpine AS runtime

WORKDIR /app

ARG INSTALL_ICON_PACKS=""
ARG ENABLE_PNG_EXPORT=false

ENV NODE_ENV=production \
  PORT=3000 \
  HOST=0.0.0.0 \
  DATA_DIR=/data \
  STATIC_DIR=/app/public \
  LOG_LEVEL=info

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/draftcube-core/package.json ./packages/draftcube-core/package.json
COPY --from=build /app/packages/draftcube-core/dist ./packages/draftcube-core/dist
COPY --from=build /app/packages/draftcube-mcp/package.json ./packages/draftcube-mcp/package.json
COPY --from=build /app/packages/draftcube-mcp/dist ./packages/draftcube-mcp/dist
COPY --from=build /app/packages/draftcube-server/package.json ./packages/draftcube-server/package.json
COPY --from=build /app/packages/draftcube-server/dist ./packages/draftcube-server/dist
COPY --from=build /app/packages/draftcube-app/build ./public
COPY scripts/install-icon-packs.mjs ./scripts/install-icon-packs.mjs

RUN mkdir -p /data && \
  if [ "$ENABLE_PNG_EXPORT" = "true" ]; then \
    apk add --no-cache fontconfig ttf-dejavu && \
    npm install --no-save --omit=dev sharp; \
  fi && \
  if [ -n "$INSTALL_ICON_PACKS" ]; then \
    INSTALL_ICON_PACKS="$INSTALL_ICON_PACKS" node scripts/install-icon-packs.mjs --data-dir /data; \
  fi && \
  chown -R node:node /app /data

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/draftcube-server/dist/main.js"]
