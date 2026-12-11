import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { parseSchema } from '../src/index.ts'
import {
  admitAction,
  defineAct,
  defineObservation,
  type ActionReview,
} from '../src/work.ts'

/** Whether the article is published already. The host below answers for it. */
const alreadyPublished = defineObservation({
  name: 'article.published',
  input: z.strictObject({}),
  outcome: z.boolean(),
  requires: {},
  execute: async () => false,
})

function publication(
  review: ActionReview<'draft-changed'> = { kind: 'ready' },
) {
  const events: string[] = []
  const action = defineAct({
    name: 'article.publish',
    input: z.string().transform(async (value) => Number(value)),
    attempt: z.boolean(),
    observe: alreadyPublished,
    replay: 'never',
    answer: { notSent: false, answered: true },
    review(
      revision: number,
      published: boolean,
    ): ActionReview<'draft-changed'> {
      assert.equal(revision, 42)
      assert.equal(published, false)
      events.push('review')
      return review
    },
    effect(revision: number) {
      events.push('effect')
      return { revision }
    },
  })
  const host = {
    async observe() {
      events.push('observe')
      return false
    },
    async claim(effect: { revision: number }) {
      events.push('claim')
      assert.equal(effect.revision, 42)
      return { kind: 'claimed' as const, attempt: { id: 'publication-1' } }
    },
  }
  return { action, host, events }
}

test('admission reviews validated input, then describes and claims the effect', async () => {
  const { action, host, events } = publication()
  const approved = await parseSchema(action.input, '0042')
  const result = await admitAction(action, approved, host)

  assert.deepEqual(result, {
    kind: 'claimed',
    attempt: { id: 'publication-1' },
  })
  assert.deepEqual(events, ['observe', 'review', 'effect', 'claim'])
})

for (const review of [
  { kind: 'refused', reason: 'draft-changed' },
  { kind: 'satisfied' },
] as const) {
  test(`${review.kind} review never claims or computes an effect`, async () => {
    const { action, host, events } = publication(review)
    const result = await admitAction(action, 42, host)

    assert.deepEqual(
      result,
      review.kind === 'satisfied'
        ? { kind: 'satisfied', observed: false }
        : review,
    )
    assert.deepEqual(events, ['observe', 'review'])
  })
}

test('failed observation makes no review or claim', async () => {
  const { action, host, events } = publication()
  const result = await admitAction(action, 42, {
    ...host,
    async observe() {
      throw new Error('Unavailable')
    },
  })

  assert.deepEqual(result, { kind: 'unavailable', stage: 'observation' })
  assert.deepEqual(events, [])
})

test('claim failure never produces an admitted attempt', async () => {
  const { action, host } = publication()
  const result = await admitAction(action, 42, {
    ...host,
    async claim() {
      throw new Error('Effect outside host authority')
    },
  })

  assert.deepEqual(result, { kind: 'unavailable', stage: 'claim' })
})

test('a competing claim retains the existing attempt identity', async () => {
  const { action, host, events } = publication()
  const existing = { id: 'another-attempt' }
  const result = await admitAction(action, 42, {
    ...host,
    async claim() {
      return { kind: 'existing', attempt: existing }
    },
  })

  assert.deepEqual(result, { kind: 'existing', attempt: existing })
  if (result.kind !== 'existing') throw new Error('Expected competing claim')
  assert.equal(result.attempt, existing)
  assert.deepEqual(events, ['observe', 'review', 'effect'])
})

for (const malformed of [undefined, null, { kind: 'changed' }]) {
  test(`an invalid review (${JSON.stringify(malformed)}) never claims`, async () => {
    const { action, host, events } = publication()
    const invalid: typeof action = {
      ...action,
      // @ts-expect-error exercise an untyped package returning an invalid review
      review: () => malformed,
    }
    const result = await admitAction(invalid, 42, host)

    assert.deepEqual(result, { kind: 'unavailable', stage: 'observation' })
    assert.deepEqual(events, ['observe'])
  })
}
