// `scripts/vendor-agent-plugins.ts`, at the repository root, vendors a
// qualified contract archive. These tests run that file in a stand-in checkout:
// a git repository with the files the command reads and writes, an archive
// packed with tar, and a `pnpm` that records how it was called.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { portableSourceReceipt } from '../../agent-plugins/scripts/source-receipt.ts'

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const sha256 = (content: Uint8Array | string) =>
  createHash('sha256').update(content).digest('hex')
const pinnedPnpm = '10.29.2'
const before = '0.1.0-alpha.7'
const next = '0.1.0-alpha.8'
const archiveNamed = (version: string, content: string) =>
  `gladeai-agent-plugins-${version}-${sha256(content).slice(0, 12)}.tgz`

/** A checkout that vendors the contract at `before`, committed. */
async function checkout(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'agent-plugins-vendoring-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const at = (...parts: string[]) => join(root, ...parts)
  const write = async (file: string, content: string) => {
    await mkdir(dirname(at(file)), { recursive: true })
    await writeFile(at(file), content)
  }
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
      { cwd: root, encoding: 'utf8' },
    )

  // The command and the module it shares with the archives' source receipts.
  for (const file of [
    'scripts/vendor-agent-plugins.ts',
    'packages/agent-plugins/scripts/source-receipt.ts',
  ]) {
    await mkdir(dirname(at(file)), { recursive: true })
    await copyFile(join(repository, file), at(file))
  }

  const vendored = archiveNamed(before, 'vendored')
  await write(`vendor/agent-plugins/${vendored}`, 'vendored')
  await write(
    'vendor/agent-plugins/receipt.json',
    json({
      package: `@gladeai/agent-plugins@${before}`,
      archive: vendored,
      sha256: sha256('vendored'),
      sourceRepository: 'https://example.com/glade',
    }),
  )
  const asFile = (toRoot: string) => ({
    '@gladeai/agent-plugins': `file:${toRoot}vendor/agent-plugins/${vendored}`,
  })
  await write(
    'package.json',
    json({ packageManager: `pnpm@${pinnedPnpm}`, dependencies: asFile('') }),
  )
  await write(
    'examples/testing-plugin/package.json',
    json({ dependencies: { ...asFile('../../'), zod: '4.3.6' } }),
  )
  const adapter = 'packages/agent-plugins-eve'
  await write(
    `${adapter}/package.json`,
    json({
      version: '0.1.0-alpha.0',
      dependencies: { '@gladeai/agent-plugins': before },
      peerDependencies: { eve: '1.1.0' },
    }),
  )
  await write(
    `${adapter}/pnpm-workspace.yaml`,
    `overrides:\n  '@gladeai/agent-plugins': file:../../vendor/agent-plugins/${vendored}\n`,
  )
  await write(
    `${adapter}/README.md`,
    `Install:\n\n  '@gladeai/agent-plugins': file:./vendor/${vendored}\n\nwith gladeai-agent-plugins-eve-0.1.0-alpha.0.tgz.\n`,
  )
  const contract = 'packages/agent-plugins'
  for (const [file, content] of [
    ['README.md', '# The contract\n'],
    ['LICENSE', 'MIT\n'],
    ['client.d.ts', 'export {}\n'],
    ['tsconfig.json', '{}\n'],
    ['tsconfig.build.json', '{}\n'],
    ['scripts/build.ts', 'export {}\n'],
    ['src/index.ts', 'export const one = 1\n'],
  ] as const)
    await write(`${contract}/${file}`, content)
  await write('.gitignore', 'artifacts/\n')

  /** Sets the contract's version, as an author does before qualifying. */
  const version = (value: string) =>
    write(
      `${contract}/package.json`,
      json({
        name: '@gladeai/agent-plugins',
        version: value,
        dependencies: { yaml: '2.9.1' },
        scripts: { qualify: 'node scripts/qualify.ts' },
      }),
    )
  await version(before)
  git('init', '--quiet')
  git('add', '--all')
  git('commit', '--quiet', '--message', 'vendor the contract')

  // A `pnpm` that says which version it is, records each call, and fails in
  // the directory it is told to.
  const calls = at('.git/pnpm-calls')
  await mkdir(at('.git/bin'))
  await writeFile(
    at('.git/bin/pnpm'),
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "$FAKE_PNPM_VERSION"; exit 0; fi
echo ".$(pwd -P | sed "s#^$(cd "$FAKE_ROOT" && pwd -P)##") $*" >> "$FAKE_PNPM_CALLS"
if [ -n "$FAKE_PNPM_FAILS_IN" ] && [ "$(pwd -P)" = "$(cd "$FAKE_ROOT/$FAKE_PNPM_FAILS_IN" && pwd -P)" ]; then
  echo "ERR_PNPM_FETCH: the registry did not answer" >&2
  exit 1
fi
`,
  )
  await chmod(at('.git/bin/pnpm'), 0o755)

  return {
    at,
    vendored,
    version,
    read: (file: string) => readFile(at(file), 'utf8'),
    append: (file: string, content: string) => appendFile(at(file), content),
    write,
    git,
    /**
     * What the package's own `pnpm qualify` leaves in artifacts/: the packed
     * archive and the record of its files. pnpm writes package.json again when
     * it packs, so the packed one is serialized differently here too.
     */
    async qualify(): Promise<string> {
      const stage = await mkdtemp(join(tmpdir(), 'agent-plugins-packed-'))
      t.after(() => rm(stage, { recursive: true, force: true }))
      const manifest = JSON.parse(
        await readFile(at(contract, 'package.json'), 'utf8'),
      ) as Record<string, unknown>
      const packed: [string, string | Buffer][] = [
        [
          'package.json',
          JSON.stringify(
            Object.fromEntries(Object.entries(manifest).reverse()),
          ),
        ],
      ]
      for (const file of ['README.md', 'LICENSE', 'src/index.ts'])
        packed.push([file, await readFile(at(contract, file))])
      for (const [file, content] of packed) {
        await mkdir(dirname(join(stage, 'package', file)), { recursive: true })
        await writeFile(join(stage, 'package', file), content)
      }
      await mkdir(at(contract, 'artifacts'), { recursive: true })
      const archive = at(contract, 'artifacts/packed.tgz')
      execFileSync('tar', ['-czf', archive, '-C', stage, 'package'])
      const digest = sha256(await readFile(archive))
      await writeFile(
        at(contract, 'artifacts/qualification.json'),
        json({
          package: `@gladeai/agent-plugins@${String(manifest.version)}`,
          archive: 'artifacts/packed.tgz',
          archiveSha256: digest,
          source: await portableSourceReceipt(at(contract)),
          files: packed.map(([path, content]) => ({
            path,
            sha256: sha256(content),
          })),
        }),
      )
      return `gladeai-agent-plugins-${String(manifest.version)}-${digest.slice(0, 12)}.tgz`
    },
    vendor(environment: Record<string, string> = {}) {
      return spawnSync(process.execPath, ['scripts/vendor-agent-plugins.ts'], {
        cwd: root,
        encoding: 'utf8',
        env: {
          PATH: `${at('.git/bin')}:${dirname(process.execPath)}:/usr/bin:/bin`,
          FAKE_ROOT: root,
          FAKE_PNPM_CALLS: calls,
          FAKE_PNPM_VERSION: pinnedPnpm,
          ...environment,
        },
      })
    },
    installs: () =>
      readFile(calls, 'utf8').then(
        (text) => text.trim().split('\n'),
        () => [] as string[],
      ),
    /** Every file outside .git, by the hash of its bytes. */
    async files(): Promise<Record<string, string>> {
      const entries = await readdir(root, {
        recursive: true,
        withFileTypes: true,
      })
      const listed: [string, string][] = []
      for (const entry of entries) {
        const path = join(entry.parentPath, entry.name).slice(root.length + 1)
        if (entry.isFile() && !path.startsWith('.git/'))
          listed.push([path, sha256(await readFile(at(path)))])
      }
      return Object.fromEntries(listed.sort())
    },
  }
}

const references = [
  'package.json',
  'examples/testing-plugin/package.json',
  'packages/agent-plugins-eve/pnpm-workspace.yaml',
  'packages/agent-plugins-eve/README.md',
]

/** What a finished run leaves: one archive, its receipt, and every reference to it. */
async function assertVendored(
  work: Awaited<ReturnType<typeof checkout>>,
  archive: string,
) {
  assert.deepEqual((await readdir(work.at('vendor/agent-plugins'))).sort(), [
    archive,
    'receipt.json',
  ])
  const receipt = JSON.parse(
    await work.read('vendor/agent-plugins/receipt.json'),
  ) as Record<string, string>
  assert.equal(receipt.package, `@gladeai/agent-plugins@${next}`)
  assert.equal(receipt.archive, archive)
  assert.equal(
    receipt.sha256,
    sha256(await readFile(work.at('vendor/agent-plugins', archive))),
  )
  for (const file of references) {
    const text = await work.read(file)
    assert.ok(text.includes(archive), `${file} names ${archive}`)
    assert.ok(!text.includes(work.vendored), `${file} names the earlier one`)
  }
  assert.equal(
    JSON.parse(await work.read('packages/agent-plugins-eve/package.json'))
      .dependencies['@gladeai/agent-plugins'],
    next,
  )
}

test('the qualified archive is vendored and every reference names it', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  const archive = await work.qualify()

  const run = work.vendor()
  assert.equal(run.status, 0, run.stderr)
  await assertVendored(work, archive)
  // The adapter's README names its own archive too, which is not this one.
  assert.match(
    await work.read('packages/agent-plugins-eve/README.md'),
    /with gladeai-agent-plugins-eve-0\.1\.0-alpha\.0\.tgz\./,
  )
  const receipt = JSON.parse(
    await work.read('vendor/agent-plugins/receipt.json'),
  ) as Record<string, string>
  assert.match(receipt.sourceDigest!, /^[0-9a-f]{64}$/)
  assert.equal(receipt.sourceCommit, work.git('rev-parse', 'HEAD').trim())
  assert.match(
    receipt.sourceState!,
    /^uncommitted changes to packages\/agent-plugins on branch \S+; /,
  )
  // Glade, the example and the adapter each lock it, as CI installs them.
  assert.deepEqual(await work.installs(), [
    '. install --no-frozen-lockfile --ignore-scripts',
    './examples/testing-plugin install --ignore-workspace --no-frozen-lockfile --ignore-scripts',
    './packages/agent-plugins-eve install --no-frozen-lockfile --ignore-scripts',
  ])
  assert.match(run.stdout, /give the adapter an unused version/)
})

test('a reference that does not name the vendored archive stops it before anything is written', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  await work.qualify()
  // One reference lost, one pointing somewhere else.
  await work.write('packages/agent-plugins-eve/README.md', 'Install it.\n')
  const elsewhere = archiveNamed(before, 'elsewhere')
  await work.write(
    'examples/testing-plugin/package.json',
    (await work.read('examples/testing-plugin/package.json')).replace(
      work.vendored,
      elsewhere,
    ),
  )
  const untouched = await work.files()

  const run = work.vendor()
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /Nothing was changed\./)
  assert.match(
    run.stderr,
    /- packages\/agent-plugins-eve\/README\.md names no vendored archive, not /,
  )
  assert.ok(
    run.stderr.includes(
      `- examples/testing-plugin/package.json names ${elsewhere}, not ${work.vendored}`,
    ),
    run.stderr,
  )
  assert.deepEqual(await work.files(), untouched)
  assert.deepEqual(await work.installs(), [])
})

test('an archive qualified from other source than is here now is not vendored', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  await work.qualify()

  const readme = 'packages/agent-plugins/README.md'
  const manifest = 'packages/agent-plugins/package.json'
  const qualified = { readme: await work.read(readme) }

  // A file edited after the archive was qualified.
  await work.append(readme, 'One more sentence.\n')
  let untouched = await work.files()
  let run = work.vendor()
  assert.notEqual(run.status, 0)
  assert.match(
    run.stderr,
    /artifacts\/packed\.tgz was qualified from other source than packages\/agent-plugins has now: README\.md differ/,
  )
  assert.deepEqual(await work.files(), untouched)

  // A manifest that now asks for something else.
  await work.write(
    manifest,
    (await work.read(manifest)).replace('"yaml": "2.9.1"', '"yaml": "2.9.2"'),
  )
  untouched = await work.files()
  run = work.vendor()
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /: package\.json, README\.md differ/)
  assert.deepEqual(await work.files(), untouched)
  assert.deepEqual(await work.installs(), [])

  // With the source as it was qualified, it goes through. The packed
  // package.json is written differently from the one here, and is the same.
  await work.write(readme, qualified.readme)
  await work.version(next)
  assert.equal(work.vendor().status, 0)
})

test('qualification binds the complete source inventory and build configuration', async (t) => {
  for (const [file, content] of [
    ['src/new.ts', 'export const added = true\n'],
    ['tsconfig.build.json', '{"compilerOptions":{"target":"ES2022"}}\n'],
    ['scripts/build.ts', 'throw new Error("changed build")\n'],
  ] as const)
    await t.test(file, async (t) => {
      const work = await checkout(t)
      await work.version(next)
      await work.qualify()
      await work.write(`packages/agent-plugins/${file}`, content)
      const untouched = await work.files()
      const run = work.vendor()
      assert.notEqual(run.status, 0)
      assert.match(run.stderr, /build sources changed since qualification/)
      assert.deepEqual(await work.files(), untouched)
      assert.deepEqual(await work.installs(), [])
    })
})

test('a failed install keeps the previous archive and its receipt, and a second run finishes', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  const archive = await work.qualify()
  const receipt = await work.read('vendor/agent-plugins/receipt.json')

  const failed = work.vendor({ FAKE_PNPM_FAILS_IN: 'examples/testing-plugin' })
  assert.notEqual(failed.status, 0)
  assert.ok(
    failed.stderr.includes(
      `failed in examples/testing-plugin, so this is not finished. The references name ${archive}; vendor/agent-plugins keeps ${work.vendored} and its receipt until every install has succeeded. Fix the cause and run this again`,
    ),
    failed.stderr,
  )
  assert.equal(failed.stdout.includes('vendored'), false)
  // Both archives are there, so a lockfile that names either still installs,
  // and the receipt still describes the one it described before.
  assert.deepEqual(
    (await readdir(work.at('vendor/agent-plugins'))).sort(),
    [archive, work.vendored, 'receipt.json'].sort(),
  )
  assert.equal(await work.read('vendor/agent-plugins/receipt.json'), receipt)
  assert.equal((await work.installs()).length, 2)

  const again = work.vendor()
  assert.equal(again.status, 0, again.stderr)
  await assertVendored(work, archive)
  assert.equal((await work.installs()).length, 5)
  // The second run still says what the first would have.
  assert.match(again.stdout, /give the adapter an unused version/)
})

test('a committed version keeps its archive; a candidate that is not committed can be replaced', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  const first = await work.qualify()
  assert.equal(work.vendor().status, 0)

  // Not committed: the package changes, is qualified again, and replaces it.
  await work.append('packages/agent-plugins/README.md', 'A correction.\n')
  const second = await work.qualify()
  assert.notEqual(second, first)
  const replaced = work.vendor()
  assert.equal(replaced.status, 0, replaced.stderr)
  await assertVendored(work, second)

  // Committed: the same version with other bytes is refused.
  work.git('add', '--all')
  work.git('commit', '--quiet', '--message', 'vendor the next version')
  await work.append('packages/agent-plugins/README.md', 'Another.\n')
  const third = await work.qualify()
  const untouched = await work.files()
  const refused = work.vendor()
  assert.notEqual(refused.status, 0)
  assert.ok(
    refused.stderr.includes(
      `@gladeai/agent-plugins@${next} is committed as ${second}, and the archive just qualified has other bytes`,
    ),
    refused.stderr,
  )
  assert.match(refused.stderr, /A committed version names one archive\./)
  assert.deepEqual(await work.files(), untouched)
  assert.notEqual(third, second)
})

test('the receipt says where the source was: committed, or uncommitted on a detached HEAD', async (t) => {
  const receipt = async (work: Awaited<ReturnType<typeof checkout>>) =>
    JSON.parse(await work.read('vendor/agent-plugins/receipt.json')) as Record<
      string,
      string
    >

  const detached = await checkout(t)
  detached.git('checkout', '--quiet', '--detach')
  await detached.version(next)
  await detached.qualify()
  assert.equal(detached.vendor().status, 0)
  assert.equal(
    (await receipt(detached)).sourceState,
    'uncommitted changes to packages/agent-plugins on a detached HEAD; sourceCommit is the commit they apply to',
  )

  // Source that is committed before it is vendored needs no such note.
  const committed = await checkout(t)
  await committed.version(next)
  committed.git('commit', '--quiet', '--all', '--message', 'the next version')
  await committed.qualify()
  assert.equal(committed.vendor().status, 0)
  const written = await receipt(committed)
  assert.equal(written.sourceState, undefined)
  assert.equal(written.sourceCommit, committed.git('rev-parse', 'HEAD').trim())
})

test('lockfiles are written by the pnpm the repository pins', async (t) => {
  const work = await checkout(t)
  await work.version(next)
  await work.qualify()
  const untouched = await work.files()

  const run = work.vendor({ FAKE_PNPM_VERSION: '10.26.2' })
  assert.notEqual(run.status, 0)
  assert.match(
    run.stderr,
    /- pnpm 10\.26\.2 runs in packages\/agent-plugins-eve, and this repository pins pnpm 10\.29\.2/,
  )
  assert.deepEqual(await work.files(), untouched)
  assert.deepEqual(await work.installs(), [])
})
