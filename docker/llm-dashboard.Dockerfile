FROM node:24-alpine AS dependencies

WORKDIR /workspace
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/llm-dashboard/package.json apps/llm-dashboard/package.json
COPY packages/tsconfig/package.json packages/tsconfig/package.json
COPY packages/types/package.json packages/types/package.json

RUN pnpm install --frozen-lockfile

FROM dependencies AS build

ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

COPY apps/llm-dashboard apps/llm-dashboard
COPY packages packages

RUN pnpm --filter dashboard build

FROM node:24-alpine AS runtime

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
WORKDIR /app

RUN addgroup -S dashboard && adduser -S dashboard -G dashboard

COPY --from=build --chown=llm-dashboard:llm-dashboard /workspace/apps/llm-dashboard/.next/standalone ./
COPY --from=build --chown=llm-dashboard:llm-dashboard /workspace/apps/llm-dashboard/.next/static ./apps/llm-dashboard/.next/static
COPY --from=build --chown=llm-dashboard:llm-dashboard /workspace/apps/llm-dashboard/public ./apps/llm-dashboard/public

USER llm-dashboard
EXPOSE 3000

CMD [ "node", "apps/llm-dashboard/server.js" ]
