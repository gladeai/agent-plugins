import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import {
  App,
  isAppProject,
  parseSchema,
  type Requirement,
} from '../src/index.ts'
import {
  connection,
  isKitConnection,
  kitAction,
  performAction,
  type ActionOutcome,
  type AttemptRef,
  type KitActionCall,
  type KitReads,
  type KitRequest,
  type Recalled,
  type Sent,
  type Transport,
  type Withheld,
} from '../src/kit/index.ts'
import {
  defineObservation,
  observeWith,
  type ActionClaim,
  type ActionReview,
  type AnyObservation,
} from '../src/work.ts'

function assertExactType<A, B>(
  ..._check: [A] extends [B] ? ([B] extends [A] ? [] : [never]) : [never]
): void {}

const never = new AbortController().signal
const noteSchema = z.strictObject({ text: z.string() })
type Note = z.infer<typeof noteSchema>

const noteReads = connection('notes', { access: ['getNote'] })

const observeNote = defineObservation({
  name: 'notes.observe-note',
  input: z.strictObject({}),
  outcome: noteSchema,
  requires: { notes: noteReads, project: App.project },

  execute: (_request, { notes, project }) =>
    notes.read('getNote', {
      project: project.target.projectId,
    }) as Promise<Note>,
})

const setNote = kitAction({
  name: 'notes.set-project-note',
  service: 'notes',
  capability: 'setNote',

  input: z.strictObject({ project: z.string(), text: z.string() }),
  observe: observeNote,
  attempt: z.enum(['kept', 'accepted']),
  replay: 'never',
  answer: { notSent: 'kept', answered: 'accepted' },

  review(approved, observed): ActionReview<'note-locked'> {
    assertExactType<typeof approved, { project: string; text: string }>()
    assertExactType<typeof observed, { text: string }>()

    if (observed.text === 'locked')
      return { kind: 'refused', reason: 'note-locked' }

    return { kind: observed.text === approved.text ? 'satisfied' : 'ready' }
  },

  describe: (approved) => ({
    change: `Set the project note to “${approved.text}”.`,
    submits: [{ label: 'Project', value: approved.project }],
    separately: 'Nothing else changes.',
  }),

  request: (approved) => ({
    service: 'notes',
    capability: 'setNote',
    input: { project: approved.project, text: approved.text },
  }),
  effect: (approved) => ({ project: approved.project }),
})

const approved = { project: 'prj_app', text: 'ship it' }
const attempt: AttemptRef = { id: 'attempt-1' }
const READ = 'read getNote {"project":"prj_app"}'

function scripted(
  script: {
    note?: unknown
    observe?: () => Promise<never>
    recall?: Recalled | Error
    claim?: ActionClaim<AttemptRef, Transport> | Error
    send?: Sent | Error
    withheld?: Withheld
  } = {},
) {
  const events: string[] = []
  const claims: { effect: unknown; request: KitRequest }[] = []
  const recalls: { effect: unknown; request: KitRequest }[] = []
  const observed: { observation: AnyObservation; input: unknown }[] = []

  const notes: KitReads = {
    async read(capability, input = {}) {
      events.push(`read ${capability} ${JSON.stringify(input)}`)

      return script.note ?? { text: 'draft' }
    },

    async tryRead() {
      throw new Error('No optional read is scripted.')
    },
  }

  const bind = (requirement: Requirement<unknown>): unknown => {
    if (isKitConnection(requirement)) return notes
    if (isAppProject(requirement))
      return { target: { teamId: 'team_app', projectId: 'prj_app' } }

    throw new Error('This host does not supply that.')
  }

  const call: KitActionCall = {
    async observe(observation, input) {
      events.push('observe')
      observed.push({ observation, input })
      if (script.observe) return script.observe()

      return observeWith(observation, input, bind, never)
    },

    async withheld() {
      events.push('withheld?')

      return script.withheld
    },

    async recall(effect, request) {
      events.push('recall')
      recalls.push({ effect, request })
      if (script.recall instanceof Error) throw script.recall

      return script.recall
    },

    async claim(effect, request) {
      events.push('claim')
      claims.push({ effect, request })
      if (script.claim instanceof Error) throw script.claim

      return script.claim ?? { kind: 'claimed', attempt }
    },

    async send() {
      events.push('send')
      if (script.send instanceof Error) throw script.send

      return script.send ?? { kind: 'answered' }
    },
  }

  return { call, events, claims, recalls, observed }
}

test("an action asks its record, reads, reviews, claims and sends in that order, and Kit's acceptance is the declared answer", async () => {
  const { call, events, claims, recalls } = scripted()

  const outcome = await performAction(setNote, approved, call)

  assertExactType<typeof outcome, ActionOutcome<'note-locked'>>()
  assert.deepEqual(outcome, {
    kind: 'admitted',
    answer: { kind: 'provider-outcome', outcome: 'accepted' },
    attempt,
  })
  assert.deepEqual(events, [
    'recall',
    'observe',
    READ,
    'claim',
    'send',
    'withheld?',
  ])

  const asked = {
    effect: { project: 'prj_app' },
    request: { service: 'notes', capability: 'setNote', input: approved },
  }
  assert.deepEqual(recalls, [asked])
  assert.deepEqual(claims, [asked])
})

test('a request that never left the host is the other declared answer', async () => {
  const { call } = scripted({ send: { kind: 'not-sent' } })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'admitted',
    answer: { kind: 'provider-outcome', outcome: 'kept' },
    attempt,
  })
})

test('a reading that already shows the change answers with that reading, and nothing is claimed or sent', async () => {
  const { call, events } = scripted({ note: { text: 'ship it' } })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'admitted',
    answer: { kind: 'admission-satisfied', observed: { text: 'ship it' } },
  })
  assert.deepEqual(events, ['recall', 'observe', READ, 'withheld?'])
})

test("the package's own refusal stops with its reason, and nothing is claimed or sent", async () => {
  const { call, events } = scripted({ note: { text: 'locked' } })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'refused',
    reason: 'note-locked',
  })
  assert.deepEqual(events, ['recall', 'observe', READ])
})

test('the action reads with the observation it names, asked nothing, and each call reads again', async () => {
  const first = scripted()
  const second = scripted({ note: { text: 'ship it' } })

  await performAction(setNote, approved, first.call)
  const later = await performAction(setNote, approved, second.call)

  assert.equal(setNote.observe, observeNote)
  assert.deepEqual(first.observed, [{ observation: observeNote, input: {} }])
  assert.ok(first.events.includes(READ))

  assert.deepEqual(second.observed, [{ observation: observeNote, input: {} }])
  assert.ok(second.events.includes(READ))
  assert.deepEqual(later, {
    kind: 'admitted',
    answer: { kind: 'admission-satisfied', observed: { text: 'ship it' } },
  })
})

test('review reads the validated reading, the work is answered with the supplied one, and neither schema runs twice', async () => {
  const validated: string[] = []
  const reviewed: unknown[] = []

  const marked = defineObservation({
    name: 'notes.observe-marked',
    input: z.strictObject({}).transform(() => {
      validated.push('input')

      return { asked: 'nothing' }
    }),
    outcome: noteSchema.transform((note) => {
      validated.push('outcome')

      return { text: `${note.text}!` }
    }),
    requires: { notes: noteReads, project: App.project },

    execute({ input }, { notes, project }) {
      assert.deepEqual(input, { asked: 'nothing' })

      return notes.read('getNote', {
        project: project.target.projectId,
      }) as Promise<Note>
    },
  })

  const action = kitAction({
    name: 'notes.mark-project-note',
    service: 'notes',
    capability: 'setNote',
    input: z.strictObject({ project: z.string(), text: z.string() }),
    observe: marked,
    attempt: z.enum(['kept', 'accepted']),
    replay: 'never',
    answer: { notSent: 'kept', answered: 'accepted' },

    review(_approved, reading): ActionReview<'note-locked'> {
      assertExactType<typeof reading, { text: string }>()
      reviewed.push(reading)

      return { kind: 'satisfied' }
    },

    describe: () => ({
      change: 'Mark the note.',
      submits: [],
      separately: 'Nothing else changes.',
    }),
    request: (input) => ({
      service: 'notes',
      capability: 'setNote',
      input: { ...input },
    }),
    effect: (input) => ({ project: input.project }),
  })
  const { call } = scripted({ note: { text: 'ship it' } })

  const outcome = await performAction(action, approved, call)

  assert.deepEqual(reviewed, [{ text: 'ship it!' }])
  assert.deepEqual(outcome, {
    kind: 'admitted',
    answer: { kind: 'admission-satisfied', observed: { text: 'ship it' } },
  })
  assert.deepEqual(validated, ['input', 'outcome'])

  if (outcome.kind !== 'admitted')
    throw new Error('Expected an answer for the work.')
  assert.deepEqual(await parseSchema(action.outcome, outcome.answer), {
    kind: 'admission-satisfied',
    observed: { text: 'ship it!' },
  })
  assert.deepEqual(validated, ['input', 'outcome', 'outcome'])
})

test('an observation that must be told something is not admitted: nothing is read, claimed or sent', async () => {
  const keyed = defineObservation({
    name: 'notes.observe-keyed',
    input: z.strictObject({ project: z.string() }),
    outcome: noteSchema,
    requires: { notes: noteReads },
    execute: ({ input }, { notes }) =>
      notes.read('getNote', { project: input.project }) as Promise<Note>,
  })

  const untyped = kitAction({
    ...setNote,
    observe: keyed as unknown as typeof observeNote,
  })
  const { call, events } = scripted()

  assert.deepEqual(await performAction(untyped, approved, call), {
    kind: 'stopped',
    reason: 'review-unavailable',
  })
  assert.deepEqual(events, ['recall'])
})

test('an observation this host cannot supply stops before any claim, and declaring the action ran nothing', async () => {
  const runner: Requirement<{ run(): Promise<string> }> = {
    provider: 'app-runner',
  }
  let ran = false
  const running = defineObservation({
    name: 'notes.observe-running',
    input: z.strictObject({}),
    outcome: noteSchema,
    requires: { runner },

    async execute(_request, { runner }) {
      ran = true

      return { text: await runner.run() }
    },
  })
  const action = kitAction({ ...setNote, observe: running })
  const { call, events } = scripted()

  assert.deepEqual(events, [])
  assert.deepEqual(await performAction(action, approved, call), {
    kind: 'stopped',
    reason: 'review-unavailable',
  })
  assert.deepEqual(events, ['recall', 'observe'])
  assert.equal(ran, false)
})

for (const [what, script] of [
  [
    'cannot be made',
    {
      observe: async () => {
        throw new Error('The app changed.')
      },
    },
  ],
  ['is not what the action reads', { note: { text: 7, token: 'SECRET' } }],
] as const) {
  test(`a reading that ${what} stops before any claim`, async () => {
    const { call, events } = scripted(script)

    assert.deepEqual(await performAction(setNote, approved, call), {
      kind: 'stopped',
      reason: 'review-unavailable',
    })
    assert.ok(!events.includes('claim'))
    assert.ok(!events.includes('send'))
  })
}

test('a claim that cannot be made stops before anything is sent', async () => {
  const { call, events } = scripted({ claim: new Error('The record is busy.') })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'stopped',
    reason: 'claim-unavailable',
  })
  assert.ok(!events.includes('send'))
})

test("another call's attempt at the same effect blocks this call, and answers nothing about it", async () => {
  const other = { id: 'someone-elses' }
  const { call, events } = scripted({
    claim: { kind: 'existing', attempt: other },
  })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'stopped',
    reason: 'previous-attempt',
    attempt: other,
  })
  assert.ok(!events.includes('send'))
})

for (const evidence of ['started', 'unanswered'] as const) {
  test(`a call whose own attempt is ${evidence} stays unresolved without reading the app, even when the change is there now`, async () => {
    const { call, events } = scripted({
      note: { text: 'ship it' },
      recall: { kind: 'recorded', attempt, evidence },
    })

    const outcome = await performAction(setNote, approved, call)

    assert.deepEqual(outcome, {
      kind: 'stopped',
      reason: 'unanswered',
      attempt,
    })
    assert.equal('answer' in outcome, false)
    assert.deepEqual(events, ['recall'])
  })
}

for (const [evidence, declared] of [
  ['answered', 'accepted'],
  ['not-sent', 'kept'],
] as const) {
  test(`a call whose own attempt was ${evidence} is answered from its record, not from a new reading`, async () => {
    const { call, events } = scripted({
      note: { text: 'locked' },
      recall: { kind: 'recorded', attempt, evidence },
    })

    assert.deepEqual(await performAction(setNote, approved, call), {
      kind: 'admitted',
      answer: { kind: 'provider-outcome', outcome: declared },
      attempt,
    })
    assert.deepEqual(events, ['recall', 'withheld?'])
  })
}

test("a record under this call's name that is not this call's blocks it, and nothing is read or sent", async () => {
  const other = { id: 'not-this-calls' }
  const { call, events } = scripted({
    recall: { kind: 'existing', attempt: other },
  })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'stopped',
    reason: 'previous-attempt',
    attempt: other,
  })
  assert.deepEqual(events, ['recall'])
})

test('a record that cannot be read stops before the app is read, and is not taken for an absent one', async () => {
  const { call, events } = scripted({
    recall: new Error('The record cannot be read.'),
  })

  assert.deepEqual(await performAction(setNote, approved, call), {
    kind: 'stopped',
    reason: 'record-unavailable',
  })
  assert.deepEqual(events, ['recall'])
})

for (const [evidence, expected] of [
  [
    'answered',
    {
      kind: 'admitted',
      answer: { kind: 'provider-outcome', outcome: 'accepted' },
      attempt,
    },
  ],
  [
    'not-sent',
    {
      kind: 'admitted',
      answer: { kind: 'provider-outcome', outcome: 'kept' },
      attempt,
    },
  ],
  ['started', { kind: 'stopped', reason: 'unanswered', attempt }],
  ['unanswered', { kind: 'stopped', reason: 'unanswered', attempt }],
] as const) {
  test(`a call that meets its own ${evidence} attempt only at the claim takes what that left, and never sends`, async () => {
    const { call, events } = scripted({
      claim: { kind: 'recorded', attempt, evidence },
    })

    assert.deepEqual(await performAction(setNote, approved, call), expected)
    assert.ok(!events.includes('send'))
  })
}

for (const [sent, reason] of [
  [{ kind: 'unanswered' }, 'unanswered'],
  [{ kind: 'withheld', why: 'cancelled' }, 'cancelled'],
  [{ kind: 'withheld', why: 'record' }, 'unrecorded'],
] as const) {
  test(`a send that ends ${JSON.stringify(sent)} stops the request with its attempt, and the work is told nothing`, async () => {
    const { call } = scripted({ send: sent })

    const outcome = await performAction(setNote, approved, call)

    assert.deepEqual(outcome, { kind: 'stopped', reason, attempt })
    assert.equal('answer' in outcome, false)
  })
}

const answers = [
  ["Kit's acceptance", {}, attempt],
  ['a request that never left', { send: { kind: 'not-sent' } }, attempt],
  [
    'a recorded acceptance',
    { recall: { kind: 'recorded', attempt, evidence: 'answered' } },
    attempt,
  ],
  [
    'a recorded unsent request',
    { recall: { kind: 'recorded', attempt, evidence: 'not-sent' } },
    attempt,
  ],
  [
    'a reading that already shows the change',
    { note: { text: 'ship it' } },
    undefined,
  ],
] as const

for (const [what, script, made] of answers) {
  test(`${what} is not handed to a call that was cancelled`, async () => {
    const { call, events } = scripted({ ...script, withheld: 'cancelled' })

    const outcome = await performAction(setNote, approved, call)

    assert.deepEqual(outcome, {
      kind: 'stopped',
      reason: 'cancelled',
      ...(made ? { attempt: made } : {}),
    })
    assert.equal('answer' in outcome, false)
    assert.equal(events.at(-1), 'withheld?')
  })

  test(`${what} is not handed to a call whose app or caller changed`, async () => {
    const { call } = scripted({ ...script, withheld: 'authority' })

    const outcome = await performAction(setNote, approved, call)

    assert.deepEqual(outcome, {
      kind: 'stopped',
      reason: 'authority-changed',
      ...(made ? { attempt: made } : {}),
    })
    assert.equal('answer' in outcome, false)
  })
}

for (const which of ['request', 'effect'] as const) {
  test(`a ${which} the package cannot build fails before anything is read, asked of the record or claimed`, async () => {
    const { call, events } = scripted()
    const broken = kitAction({
      ...setNote,
      [which]: () => {
        throw new Error('Not built.')
      },
    })

    await assert.rejects(performAction(broken, approved, call), /Not built\./)
    assert.deepEqual(events, [])
  })
}
