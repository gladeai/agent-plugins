// The contract, Glade, the testing example and this adapter each name the
// others' versions and the one vendored contract archive. These tests hold
// those names to each other. `scripts/vendor-agent-plugins.ts`, at the
// repository root, is what writes most of them.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = new URL('../../../', import.meta.url)
const bytes = (path: string) => readFile(new URL(path, root))
const text = (path: string) => readFile(new URL(path, root), 'utf8')
const json = async (path: string) =>
  JSON.parse(await text(path)) as Record<string, any>
const digest = (
  algorithm: string,
  content: Uint8Array,
  encoding: 'hex' | 'base64',
) => createHash(algorithm).update(content).digest(encoding)

const vendor = 'vendor/agent-plugins'
const receipt = await json(`${vendor}/receipt.json`)
const contract = await json('packages/agent-plugins/package.json')
const adapter = await json('packages/agent-plugins-eve/package.json')
const archive: string = receipt.archive

test('the vendored archive is the contract version its receipt names', async () => {
  assert.deepEqual(
    (await readdir(new URL(vendor, root))).sort(),
    [archive, 'receipt.json'],
    'one archive is vendored',
  )
  const vendored = await bytes(`${vendor}/${archive}`)
  const sha256 = digest('sha256', vendored, 'hex')
  assert.equal(receipt.sha256, sha256)
  // The name carries the bytes, so a lockfile or a README that names the
  // archive names these bytes.
  assert.equal(
    archive,
    `gladeai-agent-plugins-${contract.version}-${sha256.slice(0, 12)}.tgz`,
  )
  assert.equal(receipt.package, `@gladeai/agent-plugins@${contract.version}`)
  const packed = JSON.parse(
    execFileSync(
      'tar',
      [
        '-xzOf',
        fileURLToPath(new URL(`${vendor}/${archive}`, root)),
        'package/package.json',
      ],
      { encoding: 'utf8' },
    ),
  ) as Record<string, unknown>
  assert.equal(packed.name, '@gladeai/agent-plugins')
  assert.equal(packed.version, contract.version)
})

test('Glade, the testing example and this adapter install that archive', async () => {
  const integrity = `sha512-${digest('sha512', await bytes(`${vendor}/${archive}`), 'base64')}`
  for (const [directory, toRoot, specifier] of [
    ['', '', async () => (await json('package.json')).dependencies],
    [
      'examples/testing-plugin/',
      '../../',
      async () =>
        (await json('examples/testing-plugin/package.json')).dependencies,
    ],
    [
      'packages/agent-plugins-eve/',
      '../../',
      async () =>
        /^overrides:\n  '@gladeai\/agent-plugins': (\S+)$/m.exec(
          await text('packages/agent-plugins-eve/pnpm-workspace.yaml'),
        )?.[1],
    ],
  ] as const) {
    const wanted = `file:${toRoot}${vendor}/${archive}`
    const asked = await specifier()
    assert.equal(
      typeof asked === 'string' ? asked : asked['@gladeai/agent-plugins'],
      wanted,
      `${directory}package.json or its override`,
    )
    // The lockfile pins the same file by the hash of its bytes, and no other.
    const lock = await text(`${directory}pnpm-lock.yaml`)
    assert.deepEqual(
      [...new Set(lock.match(/gladeai-agent-plugins-\d[\w.-]*\.tgz/g))],
      [archive],
      `${directory}pnpm-lock.yaml`,
    )
    assert.ok(
      lock.includes(
        `resolution: {integrity: ${integrity}, tarball: ${wanted}}`,
      ),
      `${directory}pnpm-lock.yaml locks the vendored archive's bytes`,
    )
  }
})

test('this adapter asks for exactly the contract and the eve it is built with', () => {
  assert.equal(
    adapter.dependencies['@gladeai/agent-plugins'],
    contract.version,
    'the contract, by its exact version',
  )
  assert.match(
    adapter.peerDependencies.eve,
    /^\d+\.\d+\.\d+$/,
    'one eve version',
  )
  assert.equal(adapter.peerDependencies.eve, adapter.devDependencies.eve)
})

test('the README installs the versions this checkout builds', async () => {
  const readme = await text('packages/agent-plugins-eve/README.md')
  const [, manifest] =
    /```jsonc\n\/\/ package\.json\n([^]*?)```\n/.exec(readme) ?? []
  const [, workspace] =
    /```yaml\n# pnpm-workspace\.yaml\n([^]*?)```\n/.exec(readme) ?? []
  assert.ok(manifest && workspace, 'the README shows an installation')
  const shown = (name: string) =>
    new RegExp(`^\\s*"${name}": "([^"]+)",?$`, 'm').exec(manifest)?.[1]
  assert.equal(
    shown('@gladeai/agent-plugins-eve'),
    `file:./vendor/gladeai-agent-plugins-eve-${adapter.version}.tgz`,
  )
  assert.equal(shown('eve'), adapter.peerDependencies.eve)
  assert.equal(shown('ai'), adapter.devDependencies.ai)
  assert.equal(
    workspace.trim(),
    `overrides:\n  '@gladeai/agent-plugins': file:./vendor/${archive}`,
  )
})
