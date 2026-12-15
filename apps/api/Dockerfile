FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci --workspace=apps/api --include-workspace-root

COPY apps/api apps/api
RUN npm run build -w apps/api

FROM node:22-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv python3-pip \
  && rm -rf /var/lib/apt/lists/*

COPY apps/api/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt \
  && rm /tmp/requirements.txt

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci --omit=dev --workspace=apps/api --include-workspace-root

COPY --from=builder /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
COPY apps/api/scripts apps/api/scripts

RUN mkdir -p /app/apps/api/uploads

ENV PYTHON_BIN=/opt/venv/bin/python
ENV PORT=4000
ENV UPLOAD_DIR=/app/apps/api/uploads

WORKDIR /app/apps/api
EXPOSE 4000

CMD ["node", "dist/index.js"]
