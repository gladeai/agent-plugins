// Instructions authored as files their modules own, static or typed, read
// unchanged and keeping their origin from preparation through finalization.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectAgentPlugins,
  defineAgentPlugin,
  defineInstruction,
  defineSkill,
  finalizeAgentPlugins,
  loadPlugin,
  PackageSnapshot,
  prepareAgentPlugin,
  prepareAgentPlugins,
  readCopilotComponents,
} from '../src/index.ts'

const text = (value: string) => new TextEncoder().encode(value)
const file = (path: string, body: string) => [{ path, content: text(body) }]

// Agent's core prompt is plain Markdown imported raw, with no frontmatter
// (vercel/agents apps/omniagent/src/agent/main/prompts.ts:18 at 7c9e0c20),
// reduced here to the lines its web-tools rewrite (prompts.ts:40–59) touches.
const original =
  '# Role\n\nUse WebSearch for current facts.\nUse the sandbox for code.\nUse WebFetch to read a page.\n'
const core = defineInstruction<{ webTools: boolean }>({
  name: 'core',
  files: file('system.prompt.md', original),
  prepare: ({ text }, { webTools }) =>
    webTools
      ? text.trim()
      : text
          .trim()
          .split('\n')
          .filter((line) => !/\b(?:WebSearch|WebFetch)\b/.test(line))
          .join('\n'),
})
const conduct = defineInstruction({
  name: 'conduct',
  files: file('conduct.md', 'Be direct.\n'),
})
const guided = defineSkill<{ on: boolean }>({
  files: file(
    'SKILL.md',
    '---\nname: guided\ndescription: A guided skill.\n---\n',
  ),
  prepare: (_skill, { on }) => ({
    available: on,
    ...(on && { instruction: 'Guided is on.' }),
  }),
})
const product = defineAgentPlugin({
  manifest: { name: 'product' },
  instructions: [core, conduct],
  skills: [guided],
  configure: ({ tools }: { tools: ReadonlySet<string> }) => [
    core.with({ webTools: tools.has('WebSearch') }),
    guided.with({ on: tools.has('Guide') }),
  ],
  catalogGuidance: (_input, catalog) =>
    `Listed: ${catalog.map((e) => e.name).join(', ')}`,
})

test('static and dynamic instructions, skill instructions and catalog guidance keep distinct origins', () => {
  const prepared = prepareAgentPlugin(product, { tools: new Set(['Guide']) })
  const other = prepareAgentPlugin(
    defineAgentPlugin({ manifest: { name: 'other' }, instructions: [conduct] }),
  )
  const collection = collectAgentPlugins([
    { plugin: prepared, directory: (s) => `/skills/${s}` },
    { plugin: other, directory: (s) => `/o/${s}` },
  ])
  const finalized = finalizeAgentPlugins(collection, {
    advertised: collection.skills,
    unadvertised: [],
  })
  const digest = prepared.packageDigest
  assert.deepEqual(
    finalized.instructions.map(({ origin, text, plugin }) => [
      origin,
      text,
      plugin,
    ]),
    [
      [
        {
          kind: 'instruction',
          plugin: 'product',
          name: 'core',
          source: {
            packageDigest: digest,
            path: 'instructions/core/system.prompt.md',
          },
        },
        '# Role\n\nUse the sandbox for code.',
        prepared,
      ],
      [
        {
          kind: 'instruction',
          plugin: 'product',
          name: 'conduct',
          source: {
            packageDigest: digest,
            path: 'instructions/conduct/conduct.md',
          },
        },
        'Be direct.\n',
        prepared,
      ],
      [
        { kind: 'skill', plugin: 'product', name: 'guided' },
        'Guided is on.',
        prepared,
      ],
      [
        {
          kind: 'instruction',
          plugin: 'other',
          name: 'conduct',
          source: {
            packageDigest: other.packageDigest,
            path: 'instructions/conduct/conduct.md',
          },
        },
        'Be direct.\n',
        other,
      ],
      [{ kind: 'catalog', plugin: 'product' }, 'Listed: guided', prepared],
    ],
  )
  // Fresh facts change only what depends on them.
  const withWeb = prepareAgentPlugin(product, { tools: new Set(['WebSearch']) })
  assert.deepEqual(
    withWeb.instructions.map((i) => i.text),
    [original.trim(), 'Be direct.\n'],
  )
})

test('a dynamic instruction can contribute nothing for a call', () => {
  const planning = defineInstruction<{ planTools: boolean }>({
    name: 'planning-unavailable',
    files: file(
      'planning.md',
      'No Plan can be created or approved in this session.\n',
    ),
    prepare: ({ text }, { planTools }) => (planTools ? null : text),
  })
  const plugin = defineAgentPlugin({
    manifest: { name: 'p' },
    instructions: [planning],
    configure: (input: { planTools: boolean }) => [planning.with(input)],
  })
  assert.deepEqual(
    prepareAgentPlugin(plugin, { planTools: true }).instructions,
    [],
  )
  assert.equal(
    prepareAgentPlugin(plugin, { planTools: false }).instructions[0]!.text,
    'No Plan can be created or approved in this session.\n',
  )
})

test('the authored file is shipped and read whole; nothing is parsed out of it', () => {
  // Frontmatter in an authored file is part of its text. Renaming the file or
  // the instruction does not change how it is read.
  const body = '---\napplyTo: "**"\n---\nKeep this header.\n'
  for (const path of ['notes.instructions.md', 'notes.md', 'NOTES']) {
    const notes = defineInstruction({ name: 'notes', files: file(path, body) })
    const plugin = defineAgentPlugin({
      manifest: { name: 'p' },
      instructions: [notes],
    })
    const [prepared] = prepareAgentPlugin(plugin).instructions
    assert.equal(prepared!.text, body)
    assert.ok(prepared!.origin.kind === 'instruction')
    assert.deepEqual(
      plugin.snapshot.dereference(prepared!.origin.source),
      text(body),
      'source bytes are the authored bytes',
    )
    assert.equal(prepared!.origin.source.path, `instructions/notes/${path}`)
    // It is not a Copilot rule, so the package loader does not read it as one.
    assert.deepEqual(
      readCopilotComponents(loadPlugin(plugin.snapshot)).rules,
      [],
    )
    assert.equal(loadPlugin(plugin.snapshot).diagnostics.length, 0)
  }
})

test('Copilot rules in an ordinary package stay with the package loader', () => {
  // A retained package may carry Copilot rules. The authored plugin prepares
  // only its own instructions; the loader reads the rules as before.
  const entries = product.snapshot.files.map(
    (f) =>
      [f.path, product.snapshot.read(f.path)] as [string, Uint8Array | string],
  )
  const withRule = new PackageSnapshot([
    ...entries,
    [
      'com.github.copilot/rules/review.instructions.md',
      '---\napplyTo: "**"\n---\nReview.\n',
    ],
  ])
  const prepared = prepareAgentPlugin(product.withSnapshot(withRule), {
    tools: new Set<string>(),
  })
  assert.deepEqual(
    prepared.instructions.map(
      (i) => i.origin.kind === 'instruction' && i.origin.name,
    ),
    ['core', 'conduct'],
  )
  assert.deepEqual(
    readCopilotComponents(loadPlugin(withRule)).rules.map((r) => [
      r.path,
      r.content,
    ]),
    [['com.github.copilot/rules/review.instructions.md', 'Review.\n']],
  )
  const legacy = prepareAgentPlugins({
    plugins: [{ origin: 'bundled:product', snapshot: withRule }],
    interpreters: [],
    inputs: {},
    bareSkillNames: 'unique',
  })
  assert.deepEqual(
    legacy.contributions
      .filter((c) => c.placement === 'instructions')
      .map((c) => c.content),
    ['Review.\n'],
  )
})

test('authoring and retained-bytes checks for instructions', () => {
  assert.throws(
    () => defineInstruction({ name: 'x', files: [] }),
    /instructions\/x: an instruction is exactly one file/,
  )
  for (const name of ['', 'a/b', '.', '..'])
    assert.throws(
      () => defineInstruction({ name, files: file('x.md', 'x') }),
      /instruction name is not one path segment/,
    )
  assert.throws(
    () =>
      defineAgentPlugin({
        manifest: { name: 'p' },
        instructions: [
          conduct,
          defineInstruction({ name: 'conduct', files: file('c.md', 'x') }),
        ],
      }),
    /instructions\/conduct\/conduct\.md: two instructions in this plugin have the same name/,
  )
  assert.throws(
    () => defineAgentPlugin({ manifest: { name: 'p' }, instructions: [core] }),
    /instructions\/core\/system\.prompt\.md: dynamic contribution needs `configure`/,
  )
  const forgets = defineAgentPlugin({
    manifest: { name: 'p' },
    instructions: [core],
    configure: (_: void) => [],
  })
  assert.throws(
    () => prepareAgentPlugin(forgets),
    /instructions\/core\/system\.prompt\.md: dynamic instruction was not configured/,
  )

  // Retained bytes hold exactly the authored instruction files, and their text is what preparation reads.
  const entries = product.snapshot.files.map(
    (f) =>
      [f.path, product.snapshot.read(f.path)] as [string, Uint8Array | string],
  )
  assert.throws(
    () =>
      product.withSnapshot(
        new PackageSnapshot(
          entries.filter(([p]) => p !== 'instructions/conduct/conduct.md'),
        ),
      ),
    /instructions\/conduct\/conduct\.md: instruction is missing/,
  )
  assert.throws(
    () =>
      product.withSnapshot(
        new PackageSnapshot([...entries, ['instructions/core/notes.md', 'x']]),
      ),
    /instructions\/core\/notes\.md: no instruction in this plugin owns this file/,
  )
  const retained = new PackageSnapshot(
    entries.map(([p, c]) => [
      p,
      p === 'instructions/conduct/conduct.md' ? 'Be brief.\n' : c,
    ]),
  )
  const fromA = prepareAgentPlugin(product.withSnapshot(retained), {
    tools: new Set<string>(),
  })
  const conductA = fromA.instructions[1]!
  assert.equal(conductA.text, 'Be brief.\n')
  assert.deepEqual(
    conductA.origin.kind === 'instruction' && conductA.origin.source,
    {
      packageDigest: retained.digest,
      path: 'instructions/conduct/conduct.md',
    },
  )
})
