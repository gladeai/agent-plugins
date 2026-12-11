import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isOperation, present, run, type Provider } from '../src/index.ts'
import { doors, knocking, providersOf } from './operations-support.ts'

const never = new AbortController().signal
const knock = { knock: 1 }

test('with nothing in the way, the operation runs once and nobody is asked', async () => {
  const provider = doors()
  const op = knocking()
  assert.equal(isOperation(op), true)
  assert.equal(isOperation({ name: 'bad' }), false)
  const ending = await run(op, knock, {
    providers: providersOf(provider),
    signal: never,
  })

  assert.deepEqual(ending, { kind: 'finished', output: 'opened' })
  assert.equal(present(op, ending), 'The door opened.')
  assert.deepEqual(provider.asked, [])
})

test('each need is arranged once, in turn, and the operation runs again from its input', async () => {
  const provider = doors({ needs: ['key', 'code'] })
  let runs = 0
  const counting = knocking(async ({ input }, { door }) => {
    runs++

    return `${await door.open()} after ${input.knock}`
  })

  assert.deepEqual(
    await run(counting, knock, {
      providers: providersOf(provider),
      signal: never,
    }),
    {
      kind: 'finished',
      output: 'opened after 1',
    },
  )
  assert.deepEqual(provider.asked, ['key', 'code'])
  assert.equal(runs, 3)
})

test('declined and unanswered end the run without another attempt, and are worded apart', async () => {
  const declined = doors({
    needs: ['key'],
    answer: () => ({ kind: 'declined' }),
  })
  const pending = doors({
    needs: ['key'],
    answer: () => ({ kind: 'pending' }),
  })

  const no = await run(knocking(), knock, {
    providers: providersOf(declined),
    signal: never,
  })
  const waiting = await run(knocking(), knock, {
    providers: providersOf(pending),
    signal: never,
  })

  assert.deepEqual(no, {
    kind: 'unfinished',
    reason: 'declined',
    detail: 'The person declined. The key is missing.',
  })
  assert.equal(waiting.kind, 'unfinished')
  if (waiting.kind === 'unfinished') {
    assert.equal(waiting.reason, 'pending')
  }
  assert.match(
    present(knocking(), waiting),
    /^The door stayed shut\. Access has not been confirmed\. The key is missing\./,
  )
  assert.deepEqual(declined.asked, ['key'])
})

test('a need the person already answered is not asked a second time', async () => {
  const stuck = doors({ needs: ['key', 'key'] })
  const ending = await run(knocking(), knock, {
    providers: providersOf(stuck),
    signal: never,
  })

  assert.equal(ending.kind, 'unfinished')
  if (ending.kind === 'unfinished') {
    assert.equal(ending.reason, 'still-required')
  }
  assert.deepEqual(stuck.asked, ['key'])
})

test("a need met without asking does not use up the person's one prompt for it", async () => {
  let answers = 0
  const provider = doors({
    needs: ['key'],
    answer: () => ({ kind: 'arranged', asked: ++answers > 1 }),
  })

  assert.deepEqual(
    await run(knocking(), knock, {
      providers: providersOf(provider),
      signal: never,
    }),
    {
      kind: 'finished',
      output: 'opened',
    },
  )
  assert.deepEqual(provider.asked, ['key', 'key'])
})

test('input the operation does not take, and a provider this host lacks, end before anything runs', async () => {
  const provider = doors()

  assert.deepEqual(
    await run(
      knocking(),
      { knock: 'twice' },
      { providers: providersOf(provider), signal: never },
    ),
    {
      kind: 'unfinished',
      reason: 'invalid-input',
      detail: 'The tool takes a number of knocks.',
    },
  )
  const unsupported = await run(knocking(), knock, {
    providers: new Map(),
    signal: never,
  })
  assert.equal(unsupported.kind, 'unfinished')
  if (unsupported.kind === 'unfinished') {
    assert.equal(unsupported.reason, 'unsupported')
  }
  assert.deepEqual(provider.opened, [])
})

test('cancelling while the person decides ends the run as cancelled', async () => {
  const cancellation = new AbortController()
  const provider = doors({
    needs: ['key'],
    answer() {
      cancellation.abort()

      return { kind: 'arranged', asked: true }
    },
  })

  assert.deepEqual(
    await run(knocking(), knock, {
      providers: providersOf(provider),
      signal: cancellation.signal,
    }),
    {
      kind: 'unfinished',
      reason: 'cancelled',
      detail: 'The request was cancelled.',
    },
  )
})

test("a failure is reported in the provider's words when it knows it, and bounded otherwise", async () => {
  class Jammed extends Error {}
  const provider: Provider<string> = doors({
    explain: (error) =>
      error instanceof Jammed ? 'The lock is jammed.' : undefined,
  })
  const failing = (error: Error) =>
    knocking(async () => {
      throw error
    })
  const options = { providers: providersOf(provider), signal: never }

  assert.deepEqual(await run(failing(new Jammed()), knock, options), {
    kind: 'unfinished',
    reason: 'failed',
    detail: 'The lock is jammed.',
  })

  const long = await run(
    failing(new Error(`no\n door ${'x'.repeat(400)}`)),
    knock,
    options,
  )
  assert.equal(long.kind, 'unfinished')
  if (long.kind === 'unfinished') {
    assert.equal(long.reason, 'failed')
    assert.match(
      long.detail,
      /^It failed before it completed \(no door x+\)\.$/,
    )
    assert.ok(long.detail.length < 340)
  }
})
