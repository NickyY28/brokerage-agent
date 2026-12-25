FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NX_DAEMON=false NX_NO_CLOUD=true
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl && npm install -g pnpm@10.28.2
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma prisma
RUN pnpm install --frozen-lockfile
COPY nx.json tsconfig.json ./
COPY apps apps
COPY libs libs
RUN pnpm build
RUN mkdir tessdata && curl -fsSL https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata -o tessdata/eng.traineddata && echo '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2  tessdata/eng.traineddata' | sha256sum -c -
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/node_modules node_modules
COPY --from=builder /app/dist dist
COPY --from=builder /app/tessdata tessdata
COPY prisma prisma
COPY package.json ./
COPY raters raters
COPY results results
COPY sample-policies sample-policies
USER node
CMD ["node","dist/api.mjs"]
