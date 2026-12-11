// Which source files each packed archive is built from, with their hashes.
// `scripts/pack-archives.ts` records this beside the archives. Run on its own,
// it says whether the source still has those hashes:
//
//   node scripts/source-receipt.ts <archives directory>
//
// Exit code 0 means every archive's source is as it was when the archive was built.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { portableSourceReceipt } from '../../agent-plugins/scripts/source-receipt.ts'

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))
const adapter = 'packages/agent-plugins-eve'
const example = 'examples/testing-plugin'

/** What produces each archive: files, and directories taken whole. */
const inputs: Record<string, readonly string[]> = {
  '@gladeai/agent-plugins-eve': [
    `${adapter}/package.json`,
    `${adapter}/pnpm-lock.yaml`,
    `${adapter}/pnpm-workspace.yaml`,
    `${adapter}/README.md`,
    `${adapter}/LICENSE.private`,
    `${adapter}/tsconfig.json`,
    `${adapter}/extension/`,
  ],
  'testing-guidance@0.1.0': [
    `${example}/package.json`,
    `${example}/pnpm-lock.yaml`,
    `${example}/input.ts`,
    `${example}/plugin.ts`,
    `${example}/markdown.d.ts`,
    `${example}/testing.md`,
    `${example}/tsconfig.json`,
    `${example}/tsconfig.package.json`,
    `${example}/scripts/package.ts`,
    `${example}/scripts/build-package.ts`,
    `${example}/skills/`,
  ],
  'changelog-guidance@1.0.0': [
    `${adapter}/test/producers/changelog-guidance/`,
    `${adapter}/scripts/pack-archives.ts`,
    // It is built with the contract this package installs, and bundles it.
    `${adapter}/pnpm-lock.yaml`,
    `${adapter}/pnpm-workspace.yaml`,
  ],
}
inputs['testing-guidance@0.2.0'] = [
  ...inputs['testing-guidance@0.1.0']!,
  `${adapter}/test/producers/testing-guidance-0.2.0.patch`,
]

export interface SourceReceipt {
  /** SHA-256 over the sorted `path sha256` lines of `files`. */
  readonly digest: string
  readonly files: readonly { readonly path: string; readonly sha256: string }[]
}

const sha256 = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex')

/** The source receipt of the archive for `name`: `@scope/name` or `name@version`. */
export async function sourceReceipt(name: string): Promise<SourceReceipt> {
  if (name === '@gladeai/agent-plugins') return portableSourceReceipt()
  const listed = inputs[name]
  if (!listed) throw new Error(`No source inputs are declared for ${name}.`)
  const paths: string[] = []
  for (const input of listed) {
    if (!input.endsWith('/')) paths.push(input)
    else
      for (const entry of await readdir(join(repositoryRoot, input), {
        recursive: true,
        withFileTypes: true,
      }))
        if (entry.isFile())
          paths.push(
            join(entry.parentPath, entry.name)
              .slice(repositoryRoot.length)
              .replaceAll('\\', '/'),
          )
  }
  const files = await Promise.all(
    paths.sort().map(async (path) => ({
      path,
      sha256: sha256(await readFile(join(repositoryRoot, path))),
    })),
  )
  return {
    digest: sha256(
      files.map(({ path, sha256 }) => `${path} ${sha256}\n`).join(''),
    ),
    files,
  }
}

/** The key `sourceReceipt` knows a packed `name@version` by. */
export const sourceKey = (packageAndVersion: string): string =>
  packageAndVersion === '@gladeai/agent-plugins' || packageAndVersion in inputs
    ? packageAndVersion
    : packageAndVersion.replace(/@[^@]*$/, '')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const archives = process.argv[2]
  if (!archives)
    throw new Error(
      'Usage: node scripts/source-receipt.ts <archives directory>',
    )
  const recorded = JSON.parse(
    await readFile(join(resolve(archives), 'archives.json'), 'utf8'),
  ) as {
    archives: { package: string; sha256: string; source: SourceReceipt }[]
  }
  let changed = 0
  for (const archive of recorded.archives) {
    const now = await sourceReceipt(sourceKey(archive.package))
    const then = new Map(
      archive.source.files.map(({ path, sha256 }) => [path, sha256]),
    )
    const differing = [
      ...now.files.filter(({ path, sha256 }) => then.get(path) !== sha256),
      ...archive.source.files.filter(
        ({ path }) => !now.files.some((file) => file.path === path),
      ),
    ].map(({ path }) => path)
    if (differing.length > 0) changed += 1
    console.log(
      `${archive.package}: archive sha256:${archive.sha256}; source ${now.digest} ${
        differing.length === 0
          ? 'is as it was when the archive was built'
          : `has changed since: ${[...new Set(differing)].join(', ')}`
      }`,
    )
  }
  process.exit(changed === 0 ? 0 : 1)
}
