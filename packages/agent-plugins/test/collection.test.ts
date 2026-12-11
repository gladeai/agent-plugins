import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectAgentPlugins,
  defineAgentPlugin,
  defineSkill,
  finalizeAgentPlugins,
  prepareAgentPlugin,
  type CollectedSkill,
} from '../src/index.ts'

const text = (value: string) => new TextEncoder().encode(value)
const skill = (name: string, extra: Record<string, string> = {}) =>
  defineSkill({
    files: [
      {
        path: 'SKILL.md',
        content: text(
          `---\nname: ${name}\ndescription: The ${name} skill.\n---\n`,
        ),
      },
      ...Object.entries(extra).map(([path, body]) => ({
        path,
        content: text(body),
      })),
    ],
  })
const plugin = (name: string, ...skills: ReturnType<typeof skill>[]) =>
  prepareAgentPlugin(defineAgentPlugin({ manifest: { name }, skills }))
const at = (root: string) => (name: string) => `${root}/${name}`

test('Root reproducer: an outer support file and an inner SKILL.md at the same final path', () => {
  // outer is rooted at /skills/outer and ships nested/SKILL.md;
  // inner is rooted at /skills/outer/nested and ships its own SKILL.md.
  const outer = plugin(
    'outer-plugin',
    skill('outer', { 'nested/SKILL.md': 'outer support\n' }),
  )
  const inner = plugin('inner-plugin', skill('inner'))
  const collection = collectAgentPlugins([
    { plugin: outer, directory: at('/skills') },
    { plugin: inner, directory: () => '/skills/outer/nested' },
  ])
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: collection.skills,
        unadvertised: [],
      }),
    /\/skills\/outer\/nested\/SKILL\.md: claimed by both outer-plugin\/outer and inner-plugin\/inner/,
  )
  // Unadvertised content is checked the same way.
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: [collection.skills[0]!],
        unadvertised: [collection.skills[1]!],
      }),
    /claimed by both/,
  )
})

test('a skill root inside another selected root is refused even without a shared file', () => {
  const collection = collectAgentPlugins([
    { plugin: plugin('a', skill('outer')), directory: at('/skills') },
    {
      plugin: plugin('b', skill('inner')),
      directory: () => '/skills/outer/deeper',
    },
  ])
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: collection.skills,
        unadvertised: [],
      }),
    /\/skills\/outer\/deeper: skill root is inside a\/outer at \/skills\/outer/,
  )
})

test('identical bytes from two owners at one path are still refused', () => {
  const collection = collectAgentPlugins([
    { plugin: plugin('a', skill('same')), directory: at('/skills') },
    { plugin: plugin('b', skill('same')), directory: at('/skills') },
  ])
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: [collection.skills[0]!],
        unadvertised: [collection.skills[1]!],
      }),
    /\/skills\/same\/SKILL\.md: claimed by both a\/same and b\/same/,
  )
  // Selecting only one of them is fine.
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [collection.skills[1]!],
    unadvertised: [],
  })
  assert.equal(finalized.catalog[0]!.plugin, 'b')
})

test('directories must be normalized and consistently absolute or relative', () => {
  const p = plugin('p', skill('s'))
  for (const bad of [
    '/skills//s',
    '/skills/./s',
    '/skills/x/../s',
    '/skills/s/',
    '',
    'skills\\s',
  ])
    assert.throws(
      () => collectAgentPlugins([{ plugin: p, directory: () => bad }]),
      /not a normalized path/,
    )
  const collection = collectAgentPlugins([
    { plugin: p, directory: () => '/abs/s' },
    { plugin: plugin('q', skill('t')), directory: () => 'rel/t' },
  ])
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: collection.skills,
        unadvertised: [],
      }),
    /mix absolute and relative/,
  )
})

test('selection must use the collected skill objects themselves', () => {
  const p = plugin('p', skill('s'))
  const collection = collectAgentPlugins([
    { plugin: p, directory: at('/skills') },
  ])
  const [s] = collection.skills as [CollectedSkill]
  const fabricated = { ...s }
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: [fabricated],
        unadvertised: [],
      }),
    /s: selected skill was not collected by this collection/,
  )
  const stale = collectAgentPlugins([{ plugin: p, directory: at('/skills') }])
    .skills[0]!
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, {
        advertised: [stale],
        unadvertised: [],
      }),
    /not collected by this collection/,
  )
  assert.throws(
    () =>
      finalizeAgentPlugins(collection, { advertised: [s], unadvertised: [s] }),
    /p\/s: skill is selected more than once/,
  )
  assert.throws(
    () =>
      collectAgentPlugins([
        { plugin: p, directory: at('/a') },
        { plugin: p, directory: at('/b') },
      ]),
    /p: plugin is placed more than once/,
  )
})

test('a decorated description keeps the original owner and files', () => {
  const p = plugin('integration', skill('neon', { 'references/db.md': 'db\n' }))
  const collection = collectAgentPlugins([
    { plugin: p, directory: at('skills') },
  ])
  const [neon] = collection.skills as [CollectedSkill]
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [
      {
        skill: neon,
        description:
          'Available from the Neon Marketplace integration. The neon skill.',
      },
    ],
    unadvertised: [],
  })
  assert.deepEqual(
    { ...finalized.catalog[0]!, skill: finalized.catalog[0]!.skill === neon },
    {
      skill: true,
      name: 'neon',
      description:
        'Available from the Neon Marketplace integration. The neon skill.',
      plugin: 'integration',
      path: 'skills/neon/SKILL.md',
    },
  )
  assert.deepEqual(
    finalized.files.map((f) => [f.path, f.skill === neon, f.source.path]),
    [
      ['skills/neon/SKILL.md', true, 'skills/neon/SKILL.md'],
      ['skills/neon/references/db.md', true, 'skills/neon/references/db.md'],
    ],
  )
})

test('only selected skills are emitted; unadvertised ones are marked', () => {
  const collection = collectAgentPlugins([
    {
      plugin: plugin('p', skill('listed'), skill('kept'), skill('dropped')),
      directory: at('/skills'),
    },
  ])
  const [listed, kept] = collection.skills as [CollectedSkill, CollectedSkill]
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [listed],
    unadvertised: [kept],
  })
  assert.deepEqual(
    finalized.files.map((f) => [f.path, f.advertised]),
    [
      ['/skills/listed/SKILL.md', true],
      ['/skills/kept/SKILL.md', false],
    ],
  )
})

test('a plugin with no skills still contributes catalog guidance', () => {
  const guide = prepareAgentPlugin(
    defineAgentPlugin({
      manifest: { name: 'prompt-only' },
      skills: [],
      catalogGuidance: (catalog) => `${catalog.length} skills`,
    }),
  )
  const collection = collectAgentPlugins([
    { plugin: guide, directory: at('/skills') },
    { plugin: plugin('p', skill('one')), directory: at('/skills') },
  ])
  const finalized = finalizeAgentPlugins(collection, {
    advertised: collection.skills,
    unadvertised: [],
  })
  assert.deepEqual(finalized.instructions, [
    {
      origin: { kind: 'catalog', plugin: 'prompt-only' },
      text: '1 skills',
      plugin: guide,
    },
  ])
})

test('catalog guidance runs after selection, over the selected catalog', () => {
  const seen: string[][] = []
  const guide = prepareAgentPlugin(
    defineAgentPlugin({
      manifest: { name: 'guide' },
      skills: [skill('own')],
      configure: (_: { list: boolean }) => [],
      catalogGuidance: ({ list }, catalog) => {
        seen.push(catalog.map((entry) => entry.name))
        return list
          ? catalog
              .map((entry) => `- ${entry.name}: ${entry.description}`)
              .join('\n')
          : null
      },
    }),
    { list: true },
  )
  const other = plugin('other', skill('picked'), skill('skipped'))
  const collection = collectAgentPlugins([
    { plugin: guide, directory: at('/skills') },
    { plugin: other, directory: at('/skills') },
  ])
  assert.deepEqual(seen, [], 'not rendered at preparation or collection')
  const picked = collection.skills.find((s) => s.name === 'picked')!
  const own = collection.skills.find((s) => s.name === 'own')!
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [picked, own],
    unadvertised: [],
  })
  assert.deepEqual(seen, [['picked', 'own']])
  assert.deepEqual(finalized.instructions, [
    {
      origin: { kind: 'catalog', plugin: 'guide' },
      text: '- picked: The picked skill.\n- own: The own skill.',
      plugin: guide,
    },
  ])
})

test('one plugin’s catalog guidance cannot change the catalog the next one sees', () => {
  // Root's reproducer at f9e1d5e: the first callback emptied the shared array.
  const seen: {
    length: number
    names: string[]
    spliceError?: string
    renameError?: string
  }[] = []
  const mutator = prepareAgentPlugin(
    defineAgentPlugin({
      manifest: { name: 'mutator' },
      skills: [],
      catalogGuidance: (catalog) => {
        const attempt: (typeof seen)[number] = {
          length: catalog.length,
          names: catalog.map((e) => e.name),
        }
        try {
          ;(catalog as unknown as unknown[]).splice(0)
        } catch (error) {
          attempt.spliceError = (error as Error).constructor.name
        }
        try {
          ;(catalog[0] as { name: string }).name = 'renamed'
        } catch (error) {
          attempt.renameError = (error as Error).constructor.name
        }
        seen.push(attempt)
        return null
      },
    }),
  )
  const observer = prepareAgentPlugin(
    defineAgentPlugin({
      manifest: { name: 'observer' },
      skills: [skill('kept')],
      catalogGuidance: (catalog) => {
        seen.push({ length: catalog.length, names: catalog.map((e) => e.name) })
        return null
      },
    }),
  )
  const collection = collectAgentPlugins([
    { plugin: mutator, directory: at('/skills') },
    { plugin: observer, directory: at('/skills') },
  ])
  const finalized = finalizeAgentPlugins(collection, {
    advertised: collection.skills,
    unadvertised: [],
  })
  assert.deepEqual(seen, [
    {
      length: 1,
      names: ['kept'],
      spliceError: 'TypeError',
      renameError: 'TypeError',
    },
    { length: 1, names: ['kept'] },
  ])
  assert.deepEqual(
    finalized.catalog.map((entry) => entry.name),
    ['kept'],
  )
})

test('a host-chosen name reaches the catalog and catalog guidance together', () => {
  // VS Code SDK run04: two plugins ship `ai-sdk`; the SDK lists both as
  // `<plugin>:ai-sdk` with each skill's canonical path, in either order.
  const seen: { name: string; path: string }[][] = []
  const guide = prepareAgentPlugin(
    defineAgentPlugin({
      manifest: { name: 'guide' },
      catalogGuidance: (catalog) => {
        seen.push(catalog.map(({ name, path }) => ({ name, path })))
        return catalog.map((e) => `- ${e.name}`).join('\n')
      },
    }),
  )
  const application = plugin(
    'application-guidance',
    skill('ai-sdk', { 'references/streaming.md': 'app\n' }),
  )
  const extension = plugin(
    'vercel-extension',
    skill('ai-sdk', { 'references/streaming.md': 'extension\n' }),
  )
  const placements = [application, extension].map((p) => ({
    plugin: p,
    directory: at(`/plugins/${p.name}/skills`),
  }))
  for (const order of [placements, [...placements].reverse()]) {
    seen.length = 0
    const collection = collectAgentPlugins([
      { plugin: guide, directory: at('/skills') },
      ...order,
    ])
    const finalized = finalizeAgentPlugins(collection, {
      advertised: collection.skills.map((skill) => ({
        skill,
        name: `${skill.plugin.name}:${skill.name}`,
      })),
      unadvertised: [],
    })
    const expected = order.map(({ plugin: p }) => ({
      name: `${p.name}:ai-sdk`,
      path: `/plugins/${p.name}/skills/ai-sdk/SKILL.md`,
    }))
    assert.deepEqual(
      finalized.catalog.map(({ name, path }) => ({ name, path })),
      expected,
    )
    assert.deepEqual(seen, [expected], 'guidance sees the advertised names')
    assert.equal(
      finalized.instructions.at(-1)!.text,
      expected.map((e) => `- ${e.name}`).join('\n'),
    )
    for (const [i, entry] of finalized.catalog.entries()) {
      assert.equal(entry.skill, collection.skills[i])
      assert.equal(entry.skill.name, 'ai-sdk', 'the authored name is kept')
      assert.equal(entry.description, 'The ai-sdk skill.')
      assert.equal(entry.plugin, order[i]!.plugin.name)
    }
    // Files keep their paths, bytes and sources; nothing is renamed.
    assert.deepEqual(
      finalized.files.map((f) => [f.path, f.source.path, f.skill.plugin.name]),
      order.flatMap(({ plugin: p }) => [
        [
          `/plugins/${p.name}/skills/ai-sdk/SKILL.md`,
          'skills/ai-sdk/SKILL.md',
          p.name,
        ],
        [
          `/plugins/${p.name}/skills/ai-sdk/references/streaming.md`,
          'skills/ai-sdk/references/streaming.md',
          p.name,
        ],
      ]),
    )
    for (const f of finalized.files) {
      const prepared = f.skill.plugin.skills[0]!.files.find(
        (file) => `${f.skill.root}/${file.path}` === f.path,
      )!
      assert.deepEqual(f.content, prepared.content)
      assert.equal(f.source, prepared.source)
    }
    assert.ok(Object.isFrozen(finalized.catalog[0]))
  }
})

test('without a chosen name or description the skill’s own are advertised', () => {
  const collection = collectAgentPlugins([
    { plugin: plugin('p', skill('one'), skill('two')), directory: at('/s') },
  ])
  const [one, two] = collection.skills as [CollectedSkill, CollectedSkill]
  const finalized = finalizeAgentPlugins(collection, {
    advertised: [one, { skill: two }],
    unadvertised: [],
  })
  assert.deepEqual(
    finalized.catalog.map(({ name, description }) => [name, description]),
    [
      ['one', 'The one skill.'],
      ['two', 'The two skill.'],
    ],
  )
})

test('an advertised name or description must be a non-empty string', () => {
  const collection = collectAgentPlugins([
    { plugin: plugin('p', skill('one')), directory: at('/s') },
  ])
  const [one] = collection.skills as [CollectedSkill]
  for (const choice of [
    { skill: one, name: '' },
    { skill: one, description: '' },
    { skill: one, name: 42 as unknown as string },
  ])
    assert.throws(
      () =>
        finalizeAgentPlugins(collection, {
          advertised: [choice],
          unadvertised: [],
        }),
      /p\/one: advertised (name|description) must be a non-empty string/,
    )
})

test('separately prepared plugins with one name keep distinct owners', () => {
  // One package prepared twice: same name, same packageDigest, equal origins.
  const tips = defineSkill({
    files: [
      {
        path: 'SKILL.md',
        content: text('---\nname: tips\ndescription: Tips.\n---\n'),
      },
    ],
    prepare: (_: unknown, tone: string) => ({
      available: true,
      instruction: tone,
    }),
  })
  const shared = defineAgentPlugin({
    manifest: { name: 'shared' },
    skills: [tips],
    configure: (tone: string) => [tips.with(tone)],
    catalogGuidance: (tone, catalog) => `${tone}: ${catalog.length}`,
  })
  const calm = prepareAgentPlugin(shared, 'calm')
  const loud = prepareAgentPlugin(shared, 'loud')
  assert.equal(calm.name, loud.name)
  assert.equal(calm.packageDigest, loud.packageDigest)
  const collection = collectAgentPlugins([
    { plugin: calm, directory: at('/a') },
    { plugin: loud, directory: at('/b') },
  ])
  const finalized = finalizeAgentPlugins(collection, {
    advertised: collection.skills,
    unadvertised: [],
  })
  assert.deepEqual(
    finalized.instructions.map((i) => [i.origin, i.text]),
    [
      [{ kind: 'skill', plugin: 'shared', name: 'tips' }, 'calm'],
      [{ kind: 'skill', plugin: 'shared', name: 'tips' }, 'loud'],
      [{ kind: 'catalog', plugin: 'shared' }, 'calm: 2'],
      [{ kind: 'catalog', plugin: 'shared' }, 'loud: 2'],
    ],
    'origins are equal by value across the two preparations',
  )
  assert.deepEqual(
    finalized.instructions.map((i) => i.plugin),
    [calm, loud, calm, loud],
  )
  assert.deepEqual(collection.plugins, [calm, loud])
  assert.deepEqual(
    finalized.catalog.map((e) => [e.plugin, e.skill.plugin === calm, e.path]),
    [
      ['shared', true, '/a/tips/SKILL.md'],
      ['shared', false, '/b/tips/SKILL.md'],
    ],
  )
})
