// Installs packed archives into a clean consumer outside this repository and
// exercises them as an ordinary eve project would: by public package names, from
// the eve distribution the registry serves. Nothing in the consumer resolves to
// this repository.
//
//   node scripts/qualify.ts <archives directory> <new consumer directory> [--skip-agents]
//
// The consumer is a pnpm workspace of three eve agents (test/consumer/):
// workspace-agent mounts two versions of the testing plugin and declares a
// sandbox; notes-agent mounts the plugin without input and declares none;
// unsandboxed-agent declares none either and mounts a plugin whose skill has a
// supporting file, so acquiring eve's default sandbox is attempted and fails.
// It also holds the type matrix and the operator's scripts.
//
// The consumer is left in place: evidence/ has what each agent run observed and
// qualification.json what was checked, whether or not everything passed. Exit
// code 0 means it all did. Requires pnpm and registry access. Starts `eve dev`
// servers with a scripted model; no provider request is made.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFile,
  cp,
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importSpecifiers } from '../../agent-plugins/scripts/import-specifiers.ts'
import { runAgentScenarios } from './agent-runs.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repositoryRoot = resolve(packageRoot, '../..')
const [archivesArgument, consumerArgument] = process.argv.slice(2)
if (!archivesArgument || !consumerArgument)
  throw new Error(
    'Usage: node scripts/qualify.ts <archives directory> <new consumer directory> [--skip-agents]',
  )
const archives = resolve(archivesArgument)
const consumer = resolve(consumerArgument)
assert.ok(
  relative(repositoryRoot, consumer).startsWith('..'),
  'the consumer directory is outside this repository',
)

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^(npm_|pnpm_)/i.test(key)),
)
function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
}
const readJson = async (path: string) =>
  JSON.parse(await readFile(path, 'utf8')) as Record<string, any>

interface PackedArchive {
  readonly package: string
  readonly archive: string
  readonly sha256: string
  readonly files: readonly { readonly path: string; readonly sha256: string }[]
  readonly manifest: { readonly peerDependencies?: Record<string, string> }
  readonly source: { readonly digest: string }
}
const { archives: packed } = (await readJson(
  join(archives, 'archives.json'),
)) as {
  archives: PackedArchive[]
}
const archiveOf = (name: string): PackedArchive => {
  const entry = packed.find((archive) => archive.package === name)
  assert.ok(entry, `${name} was packed`)
  return entry
}
const adapterManifest = await readJson(join(packageRoot, 'package.json'))
const contract = packed.find((archive) =>
  archive.package.startsWith('@gladeai/agent-plugins@'),
)
const adapter = packed.find((archive) =>
  archive.package.startsWith('@gladeai/agent-plugins-eve@'),
)
assert.ok(contract && adapter, 'the contract and the adapter were packed')

// --- Assemble the consumer -------------------------------------------------

await mkdir(consumer)
await mkdir(join(consumer, 'vendor'))
for (const { archive } of packed)
  await copyFile(join(archives, archive), join(consumer, 'vendor', archive))
await copyFile(
  join(archives, 'archives.json'),
  join(consumer, 'vendor/archives.json'),
)
for (const directory of [
  'workspace-agent',
  'notes-agent',
  'unsandboxed-agent',
  'operator',
])
  await cp(
    join(packageRoot, 'test/consumer', directory),
    join(consumer, directory),
    {
      recursive: true,
    },
  )

const vendored = (name: string) => `file:../vendor/${archiveOf(name).archive}`
const toolchain = {
  '@types/node': adapterManifest.devDependencies['@types/node'],
  typescript: adapterManifest.devDependencies.typescript,
}
// What an eve project installs: eve and its `ai` peer, from the registry.
const eve = {
  ai: adapterManifest.devDependencies.ai,
  eve: adapterManifest.devDependencies.eve,
}
const agents: Record<string, Record<string, string>> = {
  'workspace-agent': {
    '@gladeai/agent-plugins-eve': vendored(adapter.package),
    ...eve,
    // Mounted by no agent here; the type matrix needs a plugin without input.
    'changelog-guidance': vendored('changelog-guidance@1.0.0'),
    'testing-guidance': vendored('testing-guidance@0.1.0'),
    'testing-guidance-next': vendored('testing-guidance@0.2.0'),
  },
  'notes-agent': {
    '@gladeai/agent-plugins-eve': vendored(adapter.package),
    ...eve,
    'changelog-guidance': vendored('changelog-guidance@1.0.0'),
  },
  'unsandboxed-agent': {
    '@gladeai/agent-plugins-eve': vendored(adapter.package),
    ...eve,
    'changelog-guidance': vendored('changelog-guidance@1.0.0'),
    'testing-guidance': vendored('testing-guidance@0.1.0'),
  },
}
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
for (const [name, dependencies] of Object.entries(agents))
  await writeFile(
    join(consumer, name, 'package.json'),
    json({
      name,
      version: '0.0.0',
      private: true,
      type: 'module',
      dependencies,
      devDependencies: toolchain,
    }),
  )
await writeFile(
  join(consumer, 'package.json'),
  json({ name: 'agent-plugins-eve-consumer', private: true, type: 'module' }),
)
await writeFile(
  join(consumer, 'pnpm-workspace.yaml'),
  [
    'packages:',
    ...Object.keys(agents).map((name) => `  - ${name}`),
    '',
    '# @gladeai/agent-plugins is installed from its archive. The adapter and the',
    '# plugin packages name it by version, so this resolves that name to the file.',
    'overrides:',
    `  '@gladeai/agent-plugins': file:./vendor/${contract.archive}`,
    '',
  ].join('\n'),
)
await writeFile(
  join(consumer, 'README.md'),
  [
    '# A clean eve consumer of packed Agent Plugin archives',
    '',
    'Assembled by `packages/agent-plugins-eve/scripts/qualify.ts` in the Glade',
    'repository. Everything here installs from `vendor/*.tgz` and the registry;',
    'nothing resolves to a source checkout.',
    '',
    '- `vendor/`: the packed archives and `archives.json`, their audit.',
    '- `workspace-agent/`, `notes-agent/`, `unsandboxed-agent/`: eve agents.',
    '- `workspace-agent/types/`: mounts that must and must not compile, with',
    '  the `eve init` configuration (`tsconfig.json`, `tsconfig.rejected.json`)',
    '  and a stricter supplemental one (`tsconfig.strict*.json`).',
    '- `operator/`: runs an agent with a scripted model and checks what eve did.',
    '- `evidence/`: what each run and each `tsc` run observed.',
    '- `qualification.json`: what was checked, and whether it all passed.',
    '',
    'Type-check the accepted mounts as an ordinary project does. This exits 0:',
    '',
    '```sh',
    'workspace-agent/node_modules/.bin/tsc -p workspace-agent/types/tsconfig.json',
    '```',
    '',
    'Run one agent again, from this directory, with Node 24 or later:',
    '',
    '```sh',
    'node operator/qualify.ts workspace [--cold]',
    'node operator/qualify.ts notes',
    'node operator/qualify.ts unsandboxed',
    '```',
    '',
  ].join('\n'),
)
run('pnpm', ['install'], consumer)

// --- What was installed ----------------------------------------------------

const inside = async (path: string): Promise<string> => {
  const real = await realpath(path)
  assert.ok(
    real.startsWith(`${await realpath(consumer)}${sep}`),
    `${path} resolves inside the consumer, not to ${real}`,
  )
  return real
}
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
    .filter((path) => !path.startsWith('node_modules/'))
    .sort()
}

interface InstalledTree {
  readonly version?: string
  readonly path?: string
  readonly dependencies?: Record<string, InstalledTree>
}
/** Every package under a dependency, as `name@version`, in the order pnpm lists them. */
function closure(tree: InstalledTree | undefined): string[] {
  return Object.entries(tree?.dependencies ?? {}).flatMap(
    ([name, dependency]) => [
      `${name}@${dependency.version}`,
      ...closure(dependency),
    ],
  )
}

/** Every installed copy of one of our packages, with the archive it should be. */
const installedFrom = new Map<string, PackedArchive>()
/**
 * Each installed copy has exactly its archive's files, each with the hash the
 * archive's audit recorded. Returns the copies checked.
 */
async function installedFilesMatchTheirArchives(): Promise<string[]> {
  for (const [directory, archive] of installedFrom) {
    assert.deepEqual(
      await filesUnder(directory),
      archive.files.map(({ path }) => path).sort(),
      `${directory} has the files of ${archive.archive}`,
    )
    for (const file of archive.files)
      assert.equal(
        createHash('sha256')
          .update(await readFile(join(directory, file.path)))
          .digest('hex'),
        file.sha256,
        `${directory}: ${file.path} is the file in ${archive.archive}`,
      )
  }
  return [...installedFrom].map(
    ([directory, archive]) =>
      `${archive.package} at ${relative(consumer, directory)}`,
  )
}

const installed: Record<string, unknown> = {}
for (const [name, dependencies] of Object.entries(agents)) {
  const agentRoot = join(consumer, name)
  const [tree] = JSON.parse(
    run('pnpm', ['ls', '--prod', '--depth', 'Infinity', '--json'], agentRoot),
  ) as InstalledTree[]
  const ours: Record<string, unknown> = {}
  for (const [dependency, specifier] of Object.entries(dependencies)) {
    if (!specifier.startsWith('file:')) continue
    // Each archive is installed whole, under the name the agent gave it.
    const directory = await inside(join(agentRoot, 'node_modules', dependency))
    const archive = packed.find(({ archive }) => specifier.endsWith(archive))!
    installedFrom.set(directory, archive)
    // The contract is not the agent's dependency. It is installed beside each
    // package that depends on it, which is where Node finds it from there.
    const siblings = directory.slice(
      0,
      directory.lastIndexOf(`${sep}node_modules${sep}`) +
        `${sep}node_modules`.length,
    )
    installedFrom.set(
      await inside(join(siblings, '@gladeai/agent-plugins')),
      contract,
    )
    // pnpm lists a package's resolved peers under it. eve is the agent's own
    // dependency, which the adapter only asks for, so it is not what the adapter brings.
    const { peerDependencies = {} } = await readJson(
      join(directory, 'package.json'),
    )
    const subtree = tree?.dependencies?.[dependency]
    const brings = [
      ...new Set(
        closure({
          dependencies: Object.fromEntries(
            Object.entries(subtree?.dependencies ?? {}).filter(
              ([peer]) => !(peer in peerDependencies),
            ),
          ),
        }),
      ),
    ].sort()
    ours[dependency] = { package: archive.package, brings }
    // An installed plugin or adapter brings the contract and what that needs,
    // and a plugin with an input schema brings zod. No build tool, no Glade runtime.
    assert.deepEqual(
      brings,
      [
        contract.package,
        '@standard-schema/spec@1.1.0',
        'yaml@2.9.1',
        ...(archive.package.startsWith('testing-guidance@')
          ? ['zod@4.3.6']
          : []),
      ],
      `${name}: what ${dependency} brings`,
    )
  }
  const everything = [...new Set(closure(tree))].sort()
  for (const forbidden of ['@vercel/glade', 'esbuild'])
    assert.ok(
      !everything.some((entry) => entry.startsWith(`${forbidden}@`)),
      `${name} installs no ${forbidden} for production`,
    )
  installed[name] = { ours, productionPackages: everything.length }
}

const installedBeforeTheRuns = await installedFilesMatchTheirArchives()

// The public types subpath resolves from an agent, and has no runtime content.
assert.deepEqual(
  JSON.parse(
    run(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `console.log(JSON.stringify(Object.keys(await import('@gladeai/agent-plugins-eve/types'))))`,
      ],
      join(consumer, 'workspace-agent'),
    ),
  ),
  [],
  '@gladeai/agent-plugins-eve/types exports types only',
)

// The adapter's peer range is one exact eve version, and it is the one installed.
const eveInstalled = await readJson(
  join(consumer, 'workspace-agent/node_modules/eve/package.json'),
)
assert.equal(
  adapter.manifest.peerDependencies?.eve,
  eveInstalled.version,
  'the installed eve is the version the adapter names as its peer',
)

// --- What the installed modules import -------------------------------------

const importGraphs: Record<string, any> = {}
for (const name of Object.keys(agents)) {
  const graph = JSON.parse(
    run(process.execPath, ['operator/import-graph.ts', name], consumer),
  )
  assert.deepEqual(
    graph.outsideTheConsumer,
    [],
    `${name} loads nothing from outside`,
  )
  // Each key is `name@version`.
  const reached = Object.entries(
    graph.packages as Record<string, string[]>,
  ).map(([key, files]) => ({ name: key.replace(/@[^@]*$/, ''), files }))
  for (const forbidden of ['esbuild', '@vercel/glade'])
    assert.ok(
      reached.every((entry) => entry.name !== forbidden),
      `${name} never loads ${forbidden}`,
    )
  const contractFiles = reached.find(
    (entry) => entry.name === '@gladeai/agent-plugins',
  )?.files
  assert.ok(contractFiles, `${name} loads the contract the adapter imports`)
  assert.ok(
    !contractFiles.includes('dist/build.js'),
    `${name} never loads the artifact builder`,
  )
  importGraphs[name] = graph
}

// --- Types, against the installed declarations -----------------------------

const tsc = join(consumer, 'workspace-agent/node_modules/typescript/bin/tsc')
interface Diagnostic {
  readonly file: string
  readonly line: number
  readonly code: string
  readonly message: string
}
/** The packages under qualification, by the names their files are installed under. */
const qualified = new Set(
  packed.map((archive) => archive.package.replace(/@[^@]*$/, '')),
)
/**
 * Runs `tsc` on a project. `status` is the compiler's own exit code.
 * `diagnostics` are the errors in the consumer's files and in the declarations
 * of the packages under qualification; errors in any other package's
 * declarations are counted in `thirdParty`.
 */
function typeCheck(project: string): {
  status: number | null
  output: string
  diagnostics: Diagnostic[]
  thirdParty: Record<string, number>
} {
  const result = spawnSync(
    process.execPath,
    [tsc, '-p', project, '--pretty', 'false'],
    { cwd: consumer, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
  const output = result.stdout + result.stderr
  const diagnostics: Diagnostic[] = []
  const thirdParty: Record<string, number> = {}
  for (const [, file, line, code, message] of output.matchAll(
    /^(\S+)\((\d+),\d+\): error (TS\d+): (.*)$/gm,
  )) {
    const dependency =
      /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*\/node_modules\/)/.exec(
        file!,
      )?.[1]
    if (dependency !== undefined && !qualified.has(dependency))
      thirdParty[dependency] = (thirdParty[dependency] ?? 0) + 1
    else
      diagnostics.push({
        file: file!,
        line: Number(line),
        code: code!,
        message: message!,
      })
  }
  // A failure tsc reports without a location is not one of these.
  assert.ok(
    result.status === 0 ||
      diagnostics.length + Object.keys(thirdParty).length > 0,
    `tsc failed on ${project}:\n${output}`,
  )
  return { status: result.status, output, diagnostics, thirdParty }
}

const types = join(consumer, 'workspace-agent/types')
await mkdir(join(consumer, 'evidence/types'), { recursive: true })
const marker = '// refused: '
const cases = (await readFile(join(types, 'rejected.ts'), 'utf8'))
  .split('\n')
  .flatMap((line, index) =>
    line.startsWith(marker)
      ? [{ line: index + 1, name: line.slice(marker.length) }]
      : [],
  )
/**
 * Each rejected case must fail on its own: an error inside every case, and none
 * outside one. Returns the first error of each case.
 */
function refusalsIn(run: ReturnType<typeof typeCheck>) {
  assert.notEqual(run.status, 0, 'the rejected mounts do not compile')
  assert.ok(
    run.diagnostics.every(
      ({ file }) => file === 'workspace-agent/types/rejected.ts',
    ),
    `only the rejected mounts fail to compile:\n${run.output}`,
  )
  const caseOf = (line: number) => cases.findLast((entry) => entry.line < line)
  assert.ok(
    run.diagnostics.every(({ line }) => caseOf(line)),
    `every error belongs to a rejected case:\n${run.output}`,
  )
  return cases.map((entry) => {
    const [first] = run.diagnostics.filter(({ line }) => caseOf(line) === entry)
    assert.ok(first, `"${entry.name}" is refused`)
    return { case: entry.name, code: first.code, message: first.message }
  })
}

// An ordinary consumer: the configuration `eve init` writes. The compiler's
// exit code is the result; nothing is filtered.
const ordinary = typeCheck('workspace-agent/types/tsconfig.json')
await writeFile(
  join(consumer, 'evidence/types/accepted.tsc.txt'),
  `exit ${ordinary.status}\n${ordinary.output}`,
)
assert.equal(
  ordinary.status,
  0,
  `tsc exits 0 on the accepted mounts:\n${ordinary.output}`,
)
const ordinaryRejected = typeCheck(
  'workspace-agent/types/tsconfig.rejected.json',
)
await writeFile(
  join(consumer, 'evidence/types/rejected.tsc.txt'),
  `exit ${ordinaryRejected.status}\n${ordinaryRejected.output}`,
)
assert.deepEqual(
  ordinaryRejected.thirdParty,
  {},
  'with skipLibCheck, no declaration file is reported',
)
const refusals = refusalsIn(ordinaryRejected)
await writeFile(join(consumer, 'evidence/types/refusals.json'), json(refusals))

// The agents themselves compile, including the callback that takes no parameter.
for (const name of Object.keys(agents)) {
  const agent = typeCheck(`${name}/tsconfig.json`)
  assert.equal(agent.status, 0, `tsc exits 0 on ${name}:\n${agent.output}`)
}

// Supplemental: Node's resolution, stricter options and every declaration file
// checked. tsc does not exit 0 here, because eve's and ai's declarations report
// errors of their own. What is required is that none of the errors is in the
// consumer's files or in the declarations of the packages under qualification,
// and that the same mounts are refused. This is a filtered count, not a clean
// compile.
const strict = typeCheck('workspace-agent/types/tsconfig.strict.json')
const strictRejected = typeCheck(
  'workspace-agent/types/tsconfig.strict-rejected.json',
)
for (const [name, run] of [
  ['accepted', strict],
  ['rejected', strictRejected],
] as const)
  await writeFile(
    join(consumer, `evidence/types/${name}.strict.tsc.txt`),
    `exit ${run.status}\n${run.output}`,
  )
assert.deepEqual(
  strict.diagnostics,
  [],
  `under the stricter options, no error is in an accepted mount or in these packages' declarations:\n${strict.output}`,
)
const strictRefusals = refusalsIn(strictRejected)
assert.deepEqual(
  strictRefusals.map((refusal) => refusal.case),
  refusals.map((refusal) => refusal.case),
)

// --- Agents, served by the installed eve -----------------------------------

// Every run is made, whatever the ones before it did.
const agentRuns = process.argv.includes('--skip-agents')
  ? { runs: [], failed: [] }
  : await runAgentScenarios({
      consumer,
      env,
      scenarios: [
        ['workspace'],
        ['workspace', '--cold'],
        ['notes'],
        ['unsandboxed'],
      ],
    })
const runs = Object.fromEntries(agentRuns.runs.map((run) => [run.name, run]))

// What each run's eve processes resolved `@gladeai/agent-plugins` to.
const contractAtRunTime: Record<string, unknown> = {}
for (const { name } of agentRuns.runs) {
  const report = await readJson(
    join(consumer, 'evidence', name, 'report.json'),
  ).catch(() => undefined)
  contractAtRunTime[name] = report?.observations?.contractResolutions
}

// --- What eve compiled and ran ----------------------------------------------

// `eve dev` compiles the agent's modules into one bundle and, for each mount,
// the mount file with the extension's module into another, which it caches
// inside the installed adapter. Those files are what served the turns above. A
// bundle holds the packages its modules import, apart from eve and the
// extension's declared dependency, which stay installed packages.
const compiled: Record<string, unknown> = {}
for (const name of agentRuns.runs.length > 0 ? Object.keys(agents) : []) {
  const builds = join(consumer, name, '.eve/dev-runtime/snapshots')
  const bundles = (await readdir(builds, { recursive: true }))
    .filter((path) => /\/authored-modules\/[^/]+\.mjs$/.test(path))
    .map((path) => join(builds, path))
  assert.ok(bundles.length > 0, `${name} was compiled`)
  const eveRoot = await realpath(join(consumer, name, 'node_modules/eve'))
  const imports = new Set<string>()
  for (const bundle of bundles) {
    const text = await readFile(bundle, 'utf8')
    // Neither the contract's artifact builder nor Glade's runtime is compiled in.
    for (const absent of ['buildAgentPluginArtifact', '@vercel/glade'])
      assert.ok(!text.includes(absent), `${name}: a bundle has ${absent}`)
    for (const specifier of importSpecifiers(text, bundle))
      imports.add(
        specifier.startsWith(`${eveRoot}${sep}`)
          ? `eve (${specifier.slice(eveRoot.length + 1)})`
          : specifier,
      )
  }
  // What a bundle still loads: Node, the installed eve, and the contract.
  const external = [...imports].sort()
  for (const specifier of external)
    assert.match(
      specifier,
      /^(?:node:[a-z/_]+|eve(?:\/[a-z-]+)*|eve \(dist\/.*\)|@gladeai\/agent-plugins)$/,
      `${name}: a bundle imports ${specifier}`,
    )
  compiled[name] = { bundles: bundles.length, imports: external }
}

// --- Receipt ---------------------------------------------------------------

// The files that ran are still the archives' files.
const installedAfterTheRuns = await installedFilesMatchTheirArchives()
assert.deepEqual(installedAfterTheRuns, installedBeforeTheRuns)

await writeFile(
  join(consumer, 'qualification.json'),
  json({
    qualifiedAt: new Date().toISOString(),
    node: process.version,
    pnpm: run('pnpm', ['--version'], consumer).trim(),
    eve: { version: eveInstalled.version, from: 'the registry' },
    passed: agentRuns.failed.length === 0,
    archives: packed.map(({ package: name, archive, sha256, source }) => ({
      package: name,
      archive,
      sha256,
      sourceDigest: source.digest,
    })),
    adapterPeer: adapter.manifest.peerDependencies,
    installed,
    installedCopiesWithTheirArchivesHashes: installedAfterTheRuns,
    importGraphs,
    types: {
      ordinary: {
        configuration: 'the tsconfig.json that eve init writes',
        acceptedExitCode: ordinary.status,
        rejectedExitCode: ordinaryRejected.status,
        refusals,
      },
      strictSupplemental: {
        note: 'filtered diagnostics from a compiler run that does not exit 0',
        acceptedExitCode: strict.status,
        rejectedExitCode: strictRejected.status,
        errorsInTheConsumerOrThesePackages: strict.diagnostics.length,
        errorsInOtherPackagesDeclarations: strict.thirdParty,
        refusals: strictRefusals,
      },
    },
    agents: runs,
    contractAtRunTime,
    compiled,
  }),
)
if (agentRuns.failed.length > 0) {
  console.error(
    `${agentRuns.failed.length} of ${agentRuns.runs.length} agent runs failed in ${consumer}:\n${agentRuns.failed
      .map((run) => `  ${run.name}: ${run.problem}`)
      .join('\n')}`,
  )
  process.exit(1)
}
console.log(
  `${adapter.archive} qualified in ${consumer}: tsc exits 0 on the accepted mounts, ${refusals.length} refused mounts, ${agentRuns.runs.length} agent runs`,
)
