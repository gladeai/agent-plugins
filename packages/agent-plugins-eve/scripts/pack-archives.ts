// Builds and packs everything a clean eve consumer installs, and audits each
// archive: this adapter, the portable contract it depends on, and three real
// producers. Nothing here is a stand-in; each producer is built by the installed
// artifact builder from authored source.
//
//   node scripts/pack-archives.ts <new archives directory>
//
// - @gladeai/agent-plugins: the archive Glade vendors, which must equal a fresh
//   build and pack of packages/agent-plugins.
// - @gladeai/agent-plugins-eve: `eve extension build`, then `pnpm pack`.
// - testing-guidance 0.1.0: examples/testing-plugin, through its `build:package`.
// - testing-guidance 0.2.0: the same example with the committed patch that
//   changes its input shape, built the same way.
// - changelog-guidance 1.0.0: test/producers/changelog-guidance, which takes no
//   input.
//
// Writes the archives and archives.json, which records each archive's hash, its
// files' hashes and the hashes of the source files it was built from. Requires
// pnpm, tar and patch.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAgentPluginArtifact } from '@gladeai/agent-plugins/build'
import { importSpecifiers } from '../../agent-plugins/scripts/import-specifiers.ts'
import { sourceKey, sourceReceipt } from './source-receipt.ts'
import { assertSamePackageContents } from './archive-content.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repositoryRoot = resolve(packageRoot, '../..')
const example = join(repositoryRoot, 'examples/testing-plugin')
const destination = process.argv[2]
if (!destination)
  throw new Error(
    'Usage: node scripts/pack-archives.ts <new archives directory>',
  )
const archives = resolve(destination)
await mkdir(archives)

// Tool configuration inherited from a parent `pnpm run` must not shape a build.
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(npm_|pnpm_)/i.test(key)),
  ),
  EVE_TELEMETRY_DISABLED: '1',
}
function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8' })
}
const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')
const readJson = async (path: string) =>
  JSON.parse(await readFile(path, 'utf8')) as Record<string, any>
const fromPackage = createRequire(join(packageRoot, 'package.json'))

// Capture inputs before any build. Every archive below uses this inventory;
// a source edit during packing prevents publication of archives.json.
const sources = new Map(
  await Promise.all(
    [
      '@gladeai/agent-plugins',
      '@gladeai/agent-plugins-eve',
      'testing-guidance@0.1.0',
      'testing-guidance@0.2.0',
      'changelog-guidance@1.0.0',
    ].map(async (key) => [key, await sourceReceipt(key)] as const),
  ),
)

const work = await realpath(
  await mkdtemp(join(tmpdir(), 'agent-plugins-eve-pack-')),
)
const packed: Record<string, unknown>[] = []
const cleanup = [work]
try {
  // --- The portable contract ------------------------------------------------

  const receipt = await readJson(
    join(repositoryRoot, 'vendor/agent-plugins/receipt.json'),
  )
  assert.equal(
    receipt.sourceDigest,
    sources.get('@gladeai/agent-plugins')!.digest,
    'portable source differs from its qualified vendored receipt; qualify and vendor it again before packing',
  )
  const contractArchive = join(
    repositoryRoot,
    'vendor/agent-plugins',
    receipt.archive,
  )
  assert.equal(
    sha256(await readFile(contractArchive)),
    receipt.sha256,
    'the vendored contract archive is the one its receipt names',
  )
  const contractVersion = String(receipt.package).split('@').at(-1)!
  // The vendored archive is this checkout's contract source, built and packed.
  const contractRoot = join(repositoryRoot, 'packages/agent-plugins')
  const freshPack = join(work, 'contract')
  await mkdir(freshPack)
  run(process.execPath, ['scripts/build.ts'], contractRoot)
  run('pnpm', ['pack', '--pack-destination', freshPack], contractRoot)
  const [fresh, ...others] = await readdir(freshPack)
  assert.ok(fresh && others.length === 0, 'the contract packs to one archive')
  assertSamePackageContents(
    await readFile(contractArchive),
    await readFile(join(freshPack, fresh)),
  )
  await copyFile(contractArchive, join(archives, receipt.archive))
  packed.push(
    await audit(receipt.archive, {
      name: '@gladeai/agent-plugins',
      version: contractVersion,
      private: false,
      license: 'MIT',
      // Inventory and imports of this archive are audited where it is built:
      // `pnpm --filter @gladeai/agent-plugins qualify`.
      files: null,
      dependencies: { '@standard-schema/spec': '1.1.0', yaml: '2.9.1' },
      peerDependencies: { esbuild: '>=0.24.0' },
      imports: () => true,
    }),
  )

  // --- This adapter ---------------------------------------------------------

  run('pnpm', ['build'], packageRoot)
  const adapter = await readJson(join(packageRoot, 'package.json'))
  // The peer range is the one eve version this adapter is built and run with.
  const eveVersion: string = (
    await readJson(fromPackage.resolve('eve/package.json'))
  ).version
  assert.equal(adapter.devDependencies.eve, eveVersion, 'eve is pinned exactly')
  assert.equal(
    (await readJson(join(packageRoot, 'dist/extension/_manifest.json')))
      .builtWithEve,
    eveVersion,
    'the extension was built with the pinned eve',
  )
  const modules = [
    'extension',
    'hooks/prepare',
    'instructions/plugin',
    'lib/input',
    'lib/prepare',
    'lib/prepared-snapshot',
    'lib/turn',
    'lib/types',
    'skills/plugin',
  ]
  packed.push(
    await audit(await pack(packageRoot), {
      name: '@gladeai/agent-plugins-eve',
      version: adapter.version,
      files: [
        'LICENSE.private',
        'README.md',
        'package.json',
        'dist/index.d.ts',
        'dist/index.mjs',
        'dist/tools/index.d.ts',
        'dist/tools/index.mjs',
        'dist/extension/_manifest.json',
        ...modules.flatMap((module) => [
          `dist/extension/${module}.d.ts`,
          `dist/extension/${module}.mjs`,
        ]),
      ],
      // The mount factory, eve's tools entry, and the public types.
      exports: {
        '.': { types: './dist/index.d.ts', default: './dist/index.mjs' },
        './tools': {
          types: './dist/tools/index.d.ts',
          default: './dist/tools/index.mjs',
        },
        './types': {
          types: './dist/extension/lib/types.d.ts',
          default: './dist/extension/lib/types.mjs',
        },
      },
      // The contract is the adapter's one dependency. eve is the agent's.
      dependencies: { '@gladeai/agent-plugins': contractVersion },
      peerDependencies: { eve: eveVersion },
      imports: (specifier) =>
        /^(?:node:[a-z/]+|eve\/[a-z]+|@gladeai\/agent-plugins)$/.test(
          specifier,
        ),
    }),
  )

  // --- The producers --------------------------------------------------------

  const producerFiles = (withInput: boolean) => [
    'package.json',
    'dist/artifact.d.mts',
    'dist/artifact.mjs',
    'dist/plugin.d.ts',
    ...(withInput ? ['dist/input.d.ts', 'dist/input.js'] : []),
  ]
  const producerImports = (path: string, specifier: string) =>
    path === 'dist/artifact.mjs'
      ? specifier.startsWith('node:')
      : path === 'dist/input.js'
        ? specifier === 'zod'
        : /^(?:zod|@gladeai\/agent-plugins)$/.test(specifier)

  // The example as it is.
  const first = join(work, 'testing-guidance-0.1.0')
  run(process.execPath, ['scripts/build-package.ts', first], example)

  // The example with a changed input shape: its source and the patch, built by
  // the same script. The copy sits inside the example so that it resolves the
  // example's installed dependencies as the example does.
  const nextSource = await mkdtemp(join(example, '.package-next-'))
  cleanup.push(nextSource)
  for (const entry of await readdir(example))
    if (!/^(?:node_modules|native|package|\.package-.*)$/.test(entry))
      await cp(join(example, entry), join(nextSource, entry), {
        recursive: true,
      })
  run(
    'patch',
    [
      '-p1',
      '--input',
      join(packageRoot, 'test/producers/testing-guidance-0.2.0.patch'),
    ],
    nextSource,
  )
  const next = join(work, 'testing-guidance-0.2.0')
  run(process.execPath, ['scripts/build-package.ts', next], nextSource)

  for (const [directory, version] of [
    [first, '0.1.0'],
    [next, '0.2.0'],
  ] as const)
    packed.push(
      await audit(await pack(directory), {
        name: 'testing-guidance',
        version,
        files: producerFiles(true),
        dependencies: {
          '@gladeai/agent-plugins': contractVersion,
          zod: '4.3.6',
        },
        peerDependencies: undefined,
        // plugin.ts imports its package.json for the name and version, so the
        // artifact carries that manifest, with this checkout's specifiers.
        embeddedManifest: outsideSpecifiers(
          await readJson(join(example, 'package.json')),
        ),
        imports: (specifier, path) => producerImports(path, specifier),
      }),
    )

  // The plugin without input.
  const changelog = join(work, 'changelog-guidance-1.0.0')
  await buildChangelogPackage(changelog)
  packed.push(
    await audit(await pack(changelog), {
      name: 'changelog-guidance',
      version: '1.0.0',
      files: producerFiles(false),
      dependencies: { '@gladeai/agent-plugins': contractVersion },
      peerDependencies: undefined,
      imports: (specifier, path) => producerImports(path, specifier),
    }),
  )

  for (const [key, source] of sources)
    assert.deepEqual(
      await sourceReceipt(key),
      source,
      `${key} source changed during packing; pack again`,
    )
  await writeFile(
    join(archives, 'archives.json'),
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        node: process.version,
        pnpm: run('pnpm', ['--version'], packageRoot).trim(),
        eve: (await readJson(fromPackage.resolve('eve/package.json'))).version,
        contractEqualsFreshPack: true,
        archives: packed,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(
    packed.map((entry) => `${entry.archive} sha256:${entry.sha256}`).join('\n'),
  )
} finally {
  for (const directory of cleanup)
    await rm(directory, { recursive: true, force: true })
}

/** The dependency specifiers of a manifest that name something outside the package. */
function outsideSpecifiers(manifest: Record<string, any>): string[] {
  return ['dependencies', 'devDependencies', 'optionalDependencies']
    .flatMap((group) => Object.values<string>(manifest[group] ?? {}))
    .filter((specifier) => /^(?:file|link|workspace):/.test(specifier))
}

/** Packs a package directory into the archives directory and returns the archive's name. */
async function pack(directory: string): Promise<string> {
  const before = new Set(await readdir(archives))
  run('pnpm', ['pack', '--pack-destination', archives], directory)
  const [archive, ...extra] = (await readdir(archives)).filter(
    (name) => name.endsWith('.tgz') && !before.has(name),
  )
  assert.ok(
    archive && extra.length === 0,
    `expected one archive from ${directory}`,
  )
  return archive
}

/**
 * A package for the plugin that takes no input, in the same shape as the testing
 * example's: the artifact, its declarations and the plugin declarations they read.
 */
async function buildChangelogPackage(target: string): Promise<void> {
  const root = join(packageRoot, 'test/producers/changelog-guidance')
  const source = await readJson(join(root, 'package.json'))
  const dist = join(target, 'dist')
  run(
    process.execPath,
    [fromPackage.resolve('typescript/bin/tsc'), '-p', root, '--outDir', dist],
    packageRoot,
  )
  await buildAgentPluginArtifact({
    module: join(root, 'plugin.ts'),
    exportName: 'changelogGuidance',
    outfile: join(dist, 'artifact.mjs'),
    declarations: { module: './plugin.js' },
  })
  await writeFile(
    join(target, 'package.json'),
    JSON.stringify(
      {
        ...source,
        exports: {
          './artifact': {
            types: './dist/artifact.d.mts',
            default: './dist/artifact.mjs',
          },
        },
        files: ['dist'],
        dependencies: {
          '@gladeai/agent-plugins': (
            await readJson(
              fromPackage.resolve('@gladeai/agent-plugins/package.json'),
            )
          ).version,
        },
      },
      null,
      2,
    ) + '\n',
  )
}

/**
 * Unpacks an archive and checks what a consumer will receive: the file
 * inventory, the manifest, that nothing names where it was built, and that each
 * module imports only what the package declares.
 */
async function audit(
  archive: string,
  expected: {
    name: string
    version: string
    private?: boolean
    license?: string
    /** Every file in the archive, or null when its own package audits that. */
    files: string[] | null
    /** The exact `exports`, when this script owns the package's shape. */
    exports?: Record<string, unknown>
    dependencies: Record<string, string>
    peerDependencies: Record<string, string> | undefined
    /**
     * Dependency specifiers the artifact carries as data, because its plugin
     * imports its own source `package.json`. Nothing resolves them.
     */
    embeddedManifest?: string[]
    imports: (specifier: string, path: string) => boolean
  },
): Promise<Record<string, unknown>> {
  const bytes = await readFile(join(archives, archive))
  const listed = run('tar', ['-tzf', join(archives, archive)], archives)
    .split('\n')
    .filter(Boolean)
    .map((entry) => entry.replace(/^package\//, ''))
    .sort()
  if (expected.files)
    assert.deepEqual(listed, [...expected.files].sort(), `${archive} inventory`)
  const unpacked = join(work, `unpacked-${archive}`)
  await mkdir(unpacked)
  run('tar', ['-xzf', join(archives, archive), '-C', unpacked], archives)
  const root = join(unpacked, 'package')

  const manifest = await readJson(join(root, 'package.json'))
  assert.equal(manifest.name, expected.name, archive)
  assert.equal(manifest.version, expected.version, archive)
  if (expected.private === false) {
    assert.equal(manifest.private, undefined, `${archive} is public`)
    assert.deepEqual(
      manifest.publishConfig,
      { access: 'public' },
      `${archive} publishConfig`,
    )
    if (expected.license) {
      assert.equal(manifest.license, expected.license, `${archive} license`)
    }
  } else {
    assert.equal(manifest.private, true, `${archive} stays private`)
  }
  assert.equal(manifest.type, 'module', archive)
  assert.deepEqual(
    manifest.dependencies,
    expected.dependencies,
    `${archive} dependencies`,
  )
  assert.deepEqual(
    manifest.peerDependencies,
    expected.peerDependencies,
    `${archive} peers`,
  )
  assert.equal(manifest.optionalDependencies, undefined, archive)
  // A package configures no installation of its own.
  assert.equal(manifest.pnpm, undefined, `${archive} carries no pnpm settings`)
  assert.equal(manifest.overrides, undefined, `${archive} carries no overrides`)
  if (expected.exports)
    assert.deepEqual(manifest.exports, expected.exports, `${archive} exports`)
  // Every export leads to a file in the archive.
  const exported = Object.values(
    manifest.exports as Record<string, unknown>,
  ).flatMap((target) =>
    typeof target === 'string' ? [target] : Object.values(target as object),
  ) as string[]
  for (const target of exported)
    assert.ok(
      listed.includes(posix.normalize(target)),
      `${archive} exports ${target}`,
    )

  // No packed file may name where it was built.
  const builtAt = [repositoryRoot, homedir(), work, '/Users/', '/home/']
  // Nothing a consumer loads or installs from may name a dependency outside
  // the package: a quoted string that starts with one of these protocols. A
  // README may show an installation that does. An artifact has exactly the
  // ones accounted for below, and no others.
  const pointsOutside = /["'`](?:file|link|workspace):[^"'`]*/g
  const artifactLiterals = [
    // The builder's own: the base of the `require` it gives bundled CommonJS,
    // which reaches only Node built-ins.
    "'file:///",
    ...(expected.embeddedManifest ?? []).map((specifier) => `"${specifier}`),
  ].sort()
  const files = []
  const imports: Record<string, string[]> = {}
  const dependencyPathLiterals: Record<string, string[]> = {}
  for (const path of listed) {
    const content = await readFile(join(root, path))
    files.push({ path, bytes: content.byteLength, sha256: sha256(content) })
    if (!expected.files) continue
    const text = content.toString('utf8')
    for (const value of builtAt)
      assert.ok(!text.includes(value), `${archive}: ${path} contains ${value}`)
    if (!path.endsWith('.md')) {
      const found = (text.match(pointsOutside) ?? []).sort()
      assert.deepEqual(
        found,
        path === 'dist/artifact.mjs' ? artifactLiterals : [],
        `${archive}: ${path} names a dependency outside the package`,
      )
      if (found.length > 0) dependencyPathLiterals[path] = found
    }
    if (!/\.(?:mjs|js|d\.ts|d\.mts)$/.test(path)) continue
    const specifiers = importSpecifiers(text, path)
    imports[path] = specifiers
    for (const specifier of specifiers) {
      if (!specifier.startsWith('.')) {
        assert.ok(
          expected.imports(specifier, path),
          `${archive}: ${path} imports ${specifier}`,
        )
        continue
      }
      // A relative import names a module in the archive: as written for
      // JavaScript, and by its `.js` name for a declaration file.
      const target = posix.join(posix.dirname(path), specifier)
      const candidates = /\.d\.m?ts$/.test(path)
        ? [target.replace(/\.js$/, '.d.ts'), target.replace(/\.mjs$/, '.d.mts')]
        : [target]
      assert.ok(
        !specifier.endsWith('.ts') &&
          candidates.some((file) => listed.includes(file)),
        `${archive}: ${path} imports ${specifier}, which is not in the archive`,
      )
    }
  }
  const source = sources.get(sourceKey(`${manifest.name}@${manifest.version}`))
  assert.ok(source, `no pre-build source receipt for ${manifest.name}`)
  return {
    package: `${manifest.name}@${manifest.version}`,
    archive,
    sha256: sha256(bytes),
    bytes: bytes.byteLength,
    manifest: {
      exports: manifest.exports,
      dependencies: manifest.dependencies,
      peerDependencies: manifest.peerDependencies,
      peerDependenciesMeta: manifest.peerDependenciesMeta,
      engines: manifest.engines,
    },
    files,
    imports,
    dependencyPathLiterals,
    source,
  }
}
