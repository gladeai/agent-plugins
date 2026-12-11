// An author's view of the installed builder. `scripts/qualify.ts` compiles this
// file in a fresh consumer and runs it there: it builds `producer/plugin.ts`
// into `out/producer/` beside the producer's emitted declarations, then
// prepares through the built artifact.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  AGENT_PLUGIN_ARTIFACT_FORMAT,
  artifactDigest,
  type AgentPluginArtifactModule,
} from '@gladeai/agent-plugins'
import * as build from '@gladeai/agent-plugins/build'
import type { SailInput } from './producer/plugin.js'

const consumer = join(import.meta.dirname, '..')
const outfile = join(consumer, 'out/producer/artifact.mjs')
const built = await build.buildAgentPluginArtifact({
  module: join(consumer, 'producer/plugin.ts'),
  exportName: 'sailGuidance',
  outfile,
  declarations: { module: './plugin.js' },
})
assert.equal(
  built.declarationFile,
  join(consumer, 'out/producer/artifact.d.mts'),
)
assert.equal(built.digest, artifactDigest(await readFile(outfile)))
// The artifact names its bundled modules and authored files relative to the
// producer, so nothing in it says where this consumer is.
assert.ok(!(await readFile(outfile, 'utf8')).includes(consumer))

const plugin: AgentPluginArtifactModule<SailInput> = await import(
  pathToFileURL(outfile).href
)
assert.equal(plugin.artifact.format, AGENT_PLUGIN_ARTIFACT_FORMAT)
const prepared = plugin.prepare({ wind: 'gale' })
assert.equal(prepared.packageDigest, plugin.artifact.packageDigest)
assert.deepEqual(
  prepared.instructions.map((instruction) => instruction.text),
  ['Check the rigging before leaving harbor. The wind is gale.'],
)
// The artifact carries the authored bytes; it reads no file when it prepares.
const [skill] = prepared.skills
assert.ok(skill)
for (const file of skill.files)
  assert.deepEqual(
    file.content,
    new Uint8Array(
      await readFile(join(consumer, 'producer/skills/sail-mending', file.path)),
    ),
  )

console.log(
  JSON.stringify({
    build: Object.keys(build).sort(),
    artifact: plugin.artifact,
    artifactDigest: built.digest,
    skillFiles: skill.files.map((file) => file.path),
  }),
)
