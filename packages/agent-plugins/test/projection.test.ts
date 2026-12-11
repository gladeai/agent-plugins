// Projecting collected skills' files before the host's runtime discovers them,
// then finalizing once with the runtime's actual selection.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  collectAgentPlugins,
  contentDigest,
  defineAgentPlugin,
  defineSkill,
  finalizeAgentPlugins,
  loadPlugin,
  PackageSnapshot,
  prepareAgentPlugin,
  projectAgentPluginFiles,
  type CollectedSkill,
} from '../src/index.ts'

const text = (value: string) => new TextEncoder().encode(value)
const entrypoint = (name: string) =>
  `---\nname: ${name}\ndescription: The ${name} skill.\n---\n`

// An ordinary package, bridged as the Vercel Plugin is: its own snapshot, its digest kept.
const ordinarySnapshot = new PackageSnapshot([
  [
    'plugin.json',
    JSON.stringify({ $schema: AGENT_PLUGINS_SCHEMA, name: 'vercel-extension' }),
  ],
  ['skills/ai-sdk/SKILL.md', entrypoint('ai-sdk')],
  ['skills/ai-sdk/references/streaming.md', 'extension\n'],
  ['skills/vercel-functions/SKILL.md', entrypoint('vercel-functions')],
])
const ordinary = defineAgentPlugin({
  manifest: { name: 'vercel-extension' },
  skills: loadPlugin(ordinarySnapshot).skills.map((skill) =>
    defineSkill({
      files: ordinarySnapshot.files
        .filter((f) => f.path.startsWith(`${skill.directory}/`))
        .map((f) => ({
          path: f.path.slice(skill.directory.length + 1),
          content: ordinarySnapshot.read(f.path),
        })),
    }),
  ),
}).withSnapshot(ordinarySnapshot)

// An authored plugin with a dynamic skill and catalog-dependent guidance.
const aiSdk = defineSkill<{ on: boolean }>({
  files: [
    { path: 'SKILL.md', content: text(entrypoint('ai-sdk')) },
    { path: 'references/streaming.md', content: text('application\n') },
  ],
  prepare: (_, { on }) => ({ available: on }),
})
const catalogs: string[][] = []
const authored = defineAgentPlugin({
  manifest: { name: 'application-guidance' },
  skills: [aiSdk],
  configure: (input: { on: boolean }) => [aiSdk.with(input)],
  catalogGuidance: (_input, catalog) => {
    catalogs.push(catalog.map((e) => `${e.name} -> ${e.path}`))
    return catalog.map((e) => `- ${e.name}`).join('\n')
  },
})

function collect() {
  const placed = [
    prepareAgentPlugin(authored, { on: true }),
    prepareAgentPlugin(ordinary),
  ]
  return collectAgentPlugins(
    placed.map((plugin) => ({
      plugin,
      directory: (skill: string) => `plugins/${plugin.name}/skills/${skill}`,
    })),
  )
}

test('mutating exposed bytes cannot change prepared, projected or finalized files', () => {
  const collection = collect()
  const skill = collection.skills[0]!
  const prepared = skill.plugin.skills[0]!.files[0]!
  const expected = prepared.content
  const digest = prepared.sha256

  prepared.content.fill(0)
  assert.deepEqual(prepared.content, expected)
  assert.equal(contentDigest(prepared.content), digest)

  const projected = projectAgentPluginFiles(collection, [skill])[0]!
  projected.content.fill(1)
  assert.deepEqual(projected.content, expected)
  const projectedAgain = projectAgentPluginFiles(collection, [skill])[0]!
  assert.deepEqual(projectedAgain.content, expected)
  assert.equal(contentDigest(projectedAgain.content), digest)
  assert.equal(projectedAgain.sha256, digest)

  const finalized = finalizeAgentPlugins(collection, {
    advertised: [skill],
    unadvertised: [],
  }).files[0]!
  finalized.content.fill(2)
  assert.deepEqual(finalized.content, expected)
  assert.equal(contentDigest(finalized.content), finalized.sha256)
  assert.equal(finalized.sha256, digest)
})

test('projection runs no catalog guidance; one finalization runs it over the runtime’s names', () => {
  catalogs.length = 0
  const collection = collect()
  const delivered = collection.skills.filter((skill) => skill.available)

  // Before discovery: materialize every delivered skill's files.
  const projected = projectAgentPluginFiles(collection, delivered)
  assert.deepEqual(catalogs, [], 'no catalog callback before selection')
  assert.deepEqual(
    projected.map((f) => [f.path, f.skill.plugin.name, f.source.path]),
    [
      [
        'plugins/application-guidance/skills/ai-sdk/SKILL.md',
        'application-guidance',
        'skills/ai-sdk/SKILL.md',
      ],
      [
        'plugins/application-guidance/skills/ai-sdk/references/streaming.md',
        'application-guidance',
        'skills/ai-sdk/references/streaming.md',
      ],
      [
        'plugins/vercel-extension/skills/ai-sdk/SKILL.md',
        'vercel-extension',
        'skills/ai-sdk/SKILL.md',
      ],
      [
        'plugins/vercel-extension/skills/ai-sdk/references/streaming.md',
        'vercel-extension',
        'skills/ai-sdk/references/streaming.md',
      ],
      [
        'plugins/vercel-extension/skills/vercel-functions/SKILL.md',
        'vercel-extension',
        'skills/vercel-functions/SKILL.md',
      ],
    ],
  )
  assert.equal(
    projected.find((f) => f.skill.plugin.name === 'vercel-extension')!.source
      .packageDigest,
    ordinarySnapshot.digest,
    'the ordinary package keeps its own digest',
  )
  assert.ok(Object.isFrozen(projected) && Object.isFrozen(projected[0]))

  // After discovery (SDK run04 shape): qualified names for the duplicate, and
  // the native Vercel entry shadows the loose vercel-functions, which stays unadvertised.
  const [appAiSdk, extAiSdk, functions] = delivered as [
    CollectedSkill,
    CollectedSkill,
    CollectedSkill,
  ]
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [
      { skill: appAiSdk, name: 'application-guidance:ai-sdk' },
      { skill: extAiSdk, name: 'vercel-extension:ai-sdk' },
    ],
    unadvertised: [functions],
  })
  assert.deepEqual(catalogs, [
    [
      'application-guidance:ai-sdk -> plugins/application-guidance/skills/ai-sdk/SKILL.md',
      'vercel-extension:ai-sdk -> plugins/vercel-extension/skills/ai-sdk/SKILL.md',
    ],
  ])
  assert.deepEqual(
    finalized.instructions.map((i) => [i.origin, i.text]),
    [
      [
        { kind: 'catalog', plugin: 'application-guidance' },
        '- application-guidance:ai-sdk\n- vercel-extension:ai-sdk',
      ],
    ],
  )
  // The finalized files are the projected ones: same paths, bytes, sources and owners.
  assert.deepEqual(
    finalized.files.map(({ path, content, sha256, source, skill }) => ({
      path,
      content,
      sha256,
      source,
      skill,
    })),
    [...projected],
  )
  for (const [i, file] of finalized.files.entries()) {
    assert.deepEqual(file.content, projected[i]!.content)
    assert.equal(file.source, projected[i]!.source)
    assert.equal(file.skill, projected[i]!.skill)
  }
  assert.deepEqual(
    finalized.files.map((f) => f.advertised),
    [true, true, true, true, false],
  )
})

test('projection keeps finalization’s membership, root and path protections', () => {
  const collection = collect()
  const [app, ext] = collection.skills as [CollectedSkill, CollectedSkill]
  const other = collect().skills[0]!
  assert.throws(
    () => projectAgentPluginFiles(collection, [other]),
    /ai-sdk: selected skill was not collected by this collection/,
  )
  assert.throws(
    () => projectAgentPluginFiles(collection, [{ ...app }]),
    /not collected by this collection/,
    'a copied entry is foreign',
  )
  assert.throws(
    () => projectAgentPluginFiles(collection, [app, app]),
    /application-guidance\/ai-sdk: skill is selected more than once/,
  )
  assert.deepEqual(projectAgentPluginFiles(collection, []), [])
  assert.equal(projectAgentPluginFiles(collection, [ext]).length, 2)

  const placed = (
    directory: (skill: string) => string,
    ...names: string[]
  ) => ({
    plugin: prepareAgentPlugin(
      defineAgentPlugin({
        manifest: { name: names.join('+') },
        skills: names.map((name) =>
          defineSkill({
            files: [
              { path: 'SKILL.md', content: text(entrypoint(name)) },
              ...(name === 'outer'
                ? [
                    {
                      path: 'nested/SKILL.md',
                      content: text('outer support\n'),
                    },
                  ]
                : []),
            ],
          }),
        ),
      }),
    ),
    directory,
  })
  // Root's reproducer: an outer support file at an inner skill's SKILL.md.
  const nested = collectAgentPlugins([
    placed((s) => `/skills/${s}`, 'outer'),
    placed(() => '/skills/outer/nested', 'inner'),
  ])
  assert.throws(
    () => projectAgentPluginFiles(nested, nested.skills),
    /\/skills\/outer\/nested\/SKILL\.md: claimed by both outer\/outer and inner\/inner/,
  )
  const deeper = collectAgentPlugins([
    placed((s) => `/skills/${s}`, 'outer'),
    placed(() => '/skills/outer/deeper', 'inner'),
  ])
  assert.throws(
    () => projectAgentPluginFiles(deeper, deeper.skills),
    /\/skills\/outer\/deeper: skill root is inside outer\/outer at \/skills\/outer/,
  )
  const mixed = collectAgentPlugins([
    placed((s) => `/abs/${s}`, 'a'),
    placed((s) => `rel/${s}`, 'b'),
  ])
  assert.throws(
    () => projectAgentPluginFiles(mixed, mixed.skills),
    /mix absolute and relative/,
  )
})
