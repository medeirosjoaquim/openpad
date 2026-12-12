# OpenPad executor: the only component that talks to Docker. Lives on an internal-only network.
FROM node:24-alpine AS deps
WORKDIR /src
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
COPY executor/package.json executor/
RUN npm ci -w executor --omit=dev --ignore-scripts

FROM node:24-alpine
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /opt/yarn*
WORKDIR /app
COPY --from=deps /src/node_modules node_modules
COPY executor/package.json executor/package.json
COPY executor/src executor/src
ENV NODE_ENV=production EXECUTOR_PORT=7070
USER node
EXPOSE 7070
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:7070/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "executor/src/index.ts"]
