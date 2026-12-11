import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec'
import { z } from 'zod'
import { defineOperation, run } from '../src/index.ts'
import { door, doors, providersOf } from './operations-support.ts'

const approval = {
  title: 'Read',
  progress: 'Reading',
  question: 'Read?',
  subject: () => '',
}
const options = { providers: new Map(), signal: new AbortController().signal }

function assertExactType<A, B>(
  ..._check: [A] extends [B] ? ([B] extends [A] ? [] : [never]) : [never]
): void {}

test('Zod infers parsed input, returned output and presentation, including async transforms', async () => {
  const operation = defineOperation({
    name: 'length',
    description: 'Measure the supplied text.',
    approval,
    requires: {},
    input: z.strictObject({
      text: z.string().transform(async (text) => text.length),
    }),
    output: z.string().transform(async (text) => ({ length: Number(text) })),
    async execute({ input }) {
      assertExactType<typeof input.text, number>()
      return String(input.text)
    },
    present(output) {
      assertExactType<typeof output, { length: number }>()
      return String(output.length)
    },
    presentUnfinished: (reason) => reason,
  })

  assert.deepEqual(operation.inputSchema.properties, {
    text: { type: 'string' },
  })
  assert.deepEqual(await run(operation, { text: 'abcd' }, options), {
    kind: 'finished',
    output: { length: 4 },
  })

  // @ts-expect-error a transformed output is not the declared wire result
  operation.execute = async () => ({ length: 4 })
})

test('a provider-independent Standard Schema implementation needs no Zod adapter', async () => {
  const schema: StandardSchemaV1<string, number> &
    StandardJSONSchemaV1<string, number> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: async (value) =>
        typeof value === 'string'
          ? { value: value.length }
          : { issues: [{ message: 'Expected text.' }] },
      jsonSchema: {
        input: () => ({ type: 'string' }),
        output: () => ({ type: 'number' }),
      },
    },
  }
  const operation = defineOperation({
    name: 'standard',
    description: 'Measure text.',
    approval,
    requires: {},
    input: schema,
    output: z.number(),
    execute: async ({ input }) => input,
    present: String,
    presentUnfinished: String,
  })
  assert.deepEqual(await run(operation, 'hello', options), {
    kind: 'finished',
    output: 5,
  })
  const invalid = await run(operation, 5, options)
  assert.equal(invalid.kind, 'unfinished')
  if (invalid.kind === 'unfinished') {
    assert.equal(invalid.reason, 'invalid-input')
  }
})

test('access retries reuse parsed input without applying its transform to itself', async () => {
  const provider = doors({ needs: ['key'] })
  const seen: number[] = []
  const operation = defineOperation({
    name: 'retry',
    description: 'Read after access.',
    approval,
    requires: { door },
    input: z.object({
      value: z.string().transform(async (value) => value.length),
    }),
    output: z.number(),
    async execute({ input }, { door }) {
      seen.push(input.value)
      await door.open()
      return input.value
    },
    present: String,
    presentUnfinished: String,
  })
  assert.deepEqual(
    await run(
      operation,
      { value: 'abc' },
      { ...options, providers: providersOf(provider) },
    ),
    { kind: 'finished', output: 3 },
  )
  assert.deepEqual(seen, [3, 3])
})

test('async input rejection runs no operation, and invalid returned output is never finished', async () => {
  let executions = 0
  const operation = defineOperation({
    name: 'validate',
    description: 'Validate both boundaries.',
    approval,
    requires: {},
    input: z.string().refine(async (value) => value === 'yes'),
    output: z.number().positive(),
    async execute() {
      executions++
      return -1
    },
    present: String,
    presentUnfinished: String,
  })
  const badInput = await run(operation, 'no', options)
  assert.equal(badInput.kind, 'unfinished')
  if (badInput.kind === 'unfinished')
    assert.equal(badInput.reason, 'invalid-input')
  assert.equal(executions, 0)
  const badOutput = await run(operation, 'yes', options)
  assert.equal(badOutput.kind, 'unfinished')
  if (badOutput.kind === 'unfinished') assert.equal(badOutput.reason, 'failed')
  assert.equal(executions, 1)
})

test('cancellation during async input validation opens no provider and executes nothing', async () => {
  const cancellation = new AbortController()
  const provider = doors()
  const operation = defineOperation({
    name: 'cancel',
    description: 'Cancel during validation.',
    approval,
    requires: { door },
    input: z.string().transform(async (value) => {
      cancellation.abort()
      return value
    }),
    output: z.string(),
    execute: async (_request, { door }) => door.open(),
    present: String,
    presentUnfinished: String,
  })
  const cancelled = await run(operation, 'read', {
    providers: providersOf(provider),
    signal: cancellation.signal,
  })
  assert.equal(cancelled.kind, 'unfinished')
  if (cancelled.kind === 'unfinished')
    assert.equal(cancelled.reason, 'cancelled')
  assert.deepEqual(provider.opened, [])
})
