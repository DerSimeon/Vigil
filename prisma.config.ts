import { defineConfig } from 'prisma/config'

try { process.loadEnvFile() } catch {} // .env is optional (absent in Docker)

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // generate doesn't need a real URL; migrate does.
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://unset' },
})
