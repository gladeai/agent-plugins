import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { z } from 'zod'
import { parseSchema } from '../src/index.ts'
import {
  constructWork,
  defineAct,
  defineObservation,
  defineRequest,
  defineWork,
} from '../src/work.ts'

function assertExactType<A, B>(
  ..._check: [A] extends [B] ? ([B] extends [A] ? [] : [never]) : [never]
): void {}

const present = defineObservation({
  name: 'present',
  input: z.strictObject({}),
  outcome: z.boolean(),
  requires: {},
  execute: async () => false,
})

test('host steps require provider replay and both ordinary answers', () => {
  const request = defineRequest({
    name: 'typed-request',
    input: z.string(),
    result: z.number(),
  })
  const act = defineAct({
    name: 'typed',
    input: z.string().transform(async (value) => value.length),
    attempt: z.string().transform(async (value) => Number(value)),
    observe: present,
    replay: 'never',
    answer: { notSent: '0', answered: '1' },
  })

  const malformed = defineWork(request, (work) => {
    // @ts-expect-error an arbitrary host step has no provider-owned effect policy
    work.use({
      name: 'unsafe',
      performedBy: 'host',
      input: z.string(),
      outcome: z.string(),
    })

    return () => 0
  })
  assert.throws(() => constructWork(malformed), /requires its provider replay/)

  defineWork(request, (work) => {
    const typed = work.use(act)

    return (input) => {
      assertExactType<typeof input, string>()
      // @ts-expect-error a call is asked with the data its schema accepts, not its validated value
      typed(3)

      return typed(input).after((answer) => {
        if (answer.kind === 'provider-outcome') {
          assertExactType<typeof answer.outcome, number>()

          return answer.outcome
        }
        assertExactType<typeof answer.observed, boolean>()

        return typed(input).after(() => 0)
      })
    }
  })

  defineWork(request, (work) => {
    const typed = work.use(act)

    return (input) =>
      typed(input).after(
        // @ts-expect-error what a continuation returns is the request's result, or more work
        (answer) => answer.kind,
      )
  })

  defineWork(request, (work) => {
    const typed = work.use(act)

    return (input) =>
      typed(input).after(
        // @ts-expect-error an object is more work only when a call made it
        () => ({}),
      )
  })

  defineWork(
    request,
    // @ts-expect-error a body that returns an object nothing made asks for no work and has no result
    () => () => ({}),
  )

  const empty = defineRequest({
    name: 'empty-request',
    input: z.string(),
    result: z.strictObject({}),
  })
  defineWork(empty, () => () => ({}))
  defineWork(empty, (work) => {
    const typed = work.use(act)

    return (input) => typed(input).after(() => ({}))
  })

  defineWork(
    request,
    // @ts-expect-error a body that forgets to return its call returns no result
    (work) => {
      const typed = work.use(act)

      return (input) => {
        typed(input).after(() => 0)
      }
    },
  )
})

test('act outcomes await Standard Schema Promises from another realm', async () => {
  const foreign: StandardSchemaV1<string, number> = {
    '~standard': {
      version: 1,
      vendor: 'foreign',
      validate: (value) =>
        runInNewContext('Promise.resolve({value: Number(input)})', {
          input: value,
        }),
    },
  }
  const act = defineAct({
    name: 'foreign',
    input: z.string(),
    attempt: foreign,
    observe: defineObservation({
      name: 'foreign-reading',
      input: z.strictObject({}),
      outcome: foreign,
      requires: {},
      execute: async () => '42',
    }),
    replay: 'never',
    answer: { notSent: '0', answered: '1' },
  })
  assert.deepEqual(
    await parseSchema(act.outcome, { kind: 'provider-outcome', outcome: '43' }),
    { kind: 'provider-outcome', outcome: 43 },
  )
  assert.deepEqual(
    await parseSchema(act.outcome, {
      kind: 'admission-satisfied',
      observed: '42',
    }),
    { kind: 'admission-satisfied', observed: 42 },
  )
})

test('an act reads with a declared observation that is asked nothing, and answers with its outcome', () => {
  const counted = defineObservation({
    name: 'counted',
    input: z.strictObject({}),
    outcome: z.string().transform((raw) => Number(raw)),
    requires: {},
    execute: async () => '3',
  })
  const act = defineAct({
    name: 'count',
    input: z.string(),
    attempt: z.boolean(),
    observe: counted,
    replay: 'never',
    answer: { notSent: false, answered: true },
  })
  const request = defineRequest({
    name: 'count-request',
    input: z.string(),
    result: z.number(),
  })

  defineWork(request, (work) => {
    const count = work.use(act)

    return (asked) =>
      count(asked).after((answer) => {
        if (answer.kind === 'provider-outcome') return 0

        assertExactType<typeof answer.observed, number>()

        return answer.observed
      })
  })

  const keyed = defineObservation({
    name: 'keyed',
    input: z.strictObject({ key: z.string() }),
    outcome: z.string(),
    requires: {},
    execute: async ({ input }) => input.key,
  })
  const asking = () =>
    defineAct({
      name: 'keyed-act',
      input: z.string(),
      attempt: z.boolean(),
      // @ts-expect-error an observation that must be told something is not one a host can read for an act
      observe: keyed,
      replay: 'never',
      answer: { notSent: false, answered: true },
    })

  assert.doesNotThrow(asking)
})
