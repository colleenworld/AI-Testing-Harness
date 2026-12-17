FROM node:24-alpine AS build

WORKDIR /workspace

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/llm-harness/package.json apps/harness/package.json
COPY packages/tsconfig/package.json packages/tsconfig/package.json
COPY packages/types/package.json packages/types/package.json

RUN pnpm install --frozen-lockfile

COPY apps/llm-harness apps/llm-harness
COPY packages packages

RUN pnpm --filter harness exec esbuild \
    src/server.ts \
    src/worker.ts \
    --bundle \
    --platform=node \
    --target=node24 \
    --format=cjs \
    --outdir=/output

FROM node:24-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S harness && adduser -S harness -G harness

COPY --from=build --chown=llm-harness:llm-harness /output/ ./

USER llm-harness
EXPOSE 3001

CMD [ "node", "server.js" ]
