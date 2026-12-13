// Builds and packs @gladeai/agent-plugins, audits the archive, then installs it
// into a fresh consumer outside the repository with pnpm and exercises it as
// TypeScript and as plain JavaScript through public package names only.
//
// There it also builds a producer with the installed artifact builder and
// type-checks against the declaration file the builder wrote.
//
// Writes artifacts/<archive>.tgz and artifacts/qualification.json. Requires
// pnpm, tar and registry access for the consumer's TypeScript toolchain and
// esbuild.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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
import { homedir, tmpdir } from 'node:os'
import { basename, join, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SourceMap } from 'node:module'
import { importSpecifiers } from './import-specifiers.ts'
import { portableSourceReceipt } from './source-receipt.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repositoryRoot = join(packageRoot, '../..')
const artifacts = join(packageRoot, 'artifacts')
const source = await portableSourceReceipt(packageRoot)
const manifest = JSON.parse(
  await readFile(join(packageRoot, 'package.json'), 'utf8'),
) as {
  name: string
  version: string
  devDependencies: Record<string, string>
}
const rootManifest = JSON.parse(
  await readFile(join(repositoryRoot, 'package.json'), 'utf8'),
) as {
  packageManager?: string
}

// Tool configuration inherited from a parent `pnpm run` must not shape the
// consumer's install.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^(npm_|pnpm_)/i.test(key)),
)
function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8' })
}
const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(directory, join(entry.parentPath, entry.name)).replaceAll(
        '\\',
        '/',
      ),
    )
    .sort()
}

// --- Build and pack -------------------------------------------------------

run(process.execPath, ['scripts/build.ts'], packageRoot)
await rm(artifacts, { recursive: true, force: true })
await mkdir(artifacts)
run('pnpm', ['pack', '--pack-destination', artifacts], packageRoot)
const [archiveName, ...extraArchives] = (await readdir(artifacts)).filter(
  (name) => name.endsWith('.tgz'),
)
assert.ok(archiveName && extraArchives.length === 0, 'expected one archive')
const archive = join(artifacts, archiveName)
const archiveBytes = await readFile(archive)

// --- Audit the archive ----------------------------------------------------

const modules = (await filesUnder(join(packageRoot, 'src')))
  .filter((name) => name.endsWith('.ts'))
  .map((name) => name.slice(0, -'.ts'.length))
const expectedFiles = [
  'LICENSE',
  'README.md',
  'package.json',
  'client.d.ts',
  ...modules.flatMap((name) => [
    `dist/${name}.d.ts`,
    `dist/${name}.d.ts.map`,
    `dist/${name}.js`,
    `src/${name}.ts`,
  ]),
].sort()
const listed = run('tar', ['-tzf', archive], packageRoot)
  .split('\n')
  .filter(Boolean)
  .map((entry) => entry.replace(/^package\//, ''))
  .sort()
assert.deepEqual(listed, expectedFiles, 'archive file inventory')

const work = await realpath(await mkdtemp(join(tmpdir(), 'agent-plugins-')))
// Removed after success; left in place for diagnosis when a check fails.
console.error(`qualification workspace: ${work}`)
const unpacked = join(work, 'unpacked')
await mkdir(unpacked)
run('tar', ['-xzf', archive, '-C', unpacked], packageRoot)
const packed = join(unpacked, 'package')

// Every emitted declaration leads to the matching authored source in the archive.
for (const name of modules) {
  const mapPath = `dist/${name}.d.ts.map`
  const map = JSON.parse(await readFile(join(packed, mapPath), 'utf8'))
  const expectedSource = posix.relative(
    posix.dirname(mapPath),
    `src/${name}.ts`,
  )
  assert.deepEqual(map.sources, [expectedSource])
  assert.equal(map.version, 3)
  new SourceMap(map)
  assert.equal(
    await readFile(join(packed, `src/${name}.ts`), 'utf8'),
    await readFile(join(packageRoot, `src/${name}.ts`), 'utf8'),
  )
  assert.match(
    await readFile(join(packed, `dist/${name}.d.ts`), 'utf8'),
    new RegExp(
      `sourceMappingURL=${posix.basename(name).replaceAll('.', '\\.')}\\.d\\.ts\\.map`,
    ),
  )
}

const packedManifest = JSON.parse(
  await readFile(join(packed, 'package.json'), 'utf8'),
) as Record<string, unknown>
assert.equal(packedManifest.name, '@gladeai/agent-plugins')
assert.equal(packedManifest.private, undefined, 'distribution is public')
assert.deepEqual(packedManifest.publishConfig, { access: 'public' })
assert.equal(packedManifest.license, 'MIT')
assert.equal(packedManifest.type, 'module')
assert.ok(packedManifest.repository, 'repository metadata is present')
assert.ok(packedManifest.homepage, 'homepage metadata is present')
assert.ok(packedManifest.bugs, 'bugs metadata is present')
assert.ok(
  Array.isArray(packedManifest.keywords) && packedManifest.keywords.length > 0,
  'keywords metadata is present',
)
assert.deepEqual(packedManifest.dependencies, {
  '@noble/hashes': '2.5.0',
  '@standard-schema/spec': '1.1.0',
  yaml: '2.9.1',
})
// Only authors who build artifacts install esbuild.
assert.deepEqual(packedManifest.peerDependencies, { esbuild: '>=0.24.0' })
assert.deepEqual(packedManifest.peerDependenciesMeta, {
  esbuild: { optional: true },
})
assert.deepEqual(packedManifest.exports, {
  '.': { types: './dist/index.d.ts', default: './dist/index.js' },
  './kit': {
    types: './dist/kit/index.d.ts',
    default: './dist/kit/index.js',
  },
  './work': { types: './dist/work.d.ts', default: './dist/work.js' },
  './board': { types: './dist/board.d.ts', default: './dist/board.js' },
  './collaboration': {
    types: './dist/collaboration.d.ts',
    default: './dist/collaboration.js',
  },
  './panel': {
    types: './dist/panel.d.ts',
    default: './dist/panel.js',
  },
  './node': { types: './dist/node.d.ts', default: './dist/node.js' },
  './rolldown': {
    types: './dist/rolldown.d.ts',
    default: './dist/rolldown.js',
  },
  './build': { types: './dist/build.d.ts', default: './dist/build.js' },
  './client': { types: './client.d.ts' },
  './package.json': './package.json',
})

// No packed file may reveal where it was built or carry a host's source.
const forbiddenText = [
  repositoryRoot,
  packageRoot,
  homedir(),
  work,
  '/Users/',
  '/home/',
  'file://',
  '"workspace:',
]
const hostMarkers = [
  '@vercel/glade',
  '@vercel/kit',
  '@vercel-agent',
  '@workspace/',
  'interpretV0Guidance',
  'guidance-example',
  'com.vercel.v0',
  'omniagent',
]
const allowedImport =
  /^(?:node:[a-z/]+|yaml|@standard-schema\/spec|@noble\/hashes\/(?:sha2|utils)\.js|\.\.?\/(?:[a-z-]+\/)*[a-z-]+\.js)$/
// The artifact builder is the one module that loads esbuild, and no other
// module imports the builder.
const builder = 'dist/build.js'
// The builder writes this into each artifact: the `require` an artifact's
// bundled CommonJS uses resolves from the filesystem root and reaches only Node
// built-ins. It is the one `file://` a packed file may contain.
const artifactRequireBase = `__gladeCreateRequire('file:///')`
const archiveFiles = []
for (const path of expectedFiles) {
  const bytes = await readFile(join(packed, path))
  let text = bytes.toString('utf8')
  if (path === builder || path === 'src/build.ts') {
    assert.equal(
      text.split(artifactRequireBase).length,
      2,
      `${path} writes the artifact's require base once`,
    )
    text = text.replace(artifactRequireBase, '')
  }
  for (const value of forbiddenText)
    assert.ok(!text.includes(value), `${path} contains ${value}`)
  if (path.startsWith('dist/') || path.startsWith('src/')) {
    for (const marker of hostMarkers)
      assert.ok(!text.includes(marker), `${path} contains ${marker}`)
  }
  if (path.startsWith('dist/')) {
    for (const specifier of path.endsWith('.map')
      ? []
      : importSpecifiers(text, path)) {
      if (path === builder && specifier === 'esbuild') continue
      assert.match(specifier, allowedImport, `${path} imports ${specifier}`)
      assert.notEqual(
        specifier,
        './build.js',
        `${path} imports the artifact builder`,
      )
      if (specifier.startsWith('.')) {
        const resolved = posix.normalize(
          posix.join(posix.dirname(path), specifier),
        )
        const target = path.endsWith('.d.ts')
          ? resolved.replace(/\.js$/, '.d.ts')
          : resolved
        assert.ok(
          expectedFiles.includes(target),
          `${path} imports a missing ${specifier}`,
        )
      }
    }
  }
  archiveFiles.push({ path, bytes: bytes.byteLength, sha256: sha256(bytes) })
}

// --- Install into a fresh consumer ----------------------------------------

const consumer = join(work, 'consumer')
await mkdir(consumer)
await copyFile(archive, join(consumer, archiveName))
const hostChecks = ['consumer.ts', 'preparation.ts', 'inference.ts']
for (const name of [...hostChecks, 'build-artifact.ts', 'artifact-types.ts'])
  await copyFile(join(packageRoot, 'test/consumer', name), join(consumer, name))
await cp(
  join(packageRoot, 'test/consumer/producer'),
  join(consumer, 'producer'),
  { recursive: true },
)
// A host installs the package and a TypeScript toolchain. An author who builds
// artifacts adds esbuild, later in this script.
const consumerManifest = (devDependencies: Record<string, string>) =>
  JSON.stringify(
    {
      name: 'agent-plugins-consumer',
      private: true,
      type: 'module',
      ...(rootManifest.packageManager
        ? { packageManager: rootManifest.packageManager }
        : {}),
      dependencies: { '@gladeai/agent-plugins': `file:./${archiveName}` },
      devDependencies: {
        '@standard-schema/spec': '1.1.0',
        typescript: manifest.devDependencies.typescript,
        '@types/node': manifest.devDependencies['@types/node'],
        ...devDependencies,
      },
    },
    null,
    2,
  )
await writeFile(join(consumer, 'package.json'), consumerManifest({}))
await writeFile(
  join(consumer, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2023',
        lib: ['ES2023'],
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        skipLibCheck: false,
        types: ['node'],
        rootDir: '.',
        outDir: 'out',
      },
      files: hostChecks,
    },
    null,
    2,
  ),
)
run('pnpm', ['install'], consumer)

// pnpm places dependency bin shims under the installed package's node_modules.
const installed = join(consumer, 'node_modules/@gladeai/agent-plugins')
assert.deepEqual(
  (await filesUnder(installed)).filter(
    (path) => !path.startsWith('node_modules/'),
  ),
  expectedFiles,
  'installed package files',
)

// The installed package brings @standard-schema/spec and yaml and nothing else.
interface InstalledTree {
  version?: string
  dependencies?: Record<string, InstalledTree>
}
const [consumerTree] = JSON.parse(
  run('pnpm', ['ls', '--prod', '--depth', 'Infinity', '--json'], consumer),
) as InstalledTree[]
const installedGraph = consumerTree?.dependencies?.['@gladeai/agent-plugins']
assert.ok(installedGraph, 'consumer resolves @gladeai/agent-plugins')
const productionDependencies = Object.entries(installedGraph.dependencies ?? {})
  .map(([name, tree]) => {
    assert.deepEqual(tree.dependencies ?? {}, {}, `${name} has dependencies`)
    return `${name}@${tree.version}`
  })
  .sort()
assert.deepEqual(productionDependencies, [
  '@noble/hashes@2.5.0',
  '@standard-schema/spec@1.1.0',
  'yaml@2.9.1',
])

// Type-check against installed declarations, then run the emitted JavaScript.
const tsc = join(consumer, 'node_modules/typescript/bin/tsc')
run(process.execPath, [tsc, '-p', 'tsconfig.json'], consumer)
const exportsSeen = JSON.parse(
  run(process.execPath, ['out/consumer.js'], consumer),
) as {
  root: string[]
  kit: string[]
  work: string[]
  node: string[]
}
assert.deepEqual(exportsSeen, {
  root: [
    'AGENT_PLUGINS_SCHEMA',
    'AGENT_PLUGIN_ARTIFACT_FORMAT',
    'APP_PROVIDER',
    'App',
    'INSTRUCTIONS_PLACEMENT',
    'PackageError',
    'PackageSnapshot',
    'RESERVED_NAMES',
    'artifactDigest',
    'attempt',
    'collectAgentPlugins',
    'contentDigest',
    'decodePackageSnapshot',
    'defineAgentPlugin',
    'defineFeature',
    'defineInstruction',
    'defineOperation',
    'defineSkill',
    'encodePackageSnapshot',
    'explained',
    'finalizeAgentPlugins',
    'isAppProject',
    'isOperation',
    'loadCopilotRules',
    'loadPlugin',
    'parseSchema',
    'prepareAgentPlugin',
    'prepareAgentPlugins',
    'preparedSkillFiles',
    'present',
    'projectAgentPluginFiles',
    'readCopilotComponents',
    'readSkillEntrypoint',
    'requireUnreserved',
    'resolvePackagePath',
    'run',
    'stoppedAt',
    'withAttempt',
  ],
  kit: [
    'KIT_PROVIDER',
    'KitDenied',
    'KitError',
    'KitNotSignedIn',
    'KitUndeclared',
    'askFor',
    'askToken',
    'attemptRead',
    'bindReads',
    'connection',
    'declarationOf',
    'isBlocker',
    'isKitAction',
    'isKitConnection',
    'isKitError',
    'kitAccessOf',
    'kitAction',
    'kitReadsOf',
    'kitSendOf',
    'performAction',
    'readNeed',
    'standingOf',
  ],
  work: [
    'admitAction',
    'constructWork',
    'defineAct',
    'defineObservation',
    'defineRequest',
    'defineWork',
    'isAct',
    'isObservation',
    'isRequest',
    'isWorkDefinition',
    'observeWith',
    'resume',
    'start',
  ],
  node: ['capturePackageDirectory'],
})
const preparation: unknown = JSON.parse(
  run(process.execPath, ['out/preparation.js'], consumer),
)
run(process.execPath, ['--test', 'out/inference.js'], consumer)

// --- Build an artifact as an author ---------------------------------------

// A host that never builds has no esbuild, and only the builder asks for it.
const withoutEsbuild = spawnSync(
  process.execPath,
  ['-e', `await import('@gladeai/agent-plugins/build')`],
  { cwd: consumer, env, encoding: 'utf8' },
)
assert.notEqual(withoutEsbuild.status, 0)
assert.match(withoutEsbuild.stderr, /Cannot find package 'esbuild'/)
const esbuild = manifest.devDependencies.esbuild
assert.ok(esbuild, 'the package builds its own artifacts with esbuild')
await writeFile(join(consumer, 'package.json'), consumerManifest({ esbuild }))
// Adding esbuild intentionally changes this disposable consumer's lockfile,
// including when CI would otherwise default to a frozen install.
run('pnpm', ['install', '--no-frozen-lockfile'], consumer)
// The producer's declarations are emitted for the artifact's to import.
await writeFile(
  join(consumer, 'tsconfig.author.json'),
  JSON.stringify(
    {
      extends: './tsconfig.json',
      compilerOptions: { declaration: true },
      files: ['build-artifact.ts', 'producer/plugin.ts'],
    },
    null,
    2,
  ),
)
await writeFile(
  join(consumer, 'tsconfig.artifact.json'),
  JSON.stringify(
    {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      files: ['artifact-types.ts'],
    },
    null,
    2,
  ),
)
run(process.execPath, [tsc, '-p', 'tsconfig.author.json'], consumer)
// Build the producer with the installed builder, then type-check a host's use
// of the artifact against the declaration file the builder wrote.
const artifactBuild = JSON.parse(
  run(process.execPath, ['out/build-artifact.js'], consumer),
) as { build: string[]; artifact: unknown; artifactDigest: string }
assert.deepEqual(artifactBuild.build, ['buildAgentPluginArtifact'])
const builtArtifact = 'out/producer/artifact.mjs'
for (const specifier of importSpecifiers(
  await readFile(join(consumer, builtArtifact), 'utf8'),
  builtArtifact,
))
  assert.match(specifier, /^node:/, `${builtArtifact} imports ${specifier}`)
run(process.execPath, [tsc, '-p', 'tsconfig.artifact.json'], consumer)

// --- Receipt --------------------------------------------------------------

assert.deepEqual(
  await portableSourceReceipt(packageRoot),
  source,
  'build sources changed during qualification; run qualify again',
)
const receipt = {
  package: `${manifest.name}@${manifest.version}`,
  archive: relative(packageRoot, archive),
  archiveSha256: sha256(archiveBytes),
  archiveBytes: archiveBytes.byteLength,
  files: archiveFiles,
  source,
  consumer: {
    node: process.version,
    pnpm: run('pnpm', ['--version'], consumer).trim(),
    typescript: manifest.devDependencies.typescript,
    productionDependencies,
    exports: exportsSeen,
    preparation,
    artifactBuild,
  },
}
await writeFile(
  join(artifacts, 'qualification.json'),
  JSON.stringify(receipt, null, 2) + '\n',
)
// Opt in when a local qualification needs to retain the installed consumer
// for inspection and allocation accounting after the process exits.
if (process.env.AGENT_PLUGINS_KEEP_QUALIFICATION_WORKSPACE === '1')
  console.error(`retained qualification workspace: ${work}`)
else await rm(work, { recursive: true, force: true })
console.log(
  `${basename(archive)} sha256:${receipt.archiveSha256} qualified in a fresh pnpm consumer`,
)
