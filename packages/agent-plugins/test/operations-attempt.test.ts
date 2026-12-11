import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  attempt,
  defineOperation,
  withAttempt,
  type AttemptContext,
  type AttemptLifetime,
  type Requirement,
} from '../src/index.ts'
import { door, knocking, type Door } from './operations-support.ts'

const never = new AbortController().signal

/** Binds every requirement to a door that does what `open` says, and keeps each attempt's context. */
function binding(open: (context: AttemptContext<unknown>) => Promise<string>) {
  const contexts: AttemptContext<unknown>[] = []

  return {
    contexts,
    bind: (
      _requirement: Requirement<unknown>,
      context: AttemptContext<unknown>,
    ): Door => {
      contexts.push(context)

      return { open: () => context.own(open(context)) }
    },
  }
}

test('an operation that finishes hands back its output, and its handles are dead afterwards', async () => {
  const { bind, contexts } = binding(async () => 'opened')

  assert.deepEqual(await attempt(knocking(), { knock: 1 }, bind, never), {
    kind: 'finished',
    output: 'opened',
  })
  assert.equal(contexts[0]!.signal.aborted, true)
})

test('a need the operation catches and returns past is still how the attempt ended', async () => {
  const { bind } = binding(async (context) => context.interrupt('key'))
  const swallowing = knocking(async (_request, { door }) =>
    door.open().catch(() => 'forced'),
  )

  assert.deepEqual(await attempt(swallowing, { knock: 1 }, bind, never), {
    kind: 'interrupted',
    provider: 'doors',
    need: 'key',
  })
})

test("the first need raised is the one reported, and it cancels the attempt's other work", async () => {
  let cancelled = false
  const { bind } = binding(async (context) => {
    if (context.signal.aborted) return 'late'

    context.signal.addEventListener('abort', () => {
      cancelled = true
    })

    return context.interrupt('key')
  })
  const twice = knocking(async (_request, { door }) => {
    const [first] = await Promise.allSettled([door.open(), door.open()])

    return first.status
  })

  const outcome = await attempt(twice, { knock: 1 }, bind, never)
  assert.equal(outcome.kind, 'interrupted')
  if (outcome.kind === 'interrupted') assert.equal(outcome.need, 'key')
  assert.equal(cancelled, true)
})

test('work the operation never awaited is waited for, and its need decides the attempt', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const { bind } = binding(async (context) => {
    await held

    return context.interrupt('key')
  })
  const impatient = knocking(async (_request, { door }) => {
    void door.open()

    return 'premature'
  })

  const outcome = attempt(impatient, { knock: 1 }, bind, never)
  const early = await Promise.race([
    outcome,
    new Promise((resolve) => setTimeout(() => resolve('waiting'), 20)),
  ])
  release()

  assert.equal(early, 'waiting')
  assert.deepEqual(await outcome, {
    kind: 'interrupted',
    provider: 'doors',
    need: 'key',
  })
})

test("an operation's own failure is thrown as it was, after cancelling what it started", async () => {
  let cancelled = false
  const { bind } = binding(
    (context) =>
      new Promise((_resolve, reject) => {
        context.signal.addEventListener('abort', () => {
          cancelled = true
          reject(context.signal.reason)
        })
      }),
  )
  const failing = knocking(async (_request, { door }) => {
    void door.open()
    throw new RangeError('no such door')
  })

  await assert.rejects(
    attempt(failing, { knock: 1 }, bind, never),
    new RangeError('no such door'),
  )
  assert.equal(cancelled, true)
})

test('an operation that throws before it returns a promise fails the same way', async () => {
  let cancelled = false
  const { bind, contexts } = binding(
    (context) =>
      new Promise((_resolve, reject) => {
        context.signal.addEventListener('abort', () => {
          cancelled = true
          reject(context.signal.reason)
        })
      }),
  )
  const throwing = knocking((_request, { door }) => {
    void door.open()
    throw new RangeError('no such door')
  })

  await assert.rejects(
    attempt(throwing, { knock: 1 }, bind, never),
    new RangeError('no such door'),
  )
  assert.equal(cancelled, true)
  assert.equal(contexts[0]!.signal.aborted, true)
})

test("the host's cancellation wins over a need and over a result", async () => {
  const cancellation = new AbortController()
  const { bind } = binding(async (context) => {
    cancellation.abort(new Error('stop'))

    return context.interrupt('key')
  })

  await assert.rejects(
    attempt(knocking(), { knock: 1 }, bind, cancellation.signal),
    new Error('stop'),
  )
  await assert.rejects(
    attempt(knocking(), { knock: 1 }, bind, cancellation.signal),
    new Error('stop'),
  )
})

test('a requirement cannot take the name execution gives the cancellation signal', () => {
  const colliding = {
    ...knocking(),
    requires: { signal: door },
  }

  assert.throws(
    // @ts-expect-error `signal` is reserved in `requires`.
    () => defineOperation(colliding),
    /names a requirement `signal`/,
  )
})

test('host work reports only once what its handles own has settled, and its handles are dead afterwards', async () => {
  const events: string[] = []
  let release!: () => void
  const recording = new Promise<void>((resolve) => {
    release = resolve
  })
  let lifetime!: AttemptLifetime

  const reported = withAttempt(never, async (attempt) => {
    lifetime = attempt
    void attempt.own(recording.then(() => events.push('recorded')))

    return 'stopped waiting'
  }).then((result) => events.push(`reported: ${result}`))

  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(events, [])
  assert.equal(lifetime.signal.aborted, false)

  release()
  await reported

  assert.deepEqual(events, ['recorded', 'reported: stopped waiting'])
  assert.equal(lifetime.signal.aborted, true)
})

test("the host's cancellation reaches host work through its lifetime, and what the work then says is still reported", async () => {
  const cancellation = new AbortController()
  let settled = false
  let started!: () => void
  const running = new Promise<void>((resolve) => {
    started = resolve
  })

  const reported = withAttempt(cancellation.signal, async (attempt) => {
    void attempt.own(
      new Promise<void>((resolve) => {
        attempt.signal.addEventListener('abort', () =>
          setTimeout(() => {
            settled = true
            resolve()
          }, 10),
        )
      }),
    )
    started()

    await new Promise<void>((resolve) =>
      attempt.signal.addEventListener('abort', () => resolve()),
    )

    return { kind: 'stopped', attempt: 'attempt-1' }
  })

  await running
  cancellation.abort()

  assert.deepEqual(await reported, { kind: 'stopped', attempt: 'attempt-1' })
  assert.equal(settled, true)
})

test('host work that fails ends its lifetime, and still waits for what it owned', async () => {
  let cancelled = false
  let settled = false

  const failing = withAttempt(never, async (attempt) => {
    void attempt.own(
      new Promise<void>((resolve) => {
        attempt.signal.addEventListener('abort', () => {
          cancelled = true
          setTimeout(() => {
            settled = true
            resolve()
          }, 10)
        })
      }),
    )

    throw new Error('The work failed.')
  })

  await assert.rejects(failing, /The work failed\./)
  assert.equal(cancelled, true)
  assert.equal(settled, true)
})
