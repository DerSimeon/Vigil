FROM oven/bun:1.4 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build \
 && bun build worker/index.ts --target bun --outfile .output/worker.mjs

FROM oven/bun:1.4-slim
WORKDIR /app
# ping monitor needs the ping binary (Docker grants NET_RAW by default)
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping && rm -rf /var/lib/apt/lists/*
# Prisma CLI only, for `migrate deploy` at startup. Same version as the lockfile.
COPY --from=build /app/node_modules/prisma/package.json /tmp/prisma.json
RUN echo '{}' > package.json && bun add "prisma@$(bun -e "console.log(require('/tmp/prisma.json').version)")"
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY --from=build /app/.output ./.output

ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD bun -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "bunx --bun prisma migrate deploy && exec bun .output/server/index.mjs"]
