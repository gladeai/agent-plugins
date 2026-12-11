import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildAgentPluginArtifact } from '../src/build.ts'
import {
  AGENT_PLUGIN_ARTIFACT_FORMAT,
  artifactDigest,
  type AgentPluginArtifactModule,
} from '../src/index.ts'
import type { ReleaseInput } from './fixtures/artifact-producers/with-input.ts'

const producers = fileURLToPath(
  new URL('./fixtures/artifact-producers/', import.meta.url),
)
let scratch: string
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'agent-plugin-build-'))
})
after(async () => {
  await rm(scratch, { recursive: true, force: true })
})

test('an artifact prepares the producer’s plugin from one file that imports only Node built-ins', async () => {
  const outfile = join(scratch, 'release/artifact.mjs')
  const built = await buildAgentPluginArtifact({
    module: join(producers, 'with-input.ts'),
    exportName: 'releaseGuidance',
    outfile,
  })
  assert.deepEqual(await readdir(join(scratch, 'release')), ['artifact.mjs'])
  assert.deepEqual(new Uint8Array(await readFile(outfile)), built.bytes)
  assert.equal(built.digest, artifactDigest(built.bytes))
  assert.equal(built.declarationFile, undefined)

  const plugin: AgentPluginArtifactModule<ReleaseInput> = await import(
    pathToFileURL(outfile).href
  )
  assert.equal(plugin.artifact.format, AGENT_PLUGIN_ARTIFACT_FORMAT)
  assert.equal(plugin.artifact.name, 'release-guidance')
  assert.equal(plugin.artifact.version, '1.2.3')
  const prepared = plugin.prepare({ channel: 'preview' })
  assert.equal(prepared.packageDigest, plugin.artifact.packageDigest)
  assert.deepEqual(
    prepared.instructions.map((instruction) => instruction.text),
    ['Tag every release. This workspace releases to preview.'],
  )
  assert.deepEqual(
    prepared.skills.map((skill) => [
      skill.name,
      skill.files.map((file) => file.path),
    ]),
    [['cut-release', ['SKILL.md', 'references/checklist.md']]],
  )
})

test('an artifact does not record where it was built', async () => {
  // esbuild labels bundled modules relative to a working directory. Build in two
  // processes that differ only in theirs.
  const builder = new URL('../src/build.ts', import.meta.url).href
  const buildFrom = (cwd: string, name: string) => {
    const outfile = join(scratch, 'located', `${name}.mjs`)
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { buildAgentPluginArtifact } from ${JSON.stringify(builder)}
         await buildAgentPluginArtifact(JSON.parse(process.argv[1]))`,
        JSON.stringify({
          module: join(producers, 'with-input.ts'),
          exportName: 'releaseGuidance',
          outfile,
        }),
      ],
      { cwd },
    )
    return readFile(outfile, 'utf8')
  }
  const here = await buildFrom(process.cwd(), 'here')
  const elsewhere = await buildFrom(scratch, 'elsewhere')
  assert.equal(elsewhere, here)
  for (const location of [producers, scratch, process.cwd()])
    assert.ok(!here.includes(location), `the artifact names ${location}`)
})

test('declarations type prepare by the producer’s own plugin export', async () => {
  const outfile = join(scratch, 'typed/artifact.mjs')
  const built = await buildAgentPluginArtifact({
    module: join(producers, 'with-input.ts'),
    exportName: 'releaseGuidance',
    outfile,
    declarations: { module: './plugin.js' },
  })
  assert.equal(built.declarationFile, join(scratch, 'typed/artifact.d.mts'))
  assert.equal(
    await readFile(built.declarationFile, 'utf8'),
    [
      `import type {`,
      `  AgentPluginArtifact,`,
      `  AgentPluginInput,`,
      `  PreparedAgentPlugin,`,
      `} from '@gladeai/agent-plugins'`,
      `import type { releaseGuidance as plugin } from "./plugin.js"`,
      ``,
      `export declare const artifact: AgentPluginArtifact`,
      `export declare function prepare(`,
      `  input: AgentPluginInput<typeof plugin>,`,
      `): PreparedAgentPlugin`,
      ``,
    ].join('\n'),
  )
  await assert.rejects(
    buildAgentPluginArtifact({
      module: join(producers, 'with-input.ts'),
      exportName: 'releaseGuidance',
      outfile: join(scratch, 'typed/artifact.cjs'),
      declarations: { module: './plugin.js' },
    }),
    /\.mjs or \.js/,
  )
  assert.deepEqual((await readdir(join(scratch, 'typed'))).sort(), [
    'artifact.d.mts',
    'artifact.mjs',
  ])
})

test('a plugin without input prepares without an argument', async () => {
  const outfile = join(scratch, 'changelog/artifact.mjs')
  await buildAgentPluginArtifact({
    module: join(producers, 'no-input.ts'),
    exportName: 'changelogGuidance',
    outfile,
  })
  const plugin: AgentPluginArtifactModule<void> = await import(
    pathToFileURL(outfile).href
  )
  assert.equal(plugin.artifact.version, null)
  assert.deepEqual(
    plugin.prepare().instructions.map((instruction) => instruction.text),
    ['Record every change.\n'],
  )
})
