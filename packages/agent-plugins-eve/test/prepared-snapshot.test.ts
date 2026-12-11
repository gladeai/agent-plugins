import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareAgentPlugin } from '@gladeai/agent-plugins'
import { instructionsOf, skillsOf, snapshotOf } from './built.ts'
import {
  artifactOf,
  changelogPlugin,
  editable,
  GUIDE,
  prepared,
  rewrite,
  skillEntrypoint,
  testingPlugin,
} from './prepared.ts'

const turnId = 'turn_1'
const snapshot = (plugin: unknown, artifact = artifactOf(prepared())) =>
  snapshotOf({
    artifact,
    input: { runner: 'vitest' },
    prepared: plugin,
    turnId,
  })

test('a snapshot keeps what the plugin prepared and survives JSON unchanged', () => {
  const plugin = prepared()
  const kept = snapshot(plugin)
  assert.deepEqual(kept, {
    format: 1,
    turnId,
    plugin: artifactOf(plugin),
    input: { runner: 'vitest' },
    instructions: [
      {
        origin: plugin.instructions[0]?.origin,
        text: 'Run the tests. This workspace uses vitest.',
      },
    ],
    skills: [
      {
        name: 'add-a-test',
        description: 'Add a test.',
        entrypoint: skillEntrypoint(),
        files: [
          {
            path: 'references/guide.md',
            base64: Buffer.from(GUIDE).toString('base64'),
          },
        ],
      },
    ],
  })
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), kept)
})

test('a snapshot of a plugin without input records no input', () => {
  const plugin = prepared()
  const kept = snapshotOf({
    artifact: artifactOf(plugin),
    prepared: plugin,
    turnId,
  })
  assert.equal('input' in kept, false)
})

test('the longest name a mount could deliver is accepted', () => {
  // 61 characters fit a one-character mount name. Whether a name fits its own
  // mount is eve's check, later: this adapter is not told the mount's name.
  const name = 'a'.repeat(61)
  const plugin = editable(prepared())
  const skill = plugin.skills[0]!
  skill.name = name
  rewrite(
    skill.files[0]!,
    new TextEncoder().encode(
      skillEntrypoint().replace('name: add-a-test', `name: ${name}`),
    ),
  )
  assert.deepEqual(
    snapshot(plugin).skills.map((delivered) => delivered.name),
    [name],
  )
})

test('a skill the plugin marks unavailable is not delivered', () => {
  const plugin = editable(prepared())
  plugin.skills[0]!.available = false
  assert.deepEqual(snapshot(plugin).skills, [])
})

/** A snapshot as a process that has evaluated nothing reads it: from the session's JSON. */
const stored = (kept: ReturnType<typeof snapshot>): typeof kept =>
  JSON.parse(JSON.stringify(kept))

test('a snapshot delivers its instructions in order, as one', () => {
  const plugin = editable(prepared())
  plugin.instructions.push({ origin: null, text: 'Report the result.' })
  assert.equal(
    instructionsOf(stored(snapshot(plugin)))?.content,
    'Run the tests. This workspace uses vitest.\n\nReport the result.',
  )
})

test('a snapshot delivers its skills by name, with the bytes the plugin prepared', () => {
  const skills = skillsOf(stored(snapshot(prepared())))
  assert.ok(skills)
  // A record without a prototype, so a skill may have any name eve allows.
  assert.equal(Object.getPrototypeOf(skills), null)
  assert.deepEqual(Object.keys(skills), ['add-a-test'])
  const skill = skills['add-a-test']!
  assert.equal(skill.description, 'Add a test.')
  assert.equal(skill.content, skillEntrypoint())
  assert.deepEqual(Object.keys(skill.files ?? {}), ['references/guide.md'])
  assert.deepEqual(
    skill.files?.['references/guide.md'],
    Buffer.from(new TextEncoder().encode(GUIDE)),
  )
})

test('a snapshot with nothing of a kind delivers null for it', () => {
  // One instruction, no skill.
  const changelog = prepareAgentPlugin(changelogPlugin)
  const instructionOnly = snapshotOf({
    artifact: { ...artifactOf(changelog), version: '1.0.0' },
    prepared: changelog,
    turnId,
  })
  assert.equal(skillsOf(instructionOnly), null)
  // A static instruction's text is its file's, to the last byte.
  assert.equal(
    instructionsOf(instructionOnly)?.content,
    'Record every change.\n',
  )
  // A skill, no instruction; and a skill that is unavailable is no skill.
  const plugin = editable(prepared())
  plugin.instructions = []
  assert.equal(instructionsOf(snapshot(plugin)), null)
  assert.deepEqual(Object.keys(skillsOf(snapshot(plugin)) ?? {}), [
    'add-a-test',
  ])
  plugin.skills[0]!.available = false
  assert.equal(skillsOf(snapshot(plugin)), null)
})

test('each definition reads only its own part of the snapshot', () => {
  // eve evaluates a mount's instructions and its skills separately, so
  // delivering one must not build the other or decode its files.
  const kept = snapshot(prepared())
  const without = (part: 'instructions' | 'skills') =>
    Object.defineProperty({ ...kept }, part, {
      get: () => assert.fail(`read the snapshot's ${part}`),
    })
  assert.ok(instructionsOf(without('skills')))
  assert.ok(skillsOf(without('instructions')))
})

// The artifact prepares with its own copy of the library, which may be older
// and more lenient than this adapter's. Each case is a SKILL.md that such a
// library would report as unrestricted.
const policies: readonly [stated: string, problem: RegExp | null][] = [
  ['', null],
  ['disable-model-invocation: false\n', null],
  ['disable-model-invocation: False\n', null],
  ['disable-model-invocation: true\n', /does not state/],
  ['disable-model-invocation: true # reviewed\n', /does not state/],
  ['disable-model-invocation: TRUE\n', /does not state/],
  ['"disable-model-invocation": true\n', /does not state/],
  ['disable-model-invocation: yes\n', /cannot verify.*must be a boolean/],
  ['disable-model-invocation: "true"\n', /cannot verify.*must be a boolean/],
  ['disable-model-invocation:\n', /cannot verify.*must be a boolean/],
  ['disable-model-invocation: |\n  true\n', /cannot verify.*must be a boolean/],
  [
    'disable-model-invocation: false\ndisable-model-invocation: true\n',
    /cannot verify/,
  ],
]

test('an invocation restriction the SKILL.md states is never read as absent', () => {
  for (const [stated, problem] of policies) {
    const plugin = editable(prepared())
    rewrite(
      plugin.skills[0]!.files[0]!,
      new TextEncoder().encode(skillEntrypoint(stated)),
    )
    plugin.skills[0]!.disableModelInvocation = false
    if (problem === null)
      assert.equal(snapshot(plugin).skills.length, 1, stated)
    else assert.throws(() => snapshot(plugin), problem, stated)
  }
})

test('an available skill that excludes model invocation is refused', () => {
  const plugin = prepareAgentPlugin(
    testingPlugin({
      entrypoint: skillEntrypoint('disable-model-invocation: true\n'),
    }),
    { runner: 'vitest' },
  )
  assert.equal(plugin.skills[0]?.disableModelInvocation, true)
  assert.throws(
    () => snapshot(plugin, artifactOf(plugin)),
    /model invocation excluded/,
  )
  const unavailable = editable(plugin)
  unavailable.skills[0]!.available = false
  assert.deepEqual(snapshot(unavailable, artifactOf(plugin)).skills, [])
})

/** Another prepared file with the guide's bytes and their digest. */
const guide = () => {
  const file: Record<string, unknown> = { path: 'references/guide.md' }
  rewrite(file, new TextEncoder().encode(GUIDE))
  return file
}

// What a plugin can prepare that eve could not deliver as prepared.
const undeliverable: readonly [
  what: string,
  change: (plugin: ReturnType<typeof editable>) => unknown,
  problem: RegExp,
][] = [
  ['not an object', () => 'prepared', /something other than an object/],
  [
    'catalog guidance',
    (plugin) => Object.assign(plugin, { catalogGuidance: () => null }),
    /catalog-dependent guidance/,
  ],
  [
    'another plugin',
    (plugin) => Object.assign(plugin, { name: 'other-guidance' }),
    /not the mounted artifact/,
  ],
  [
    'another package digest',
    (plugin) =>
      Object.assign(plugin, { packageDigest: `sha256:${'0'.repeat(64)}` }),
    /not the mounted artifact/,
  ],
  [
    'an unknown plugin key',
    (plugin) => Object.assign(plugin, { commands: [] }),
    /"commands" on the plugin, which this adapter does not deliver/,
  ],
  [
    'an unknown instruction key',
    (plugin) => void Object.assign(plugin.instructions[0]!, { role: 'system' }),
    /"role" on instruction 0/,
  ],
  [
    'an instruction without text',
    (plugin) => void delete plugin.instructions[0]!.text,
    /instruction 0 has no text/,
  ],
  [
    'an origin JSON would change',
    (plugin) => void (plugin.instructions[0]!.origin = { at: new Date(0) }),
    /instruction 0's origin that cannot be recorded/,
  ],
  [
    // A list with a missing element: JSON would store the hole as `null`.
    'a missing instruction',
    (plugin) => void (plugin.instructions = Array(1)),
    /prepared instruction 0 is not an object/,
  ],
  [
    'a missing instruction after a valid one',
    (plugin) => void (plugin.instructions.length = 2),
    /prepared instruction 1 is not an object/,
  ],
  [
    'a missing skill',
    (plugin) => void (plugin.skills = Array(1)),
    /prepared skill 0 is not an object/,
  ],
  [
    'a missing file',
    (plugin) => void (plugin.skills[0]!.files.length = 3),
    /a file of skill add-a-test that is not an object/,
  ],
  [
    'an unknown skill key',
    (plugin) =>
      void Object.assign(plugin.skills[0]!, { allowedTools: ['Bash'] }),
    /"allowedTools" on skill 0/,
  ],
  [
    'a name eve cannot use',
    (plugin) => void (plugin.skills[0]!.name = 'añadir'),
    /which eve cannot name under any mount/,
  ],
  [
    // eve allows 64 characters for <mount>__<skill>, and a mount name has at least one.
    'a name too long for any mount',
    (plugin) => void (plugin.skills[0]!.name = 'a'.repeat(62)),
    /which eve cannot name under any mount: .* up to 61 characters/,
  ],
  [
    'an origin that contains itself',
    (plugin) => {
      const origin: Record<string, unknown> = { kind: 'instruction' }
      origin.self = origin
      plugin.instructions[0]!.origin = origin
    },
    /instruction 0's origin that cannot be recorded: instruction 0's origin, at self, refers back to a value that contains it/,
  ],
  [
    'two skills with one name',
    (plugin) => void plugin.skills.push(plugin.skills[0]!),
    /two skills named add-a-test/,
  ],
  [
    'a skill without its policy',
    (plugin) => void delete plugin.skills[0]!.disableModelInvocation,
    /without its availability or invocation policy/,
  ],
  [
    'a description the SKILL.md does not state',
    (plugin) => void (plugin.skills[0]!.description = 'Remove a test.'),
    /with the description "Remove a test\.", but its SKILL\.md states "Add a test\."/,
  ],
  [
    'an unknown file key',
    (plugin) =>
      void Object.assign(plugin.skills[0]!.files[1]!, { mode: 0o755 }),
    /"mode" on a file of skill add-a-test/,
  ],
  [
    'a file without bytes',
    (plugin) => void (plugin.skills[0]!.files[1]!.content = GUIDE),
    /add-a-test\/references\/guide\.md without its bytes/,
  ],
  [
    'a file without the digest of its bytes',
    (plugin) => void delete plugin.skills[0]!.files[1]!.sha256,
    /add-a-test\/references\/guide\.md without the digest of its bytes/,
  ],
  [
    'a SKILL.md without the digest of its bytes',
    (plugin) => void delete plugin.skills[0]!.files[0]!.sha256,
    /add-a-test\/SKILL\.md without the digest of its bytes/,
  ],
  [
    'a digest that is not text',
    (plugin) => void (plugin.skills[0]!.files[1]!.sha256 = 0),
    /without the digest of its bytes/,
  ],
  [
    'bytes that are not the recorded ones',
    (plugin) =>
      void (plugin.skills[0]!.files[1]!.content = new TextEncoder().encode(
        'Other.\n',
      )),
    /do not match its recorded digest/,
  ],
  [
    'a path that leaves the skill',
    (plugin) => void (plugin.skills[0]!.files[1]!.path = '../guide.md'),
    /files eve cannot install/,
  ],
  [
    'an absolute path',
    (plugin) => void (plugin.skills[0]!.files[1]!.path = '/etc/guide.md'),
    /files eve cannot install/,
  ],
  [
    'a Windows path',
    (plugin) =>
      void (plugin.skills[0]!.files[1]!.path = 'references\\guide.md'),
    /files eve cannot install/,
  ],
  [
    'two files at one path',
    (plugin) => void plugin.skills[0]!.files.push({ ...guide() }),
    /files eve cannot install.*duplicate package path/,
  ],
  [
    'a path that is a file and a directory',
    (plugin) =>
      void plugin.skills[0]!.files.push({ ...guide(), path: 'references' }),
    /files eve cannot install.*both a file and a directory/,
  ],
  [
    'no SKILL.md',
    (plugin) => void plugin.skills[0]!.files.shift(),
    /without SKILL\.md/,
  ],
  [
    'a SKILL.md that is not UTF-8',
    (plugin) =>
      rewrite(plugin.skills[0]!.files[0]!, new Uint8Array([0xff, 0xfe])),
    /cannot verify.*UTF-8/,
  ],
]

test('a plugin that prepares what eve cannot deliver fails; nothing is dropped', () => {
  for (const [what, change, problem] of undeliverable) {
    const plugin = editable(prepared())
    const changed = change(plugin) ?? plugin
    assert.throws(
      () => snapshot(changed),
      (error: Error) =>
        error.message.startsWith('Agent Plugin testing-guidance@0.1.0 ') &&
        problem.test(error.message),
      what,
    )
  }
})
