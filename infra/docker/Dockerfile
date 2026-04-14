FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

# ── Dependency stage ─────────────────────────────────────────────────────────
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
COPY apps/cli/package.json ./apps/cli/
COPY packages/types/package.json ./packages/types/
COPY packages/parser/package.json ./packages/parser/
COPY packages/embeddings/package.json ./packages/embeddings/
COPY packages/similarity/package.json ./packages/similarity/
COPY packages/scanner/package.json ./packages/scanner/
COPY packages/reporter/package.json ./packages/reporter/
RUN pnpm install --frozen-lockfile

# ── Build stage ──────────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
RUN pnpm build

# ── Production stage ─────────────────────────────────────────────────────────
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/cli/dist ./apps/cli/dist
COPY --from=builder /app/packages ./packages

ENTRYPOINT ["node", "apps/cli/dist/index.js"]
CMD ["scan", "--help"]
