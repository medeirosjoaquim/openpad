# OpenPad web app: API + realtime + static SPA. Has NO access to Docker.
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY web/package.json web/
COPY server/package.json server/
COPY executor/package.json executor/
RUN npm ci -w web -w server --ignore-scripts
COPY web web
RUN npm run build -w web

FROM node:24-alpine AS deps
WORKDIR /src
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
COPY executor/package.json executor/
RUN npm ci -w server --omit=dev --ignore-scripts

FROM node:24-alpine
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /opt/yarn* \
 && mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=deps /src/node_modules node_modules
COPY server/package.json server/package.json
COPY server/src server/src
COPY --from=build /src/web/dist web/dist
ENV NODE_ENV=production DATA_DIR=/data WEB_DIST=/app/web/dist PORT=8080
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/index.ts"]
