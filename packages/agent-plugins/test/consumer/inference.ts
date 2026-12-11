import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineInstruction, defineSkill } from '@gladeai/agent-plugins'

interface Input {
  runTests: boolean
}

const files = [
  {
    path: 'SKILL.md',
    content: new TextEncoder().encode(
      '---\nname: testing\ndescription: Run tests.\n---\nRun tests.\n',
    ),
  },
]

const skill = defineSkill({
  files,
  prepare: (source, input: Input) => ({
    available: input.runTests,
    entrypoint: source.entrypoint,
  }),
})

const instruction = defineInstruction({
  name: 'testing',
  files,
  prepare: ({ text }, input: Input) => (input.runTests ? text : null),
})

const staticSkill = defineSkill({ files })
const staticInstruction = defineInstruction({ name: 'testing', files })

test('preparation callbacks infer input while receiving typed source', () => {
  assert.deepEqual(
    skill.with({ runTests: true }).prepare({
      name: 'testing',
      entrypoint: 'Run tests.',
    }),
    { available: true, entrypoint: 'Run tests.' },
  )
  assert.equal(
    instruction.with({ runTests: true }).prepare({
      name: 'testing',
      text: 'Run tests.',
    }),
    'Run tests.',
  )
  assert.equal('with' in staticSkill, false)
  assert.equal('with' in staticInstruction, false)
})

test('definitions passed through a variable retain their dynamic type', () => {
  const prepare = (_source: unknown, input: Input) => ({
    available: input.runTests,
  })
  const skillDefinition = { files, prepare }
  assert.equal(
    defineSkill(skillDefinition).with({ runTests: true }).prepare({
      name: 'testing',
      entrypoint: '',
    }).available,
    true,
  )

  const instructionDefinition = {
    name: 'testing',
    files,
    prepare: (_source: unknown, input: Input) =>
      input.runTests ? 'Run tests.' : null,
  }
  assert.equal(
    defineInstruction(instructionDefinition).with({ runTests: false }).prepare({
      name: 'testing',
      text: '',
    }),
    null,
  )
})

// Checked by tsc; these calls deliberately violate the authoring contract.
export function checkRejectedInputs() {
  // @ts-expect-error The inferred input requires a boolean.
  skill.with({ runTests: 'yes' })
  // @ts-expect-error The inferred input requires runTests.
  instruction.with({})
  // @ts-expect-error Static definitions have no preparation input.
  staticSkill.with({ runTests: true })
  // @ts-expect-error Static definitions have no preparation input.
  staticInstruction.with({ runTests: true })

  defineSkill({
    files,
    prepare: (source, input: Input) => {
      // @ts-expect-error A skill source is typed, not any.
      source.missing()
      return { available: input.runTests }
    },
  })
  defineInstruction({
    name: 'testing',
    files,
    prepare: (source, input: Input) => {
      // @ts-expect-error An instruction source is typed, not any.
      source.missing()
      return input.runTests ? source.text : null
    },
  })
}
