import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Runs the real worker against a fake Vigil, then its --healthcheck mode against the same heartbeat file.
const worker = join(import.meta.dir, '..', 'worker', 'index.ts')
const cleanup: (() => void)[] = []
afterEach(() => { while (cleanup.length) cleanup.pop()!() })

async function run(status: number) {
  const dir = mkdtempSync(join(tmpdir(), 'vigil-health-'))
  const server = Bun.serve({ port: 0, fetch: () => status === 200 ? Response.json([]) : new Response('no', { status }) })
  const env = { ...process.env, VIGIL_URL: `http://localhost:${server.port}`, VIGIL_WORKER_TOKEN: 'vgw_test', VIGIL_WORKER_HEALTH_FILE: join(dir, 'health') }
  const proc = Bun.spawn(['bun', worker], { env, stdout: 'ignore', stderr: 'ignore' })
  cleanup.push(() => { proc.kill(); server.stop(true); rmSync(dir, { recursive: true, force: true }) })
  await Bun.sleep(1500) // first refresh happens at start
  const check = Bun.spawn(['bun', worker, '--healthcheck'], { env, stdout: 'pipe', stderr: 'pipe' })
  return { code: await check.exited, out: await new Response(check.stdout).text() + await new Response(check.stderr).text() }
}

test('healthy after reaching Vigil', async () => {
  expect((await run(200)).code).toBe(0)
}, 10_000)

test('unhealthy when Vigil rejects the worker', async () => {
  const r = await run(401)
  expect(r.code).toBe(1)
  expect(r.out).toContain('no successful contact with Vigil')
}, 10_000)
