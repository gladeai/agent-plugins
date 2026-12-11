import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { z } from 'zod'
import type { Requirement, Requirements } from '../src/index.ts'
import {
  constructWork,
  defineAct,
  defineObservation,
  defineRequest,
  defineWork,
  isAct,
  isRequest,
  isWorkDefinition,
  observeWith,
  resume,
  start,
  type Call,
  type Invocation,
  type Observe,
  type Supplied,
  type Work,
} from '../src/work.ts'

const never = new AbortController().signal

const unbound = (): never => {
  throw new Error('This observation declared no requirement.')
}

function reading<Outcome extends StandardSchemaV1>(
  name: string,
  outcome: Outcome,
  supplied: Supplied<Outcome>,
) {
  return defineObservation({
    name,
    input: z.strictObject({}),
    outcome,
    requires: {},
    execute: async () => supplied,
  })
}

for (const admitted of ['provider-outcome', 'admission-satisfied'] as const) {
  test(`authored suspension validates raw data at every schema boundary: ${admitted}`, async () => {
    const inputSchema = z.string().transform(async (raw) => Number(raw))
    const request = defineRequest({
      name: 'count',
      input: inputSchema,
      result: z.string().transform(async (raw) => Number(raw) + 1),
    })
    assert.equal(isRequest(request), true)
    assert.equal(isRequest({ name: 'bad' }), false)

    const observation = defineObservation({
      name: 'read',
      input: inputSchema,
      outcome: z.string().transform(async (raw) => Number(raw)),
      requires: {},
      async execute({ input }) {
        return String(input + 1)
      },
    })
    const act = defineAct({
      name: 'act',
      input: z.string().transform(async (raw) => Number(raw)),
      attempt: z.string().transform(async (raw) => Number(raw)),
      observe: reading(
        'act.reading',
        z.string().transform(async (raw) => Number(raw)),
        '0',
      ),
      replay: 'never',
      answer: { notSent: '0', answered: '1' },
    })
    assert.equal(isAct(act), true)
    assert.equal(isAct(observation), false)

    const sequence: string[] = []
    const definition = defineWork(request, (work) => {
      const read = work.use(observation)
      const effect = work.use(act)

      return (count) =>
        read(String(count)).after((observed) => {
          sequence.push('observation')

          return effect(String(observed)).after((answer) => {
            sequence.push('act')

            return String(
              answer.kind === 'provider-outcome'
                ? answer.outcome
                : answer.observed,
            )
          })
        })
    })
    assert.equal(isWorkDefinition(definition), true)
    assert.equal(isWorkDefinition({}), false)

    const plan = constructWork(definition)
    const run: Observe = (planned, input) =>
      observeWith(planned.step, input, unbound, never)

    const paused = await start(plan, '0040', run)
    assert.equal(paused.at, 'act')
    if (paused.at !== 'act') throw new Error('Expected suspension')
    assert.equal(paused.supplied, '41')
    assert.equal(paused.input, 41)

    const answer =
      admitted === 'provider-outcome'
        ? { kind: admitted, outcome: '42' }
        : { kind: admitted, observed: '44' }
    const result = await resume(plan, paused, answer, run)
    assert.deepEqual(result, {
      at: 'completion',
      supplied: admitted === 'provider-outcome' ? '42' : '44',
      report: admitted === 'provider-outcome' ? 43 : 45,
    })
    assert.deepEqual(sequence, ['observation', 'observation', 'act'])
  })
}

interface Shelf {
  readonly values: Record<string, string>
  readonly reads: string[]
}

const shelves: Requirement<Shelf> = { provider: 'shelves' }

const lookup = defineObservation({
  name: 'lookup',
  input: z.strictObject({ key: z.string() }),
  outcome: z.string(),
  requires: { shelf: shelves },
  async execute({ input }, { shelf }) {
    shelf.reads.push(input.key)

    return shelf.values[input.key] ?? 'missing'
  },
})

const write = defineAct({
  name: 'write',
  input: z.strictObject({ value: z.string() }),
  attempt: z.strictObject({ wrote: z.string() }),
  observe: reading('write.reading', z.strictObject({ had: z.string() }), {
    had: 'kept',
  }),
  replay: 'never',
  answer: { notSent: { wrote: 'nothing' }, answered: { wrote: 'accepted' } },
})

const report = defineRequest({
  name: 'report',
  input: z.strictObject({ key: z.string() }),
  result: z.strictObject({
    key: z.string(),
    found: z.string(),
    wrote: z.string(),
    again: z.string(),
  }),
})

type Report = z.infer<typeof report.result>

function lookupAndWrite(follow: (wrote: string) => void = () => {}) {
  return defineWork(report, (work) => {
    const read = work.use(lookup)
    const effect = work.use(write)

    return (asked) =>
      read(asked).after((found) =>
        effect({ value: found }).after((answer) => {
          const wrote =
            answer.kind === 'provider-outcome'
              ? answer.outcome.wrote
              : answer.observed.had
          follow(wrote)

          return read(asked).after((again) => ({
            key: asked.key,
            found,
            wrote,
            again,
          }))
        }),
      )
  })
}

function accessTo(values: Record<string, string>) {
  const access: Shelf = { values, reads: [] }
  const observe: Observe = (planned, input) =>
    observeWith(planned.step, input, () => access, never)

  return { access, observe }
}

test('earlier input and answers reach the result as ordinary values', async () => {
  const plan = constructWork(lookupAndWrite())
  const { access, observe } = accessTo({ a: 'first' })

  const paused = await start(plan, { key: 'a' }, observe)
  if (paused.at !== 'act') throw new Error('Expected the write')
  assert.deepEqual(paused.supplied, { value: 'first' })
  assert.equal(paused.step, write)

  access.values.a = 'second'
  const finished = await resume(
    plan,
    paused,
    { kind: 'provider-outcome', outcome: { wrote: 'w' } },
    observe,
  )

  assert.deepEqual(finished, {
    at: 'completion',
    supplied: { key: 'a', found: 'first', wrote: 'w', again: 'second' },
    report: { key: 'a', found: 'first', wrote: 'w', again: 'second' },
  })
  assert.deepEqual(access.reads, ['a', 'a'])
  assert.deepEqual(
    plan.steps.map((each) => each.name),
    ['lookup', 'write', 'report.completed'],
  )
})

test("a retained history is read again without performing anything, and must be the work's own", () => {
  const plan = constructWork(lookupAndWrite())
  const [read, effect] = plan.steps
  const history: Invocation = {
    input: { key: 'a' },
    answered: [
      { slot: read!.slot, supplied: { key: 'a' }, outcome: 'first' },
      {
        slot: effect!.slot,
        supplied: { value: 'first' },
        outcome: { kind: 'provider-outcome', outcome: { wrote: 'w' } },
      },
    ],
  }

  assert.deepEqual(plan.follow(history), {
    slot: read!.slot,
    input: { key: 'a' },
  })
  assert.deepEqual(
    plan.follow({ ...history, answered: history.answered.slice(0, 1) }),
    {
      slot: effect!.slot,
      input: { value: 'first' },
    },
  )

  const asked = (supplied: unknown): Invocation => ({
    ...history,
    answered: [history.answered[0]!, { ...history.answered[1]!, supplied }],
  })
  assert.throws(
    () => plan.follow(asked({ value: 'other' })),
    /a different call of write/,
  )
  assert.throws(
    () =>
      plan.follow({
        ...history,
        answered: [{ ...history.answered[0]!, slot: effect!.slot }],
      }),
    /calls lookup where its record has a different call of write/,
  )

  const complete: Invocation = {
    ...history,
    answered: [
      ...history.answered,
      { slot: read!.slot, supplied: { key: 'a' }, outcome: 'second' },
    ],
  }
  assert.equal(plan.follow(complete).slot, plan.completion.slot)
  assert.throws(
    () =>
      plan.follow({
        ...complete,
        answered: [...complete.answered, complete.answered[2]!],
      }),
    /completes where its record has a call of lookup/,
  )
})

test('two invocations of one plan with equal input stay separate', async () => {
  const plan = constructWork(lookupAndWrite())
  const first = accessTo({ a: 'one' })
  const second = accessTo({ a: 'two' })

  const pausedFirst = await start(plan, { key: 'a' }, first.observe)
  const pausedSecond = await start(plan, { key: 'a' }, second.observe)
  if (pausedFirst.at !== 'act' || pausedSecond.at !== 'act')
    throw new Error('Expected two writes')

  const finishedSecond = await resume(
    plan,
    pausedSecond,
    { kind: 'admission-satisfied', observed: { had: 'kept' } },
    second.observe,
  )
  const finishedFirst = await resume(
    plan,
    pausedFirst,
    { kind: 'provider-outcome', outcome: { wrote: 'sent' } },
    first.observe,
  )

  assert.equal(finishedFirst.at, 'completion')
  if (finishedFirst.at === 'completion') {
    assert.deepEqual(finishedFirst.report, {
      key: 'a',
      found: 'one',
      wrote: 'sent',
      again: 'one',
    })
  }
  assert.equal(finishedSecond.at, 'completion')
  if (finishedSecond.at === 'completion') {
    assert.deepEqual(finishedSecond.report, {
      key: 'a',
      found: 'two',
      wrote: 'kept',
      again: 'two',
    })
  }
})

test('a continuation that throws asks for nothing, and its act can still be answered', async () => {
  let failing = true
  const plan = constructWork(
    lookupAndWrite(() => {
      if (failing) throw new Error('continuation failed')
    }),
  )
  const { access, observe } = accessTo({ a: 'first' })
  const paused = await start(plan, { key: 'a' }, observe)
  if (paused.at !== 'act') throw new Error('Expected the write')

  const answer = {
    kind: 'provider-outcome',
    outcome: { wrote: 'w' },
  } as const
  await assert.rejects(
    resume(plan, paused, answer, observe),
    /continuation failed/,
  )
  assert.deepEqual(access.reads, ['a'])

  failing = false
  const completed = await resume(plan, paused, answer, observe)
  assert.equal(completed.at, 'completion')
  assert.deepEqual(access.reads, ['a', 'a'])
})

test('work is asked for only by returning a call with what follows it', async () => {
  const { observe } = accessTo({ a: 'first' })
  const made: object[] = []
  const returning = (
    mistake: (work: Work<Report>) => (asked: { key: string }) => unknown,
  ) =>
    constructWork(
      defineWork(report, mistake as (work: Work<Report>) => () => Report),
    )

  const forgotten = returning((work) => {
    const read = work.use(lookup)

    return (asked) => {
      made.push(
        read(asked).after(() => ({
          key: asked.key,
          found: '',
          wrote: '',
          again: '',
        })),
      )
    }
  })
  await assert.rejects(
    start(forgotten, { key: 'a' }, observe),
    /expected object/,
  )
  assert.equal(made.length, 1)
  assert.equal('then' in made[0]!, false)

  const bare = returning((work) => {
    const read = work.use(lookup)

    return (asked) => read(asked)
  })
  await assert.rejects(
    start(bare, { key: 'a' }, observe),
    /says what follows its answer/,
  )

  const asynchronous = returning((work) => {
    const read = work.use(lookup)

    return async (asked) =>
      read(asked).after(() => ({
        key: asked.key,
        found: '',
        wrote: '',
        again: '',
      }))
  })
  await assert.rejects(
    start(asynchronous, { key: 'a' }, observe),
    /finish synchronously/,
  )

  let shared: ((asked: { key: string }) => Call<string, Report>) | undefined
  const leaking = () =>
    returning((work) => {
      const read = work.use(lookup)
      shared ??= read

      return (asked) =>
        shared!(asked).after(() => ({
          key: asked.key,
          found: '',
          wrote: '',
          again: '',
        }))
    })
  const firstRun = await start(leaking(), { key: 'a' }, observe)
  assert.equal(firstRun.at, 'completion')
  await assert.rejects(
    start(leaking(), { key: 'a' }, observe),
    /another construction/,
  )
})

test('steps are declared once, under distinct names, while the work is constructed', () => {
  let late: Work<Report> | undefined
  const kept = defineWork(report, (work) => {
    late = work
    const before = work.use(lookup, { as: 'lookup-before' })
    work.use(lookup, { as: 'lookup-after' })

    return (asked) =>
      before(asked).after((found) => ({
        key: asked.key,
        found,
        wrote: '',
        again: '',
      }))
  })

  assert.deepEqual(
    constructWork(kept).steps.map((each) => [each.name, each.step.name]),
    [
      ['lookup-before', 'lookup'],
      ['lookup-after', 'lookup'],
      ['report.completed', 'report.completed'],
    ],
  )
  assert.throws(() => late!.use(write), /only inside its constructor/)

  const twice = defineWork(report, (work) => {
    work.use(lookup)
    const read = work.use(lookup)

    return (asked) =>
      read(asked).after((found) => ({
        key: asked.key,
        found,
        wrote: '',
        again: '',
      }))
  })
  assert.throws(() => constructWork(twice), /Two steps are both named lookup\./)
})

test('an observation is handed a handle for each thing it requires, and for nothing it did not declare', async () => {
  const asked: unknown[] = []
  const other: Requirement<Shelf> = { provider: 'other-shelves' }
  const both = defineObservation({
    name: 'both',
    input: z.strictObject({ key: z.string() }),
    outcome: z.string(),
    requires: { shelf: shelves, other },
    async execute({ input }, { shelf, other, signal }) {
      assert.equal(signal, never)

      return `${shelf.values[input.key]} ${other.values[input.key]}`
    },
  })

  const bind = (requirement: Requirement<unknown>): Shelf => {
    asked.push(requirement)

    return { values: { a: requirement.provider }, reads: [] }
  }

  assert.equal(
    await observeWith(both, { key: 'a' }, bind, never),
    'shelves other-shelves',
  )
  assert.deepEqual(asked, [shelves, other])

  asked.length = 0
  await observeWith(lookup, { key: 'a' }, bind, never)
  assert.deepEqual(asked, [shelves])
})

test('a host that cannot supply a requirement stops the observation before it runs', async () => {
  let ran = false
  const guarded = defineObservation({
    name: 'guarded',
    input: z.strictObject({}),
    outcome: z.string(),
    requires: { shelf: shelves },
    async execute() {
      ran = true

      return 'read'
    },
  })

  const refusing = () => {
    throw new Error('No shelves here.')
  }

  await assert.rejects(
    observeWith(guarded, {}, refusing, never),
    /No shelves here\./,
  )
  assert.equal(ran, false)
})

test('an observation may not name a requirement after the cancellation it is handed', () => {
  const untyped: Requirements = { signal: shelves }
  const taken = () =>
    defineObservation({
      name: 'taken',
      input: z.strictObject({}),
      outcome: z.string(),
      requires: untyped,
      execute: async () => 'read',
    })

  assert.throws(taken, /The observation taken names a requirement `signal`/)
})

test('declaring an act with its observation, and constructing the work that uses both, runs neither', () => {
  const ran: string[] = []
  const schema = (
    name: string,
  ): StandardSchemaV1<Record<string, never>, Record<string, never>> => ({
    '~standard': {
      version: 1,
      vendor: 'counting',

      validate(value) {
        ran.push(`validate ${name}`)

        return { value: value as Record<string, never> }
      },
    },
  })

  const watched = defineObservation({
    name: 'watched',
    input: schema('input'),
    outcome: schema('outcome'),
    requires: { shelf: shelves },
    async execute() {
      ran.push('execute')

      return {}
    },
  })
  const act = defineAct({
    name: 'watched-act',
    input: z.string(),
    attempt: z.string(),
    observe: watched,
    replay: 'never',
    answer: { notSent: 'no', answered: 'yes' },
  })
  const request = defineRequest({
    name: 'watching',
    input: z.string(),
    result: z.string(),
  })

  const plan = constructWork(
    defineWork(request, (work) => {
      const observe = work.use(watched)
      const change = work.use(act)

      return (asked) =>
        observe({}).after(() => change(asked).after(() => asked))
    }),
  )

  assert.equal(act.observe, watched)
  assert.deepEqual(
    plan.steps.map((each) => each.name),
    ['watched', 'watched-act', 'watching.completed'],
  )
  assert.deepEqual(ran, [])
})

test('an act names a declared observation, and nothing else stands in for one', () => {
  const declared = {
    name: 'unread',
    input: z.string(),
    attempt: z.string(),
    replay: 'never',
    answer: { notSent: 'no', answered: 'yes' },
  } as const

  assert.throws(
    // @ts-expect-error a function that reads is not a declared observation
    () => defineAct({ ...declared, observe: async () => 'read' }),
    /names the declared observation/,
  )
  assert.throws(
    // @ts-expect-error an act says which observation its host reads
    () => defineAct(declared),
    /names the declared observation/,
  )

  const request = defineRequest({
    name: 'unread-request',
    input: z.string(),
    result: z.string(),
  })
  const byHand = {
    ...declared,
    performedBy: 'host',
    outcome: z.string(),
  } as unknown as typeof write
  const using = defineWork(request, (work) => {
    work.use(byHand)

    return (asked) => asked
  })

  assert.throws(() => constructWork(using), /its observation/)
})
