// Source inputs used to build the portable package. Capture this before a
// qualification, then compare it before publishing or consuming its receipt.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface SourceReceipt {
  readonly digest: string
  readonly files: readonly { readonly path: string; readonly sha256: string }[]
}

const sha256 = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex')

export async function portableSourceReceipt(
  packageRoot = fileURLToPath(new URL('..', import.meta.url)),
): Promise<SourceReceipt> {
  const paths = [
    'package.json',
    'README.md',
    'LICENSE',
    'client.d.ts',
    'tsconfig.json',
    'tsconfig.build.json',
  ]
  // Enumerate whole trees so a newly added source or build helper invalidates
  // an earlier qualification just as an edit or removal does.
  for (const directory of ['src', 'scripts'])
    for (const entry of await readdir(join(packageRoot, directory), {
      recursive: true,
      withFileTypes: true,
    }))
      if (entry.isFile())
        paths.push(relative(packageRoot, join(entry.parentPath, entry.name)))
  const files = await Promise.all(
    paths.sort().map(async (path) => ({
      path: `packages/agent-plugins/${path.replaceAll('\\', '/')}`,
      sha256: sha256(await readFile(join(packageRoot, path))),
    })),
  )
  return {
    digest: sha256(
      files.map(({ path, sha256 }) => `${path} ${sha256}\n`).join(''),
    ),
    files,
  }
}
