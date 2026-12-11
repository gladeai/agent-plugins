import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defineAgentPlugin,
  defineSkill,
  PackageError,
  prepareAgentPlugin,
  readSkillEntrypoint,
} from '../src/index.ts'

const entrypoint = (policy: string) =>
  `---\nname: review\ndescription: Review a change.\n${policy}---\nReview it.\n`

// Each way of writing the field, and what a reader must conclude from it.
const stated: readonly [policy: string, excluded: boolean][] = [
  ['', false],
  ['disable-model-invocation: false\n', false],
  ['disable-model-invocation: true\n', true],
  ['disable-model-invocation: true # reviewed\n', true],
  ['disable-model-invocation: TRUE\n', true],
  ['"disable-model-invocation": true\n', true],
]
const unreadable: readonly string[] = [
  'disable-model-invocation: yes\n',
  'disable-model-invocation: on\n',
  'disable-model-invocation: 1\n',
  'disable-model-invocation: "true"\n',
  'disable-model-invocation:\n',
  'disable-model-invocation: |\n  true\n',
  'disable-model-invocation: [true]\n',
  'disable-model-invocation: false\ndisable-model-invocation: true\n',
]

test('a SKILL.md states its invocation policy as a YAML boolean or not at all', () => {
  for (const [policy, excluded] of stated)
    assert.deepEqual(
      readSkillEntrypoint(entrypoint(policy), 'skills/review/SKILL.md'),
      {
        name: 'review',
        description: 'Review a change.',
        disableModelInvocation: excluded,
      },
      policy,
    )
  for (const policy of unreadable)
    assert.throws(
      () => readSkillEntrypoint(entrypoint(policy), 'skills/review/SKILL.md'),
      PackageError,
      policy,
    )
})

test('a SKILL.md states its name and description once, as text', () => {
  const read = (frontmatter: string) => () =>
    readSkillEntrypoint(`---\n${frontmatter}---\n`, 'SKILL.md')
  assert.throws(read('description: Review.\n'), /SKILL\.md\.name/)
  assert.throws(read('name: review\n'), /SKILL\.md\.description/)
  assert.throws(read('name: review\ndescription: 3\n'), /description/)
  assert.throws(
    read('name: review\nname: other\ndescription: Review.\n'),
    PackageError,
  )
  assert.throws(() => readSkillEntrypoint('Review it.\n', 'SKILL.md'), /---/)
})

// A dynamic skill's preparation may rewrite SKILL.md. What the prepared skill
// reports must be what the rewritten file states, read just as strictly.
function prepareWith(policy: string) {
  const skill = defineSkill({
    files: [
      { path: 'SKILL.md', content: new TextEncoder().encode(entrypoint('')) },
    ],
    prepare: (_source, rewritten: string) => ({
      available: true,
      entrypoint: rewritten,
    }),
  })
  const plugin = defineAgentPlugin({
    manifest: { name: 'reviewing' },
    skills: [skill],
    configure: (rewritten: string) => [skill.with(rewritten)],
  })
  return prepareAgentPlugin(plugin, entrypoint(policy)).skills[0]
}

test('a prepared SKILL.md keeps a restriction however it is written, or fails', () => {
  for (const [policy, excluded] of stated)
    assert.equal(prepareWith(policy)?.disableModelInvocation, excluded, policy)
  for (const policy of unreadable)
    assert.throws(() => prepareWith(policy), PackageError, policy)
})
