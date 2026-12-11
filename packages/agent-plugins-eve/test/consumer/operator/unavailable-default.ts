import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Keep eve's implicit default sandbox unavailable on hosts with Docker or pnpm. */
export async function unavailableDefault(runtime: string): Promise<{
  PATH: string
  EVE_DOCKER_PATH: string
}> {
  const bin = join(runtime, 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(
    join(bin, 'pnpm'),
    '#!/bin/sh\necho "qualification: pnpm installation disabled" >&2\nexit 73\n',
    { mode: 0o755 },
  )
  return {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    EVE_DOCKER_PATH: join(runtime, 'no-docker'),
  }
}
