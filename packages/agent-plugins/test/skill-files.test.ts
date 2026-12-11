import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  PackageSnapshot,
  contentDigest,
  prepareAgentPlugins,
  preparedSkillFiles,
  type PreparedSelection,
  type PreparedSkill,
  type SkillDecision,
} from '../src/index.ts'

const namespace = 'com.example.delivery'
const entrypoint = 'skills/layout/SKILL.md'
const original =
  '---\nname: layout\ndescription: Layout guidance.\n---\nRead references/guide.md.\n'
const projected = `${original}\nPrepared for this host.\n`
const binary = new Uint8Array([0, 255, 128, 13, 10])

function snapshot(name = 'example', guide = 'Retained guide.') {
  return new PackageSnapshot(
    Object.entries({
      'plugin.json': JSON.stringify({
        $schema: AGENT_PLUGINS_SCHEMA,
        name,
        extensions: { [namespace]: { profile: 'delivery/1' } },
      }),
      [entrypoint]: original,
      'skills/layout/references/guide.md': guide,
      'skills/layout/references/SKILL.md': 'Supporting data, not a skill.',
      'skills/layout/assets/sample.bin': binary,
      'skills/layout-other/reference.md': 'Different prefix.',
      'outside.md': 'Outside the skill.',
    }),
  )
}

function prepare(
  snapshots: readonly PackageSnapshot[],
  decisions: readonly SkillDecision[] = [],
) {
  return prepareAgentPlugins({
    plugins: snapshots.map((snapshot, index) => ({
      origin: `selected:${index}`,
      snapshot,
    })),
    interpreters: [
      {
        namespace,
        profiles: ['delivery/1'],
        code: { name: 'example-author', version: '1.0.0' },
        interpret: () => ({ contributions: [], skills: decisions }),
      },
    ],
    inputs: { [namespace]: {} },
  })
}

function firstSkill(prepared: PreparedSelection): PreparedSkill {
  const skill = prepared.skills[0]
  assert.ok(skill)
  return skill
}

test('delivers prepared entrypoint and exact retained support with canonical provenance', () => {
  const selected = snapshot()
  const prepared = prepare(
    [selected],
    [
      {
        name: 'layout',
        visibility: 'model',
        content: projected,
        reason: 'Host presentation.',
      },
    ],
  )
  const files = preparedSkillFiles(prepared, selected, firstSkill(prepared))
  assert.deepEqual(
    files.map((file) => file.path),
    [
      entrypoint,
      'skills/layout/assets/sample.bin',
      'skills/layout/references/SKILL.md',
      'skills/layout/references/guide.md',
    ],
  )
  for (const file of files) {
    const expected =
      file.path === entrypoint
        ? new TextEncoder().encode(projected)
        : selected.read(file.path)
    assert.deepEqual(file.content, expected)
    assert.equal(file.sha256, contentDigest(expected))
    assert.deepEqual(file.source, selected.reference(file.path))
  }
  assert.equal(selected.readText(entrypoint), original)
  assert.equal(prepared.skills.length, 1, 'nested SKILL.md remains support')
})

test('returned buffers are owned and cannot change retained bytes or later deliveries', () => {
  const selected = snapshot()
  const prepared = prepare([selected])
  const skill = firstSkill(prepared)
  const first = preparedSkillFiles(prepared, selected, skill)
  const expected = first.map((file) => new Uint8Array(file.content))
  for (const file of first) file.content.fill(0)
  const second = preparedSkillFiles(prepared, selected, skill)
  assert.deepEqual(
    second.map((file) => file.content),
    expected,
  )
  assert.equal(selected.readText(entrypoint), original)
  assert.deepEqual(selected.read('skills/layout/assets/sample.bin'), binary)
})

test('a supporting-file-only update cannot replace the retained package', () => {
  const selected = snapshot()
  const updated = snapshot('example', 'New guide.')
  const prepared = prepare([selected])
  const skill = firstSkill(prepared)
  assert.equal(selected.readText(entrypoint), updated.readText(entrypoint))
  assert.throws(
    () => preparedSkillFiles(prepared, updated, skill),
    /selected package does not match/,
  )
})

test('a skill from another preparation cannot reuse this selection', () => {
  const selected = snapshot()
  const first = prepare([selected])
  const second = prepare(
    [selected],
    [{ name: 'layout', visibility: 'model', content: projected }],
  )
  assert.throws(
    () => preparedSkillFiles(first, selected, firstSkill(second)),
    /not a member of this prepared selection/,
  )
})

test('same-named skills retain separate package ownership and qualified identities', () => {
  const first = snapshot('first', 'First package support.')
  const second = snapshot('second', 'Second package support.')
  const prepared = prepare([first, second])
  const [a, b] = prepared.skills
  assert.ok(a && b)
  assert.deepEqual(prepared.ambiguous.layout, ['first:layout', 'second:layout'])
  for (const [selected, skill] of [
    [first, a],
    [second, b],
  ] as const) {
    const files = preparedSkillFiles(prepared, selected, skill)
    const guide = files.find((file) => file.path.endsWith('/guide.md'))
    assert.ok(guide)
    assert.equal(guide.source.packageDigest, selected.digest)
    assert.deepEqual(guide.content, selected.read(guide.path))
  }
  assert.throws(
    () => preparedSkillFiles(prepared, second, a),
    /selected package does not match/,
  )
})

test('omitted skills cannot be delivered and explicit-only skills keep their visibility', () => {
  const selected = snapshot()
  const ordinary = prepare([selected])
  const omitted = prepare(
    [selected],
    [{ name: 'layout', visibility: 'omitted', reason: 'Unavailable here.' }],
  )
  assert.throws(
    () => preparedSkillFiles(omitted, selected, firstSkill(ordinary)),
    /not a member of this prepared selection/,
  )
  const explicit = prepare(
    [selected],
    [{ name: 'layout', visibility: 'explicit' }],
  )
  const skill = firstSkill(explicit)
  assert.ok(preparedSkillFiles(explicit, selected, skill).length > 0)
  assert.equal(skill.visibility, 'explicit')
})

test('inconsistent entrypoints and content hashes fail before files are returned', () => {
  const selected = snapshot()
  const prepared = prepare([selected])
  const skill = firstSkill(prepared)
  const invalidSkills: readonly PreparedSkill[] = [
    { ...skill, content: projected },
    { ...skill, skill: { ...skill.skill, directory: 'skills' } },
    {
      ...skill,
      skill: { ...skill.skill, file: selected.reference('outside.md') },
    },
    { ...skill, skill: { ...skill.skill, sha256: '0'.repeat(64) } },
  ]
  for (const invalid of invalidSkills) {
    assert.throws(
      () =>
        preparedSkillFiles(
          { ...prepared, skills: [invalid] },
          selected,
          invalid,
        ),
      /canonical entrypoint do not agree|does not match its hash/,
    )
  }
})
