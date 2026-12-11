import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { unavailableDefault } from './consumer/operator/unavailable-default.ts'

test('the default sandbox cannot use host Docker or install just-bash', async (t) => {
  const runtime = await mkdtemp(join(tmpdir(), 'unavailable-default-'))
  t.after(() => rm(runtime, { recursive: true, force: true }))
  const env = await unavailableDefault(runtime)
  const pnpm = spawnSync('pnpm', ['add', '-D', 'just-bash'], {
    env,
    encoding: 'utf8',
  })
  assert.equal(pnpm.status, 73)
  assert.match(pnpm.stderr, /qualification: pnpm installation disabled/)
  const docker = spawnSync(env.EVE_DOCKER_PATH, ['version'], { env })
  assert.equal(
    (docker.error as NodeJS.ErrnoException | undefined)?.code,
    'ENOENT',
  )
})
