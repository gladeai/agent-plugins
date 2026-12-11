import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { App, type Requirement } from '../src/index.ts'
import {
  connection,
  declarationOf,
  isKitConnection,
  kitAccessOf,
  kitAction,
  kitReadsOf,
  kitSendOf,
} from '../src/kit/index.ts'
import {
  constructWork,
  defineObservation,
  defineRequest,
  defineWork,
  type ActionReview,
  type WorkPlan,
} from '../src/work.ts'

const ran: string[] = []

const noteSchema = z.strictObject({ text: z.string() })
const noteReads = connection('notes', { label: 'Notes', access: ['getNote'] })
const revisionReads = connection('notes', {
  label: 'Notes',
  access: ['listRevisions'],
})
const runner: Requirement<{ run(): Promise<string> }> = {
  provider: 'app-runner',
}

const observeNote = defineObservation({
  name: 'notes.observe-note',
  input: z.strictObject({}),
  outcome: noteSchema,
  requires: { notes: noteReads, project: App.project },

  async execute() {
    ran.push('observe-note')

    return { text: '' }
  },
})

const observeRevisions = defineObservation({
  name: 'notes.observe-revisions',
  input: z.strictObject({}),
  outcome: z.array(z.string()),
  requires: { revisions: revisionReads, project: App.project },

  async execute() {
    ran.push('observe-revisions')

    return []
  },
})

const checkNote = defineObservation({
  name: 'notes.check-note',
  input: z.strictObject({}),
  outcome: z.string(),
  requires: { notes: noteReads, runner },

  async execute() {
    ran.push('check-note')

    return 'checked'
  },
})

const setProjectNote = kitAction({
  name: 'notes.set-project-note',
  service: 'notes',
  capability: 'setNote',
  input: z.strictObject({ project: z.string(), text: z.string() }),
  observe: observeNote,
  attempt: z.enum(['kept', 'accepted']),
  replay: 'never',
  answer: { notSent: 'kept', answered: 'accepted' },

  review: (approved, observed): ActionReview<'note-locked'> => ({
    kind: observed.text === approved.text ? 'satisfied' : 'ready',
  }),

  describe: () => ({
    change: 'Set the note.',
    submits: [],
    separately: 'Nothing else changes.',
  }),
  request: (approved) => ({
    service: 'notes',
    capability: 'setNote',
    input: { ...approved },
  }),
  effect: (approved) => ({ project: approved.project }),
})

const setNote = defineRequest({
  name: 'notes.set',
  input: z.strictObject({ text: z.string() }),
  result: z.string(),
})
const listRevisions = defineRequest({
  name: 'notes.revisions',
  input: z.strictObject({}),
  result: z.array(z.string()),
})
const check = defineRequest({
  name: 'notes.check',
  input: z.strictObject({}),
  result: z.string(),
})

const setWork = defineWork(setNote, (work) => {
  const set = work.use(setProjectNote)

  return (asked) =>
    set({ project: 'prj_app', text: asked.text }).after((answer) => answer.kind)
})

const revisionsWork = defineWork(listRevisions, (work) => {
  const observe = work.use(observeRevisions)

  return () => observe({}).after((revisions) => revisions)
})

const checkWork = defineWork(check, (work) => {
  const observe = work.use(checkNote)

  return () => observe({}).after((checked) => checked)
})

const asks = (plan: WorkPlan): string[] =>
  kitAccessOf(plan).flatMap((each) =>
    each.access.map((ask) => `${ask.service}:${ask.capability}`),
  )

test('a request can need what its own declared steps require, and nothing another request of its package declares', () => {
  assert.deepEqual(asks(constructWork(setWork)), [
    'notes:getNote',
    'notes:setNote',
  ])
  assert.deepEqual(asks(constructWork(revisionsWork)), ['notes:listRevisions'])
  assert.deepEqual(asks(constructWork(checkWork)), ['notes:getNote'])

  const providers = (plan: WorkPlan): string[] =>
    plan.steps
      .flatMap((planned) => {
        if (planned.kind === 'observation')
          return Object.values(planned.step.requires)
        if (planned.kind === 'act')
          return Object.values(planned.step.observe.requires)

        return []
      })
      .map((requirement) => requirement.provider)

  assert.deepEqual(providers(constructWork(setWork)), ['kit', 'app'])
  assert.deepEqual(providers(constructWork(revisionsWork)), ['kit', 'app'])
  assert.deepEqual(providers(constructWork(checkWork)), ['kit', 'app-runner'])
})

test('what an action sends is asked of the person, and is never a connection a read could be bound through', () => {
  const [reads, send, ...rest] = kitAccessOf(constructWork(setWork))

  assert.deepEqual(rest, [])
  assert.equal(reads, noteReads)
  assert.deepEqual(send, kitSendOf(setProjectNote))
  assert.deepEqual(send, {
    service: 'notes',
    label: 'Notes',
    purpose: undefined,
    access: [{ service: 'notes', capability: 'setNote' }],
  })
  assert.equal(isKitConnection(send as never), false)

  assert.deepEqual(kitReadsOf(observeNote), [noteReads])
  assert.deepEqual(noteReads.access, [
    { service: 'notes', capability: 'getNote' },
  ])

  assert.deepEqual(declarationOf(...kitAccessOf(constructWork(setWork))), {
    required: ['notes'],
    capabilities: [
      { service: 'notes', capability: 'getNote' },
      { service: 'notes', capability: 'setNote' },
    ],
  })
})

test('a connection several steps share is listed once, beside what an observation offered by itself requires', () => {
  const twice = defineWork(setNote, (work) => {
    const before = work.use(observeNote, { as: 'before' })
    const set = work.use(setProjectNote)
    const after = work.use(observeNote, { as: 'after' })

    return (asked) =>
      before({}).after(() =>
        set({ project: 'prj_app', text: asked.text }).after(() =>
          after({}).after((note) => note.text),
        ),
      )
  })

  assert.deepEqual(
    kitAccessOf(constructWork(twice), observeNote, observeRevisions),
    [noteReads, revisionReads, kitSendOf(setProjectNote)],
  )
})

test('reading what declarations need ran none of them', () => {
  assert.deepEqual(ran, [])
})
