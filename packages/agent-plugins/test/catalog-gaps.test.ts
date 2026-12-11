// Two limits of the current contract that a v0 caller meets when its
// "Available Skills" prose and its catalog come from plugins. Each test pins
// what happens today; neither is the intended behavior.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectAgentPlugins,
  defineAgentPlugin,
  defineInstruction,
  defineSkill,
  finalizeAgentPlugins,
  PackageSnapshot,
  prepareAgentPlugin,
} from '../src/index.ts'

const text = (value: string) => new TextEncoder().encode(value)

const heading = defineInstruction<{ on: boolean }>({
  name: 'available-skills',
  files: [
    { path: 'available-skills.md', content: text('# Available Skills\n') },
  ],
  // Contributes nothing itself: the catalog guidance below is the section.
  prepare: () => null,
})
const listed = defineSkill({
  files: [
    {
      path: 'SKILL.md',
      content: text('---\nname: listed\ndescription: A skill.\n---\n'),
    },
  ],
})
const product = defineAgentPlugin({
  manifest: { name: 'product' },
  instructions: [heading],
  skills: [listed],
  configure: (input: { on: boolean }) => [heading.with(input)],
  // The only authored text the guidance can use is what the definition
  // closed over: the installed bytes.
  catalogGuidance: (_input, catalog) =>
    `${new TextDecoder().decode(heading.file.content).trim()}\n${catalog
      .map((entry) => `- ${entry.name}: ${entry.description}`)
      .join('\n')}`,
})

function finalizeWith(plugin: typeof product) {
  const prepared = prepareAgentPlugin(plugin, { on: true })
  const collection = collectAgentPlugins([
    { plugin: prepared, directory: (name) => `skills/${name}` },
  ])
  return finalizeAgentPlugins(collection, {
    advertised: collection.skills,
    unadvertised: [],
  })
}

test('catalog guidance cannot read the bound plugin’s retained instruction bytes', () => {
  const entries = product.snapshot.files.map(
    ({ path }) => [path, product.snapshot.read(path)] as const,
  )
  const retained = new PackageSnapshot(
    entries.map(([path, bytes]) => [
      path,
      path === 'instructions/available-skills/available-skills.md'
        ? '# Skills (retained A)\n'
        : bytes,
    ]),
  )
  const fromA = finalizeWith(product.withSnapshot(retained))
  const catalogText = fromA.instructions.find(
    (instruction) => instruction.origin.kind === 'catalog',
  )!
  // Retained A's skill description reaches the catalog...
  assert.deepEqual(
    fromA.catalog.map((entry) => entry.description),
    ['A skill.'],
  )
  // ...but its authored heading does not: the guidance has the installed text,
  // and its origin names no retained source.
  assert.equal(catalogText.text, '# Available Skills\n- listed: A skill.')
  assert.deepEqual(catalogText.origin, { kind: 'catalog', plugin: 'product' })
})

test('a skill the host advertises before loading it cannot enter a collection', () => {
  // v0 lists its remote built-in skills from configured names and
  // descriptions and fetches SKILL.md only when the skill is invoked
  // (packages/agent/lib/skills/remote-built-in.ts DEFAULT_REMOTE_SKILL_SOURCES,
  // tools/skill/index.ts). An authored skill is its files; without SKILL.md
  // there is nothing to define.
  assert.throws(
    () => defineSkill({ files: [] }),
    /SKILL\.md: skill files have no SKILL\.md/,
  )
})
