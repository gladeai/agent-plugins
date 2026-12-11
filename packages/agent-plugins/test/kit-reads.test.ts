import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  askToken,
  bindReads,
  connection,
  declarationOf,
  isBlocker,
  isKitConnection,
  isKitError,
  KitDenied,
  KitError,
  KitNotSignedIn,
  KitUndeclared,
  readNeed,
  type KitAccess,
  type KitCalls,
  type KitNeed,
} from '../src/kit/index.ts'

const notes = connection('notes', {
  label: 'Notes',
  access: [
    'whoami',
    { capability: 'list_notes', caveats: { folder: 'inbox' } },
  ],
})

function kit(
  answer: () => unknown = () => ({ ok: true }),
  access: KitAccess | (() => KitAccess) = { status: 'ok' },
) {
  const sent: { capability: string; input: unknown }[] = []
  const asked: unknown[] = []
  const calls: KitCalls = {
    async call(_service, capability, input) {
      sent.push({ capability, input })

      return answer()
    },

    async access(_service, asks) {
      asked.push(asks)

      return typeof access === 'function' ? access() : access
    },
  }

  return { calls, sent, asked }
}

function bound(calls: KitCalls, signal = new AbortController().signal) {
  const needs: KitNeed[] = []
  const reads = bindReads(notes, calls, {
    signal,
    own: (work) => work,
    interrupt(need) {
      needs.push(need)
      throw new Error('interrupted')
    },
  })

  return { reads, needs }
}

const refuse = (status: number, body: unknown) => () => {
  throw KitError.from(status, body)
}
const loginRequired = {
  status: 'login_required',
  missing: ['notes:whoami'],
  linkUrl: 'https://kit.example/link',
  message: 'x',
}

test('structural KitError classification accepts foreign host KitError instances', async () => {
  class ForeignKitError extends Error {
    readonly status: number
    readonly body: unknown
    constructor(status: number, body: unknown) {
      super('foreign kit error')
      this.status = status
      this.body = body
    }
  }

  assert.equal(isKitError(KitError.from(401, { error: 'invalid_token' })), true)
  assert.equal(isKitError(new ForeignKitError(409, loginRequired)), true)
  assert.equal(isKitError(new Error('plain')), false)
  assert.equal(isKitError({ status: 401, body: {} }), false)
  assert.equal(
    isBlocker({
      status: 'consent_required',
      service: 'notes',
      capability: 'whoami',
      message: 'x',
    }),
    true,
  )
  assert.equal(isBlocker({ status: 'unknown' }), false)
  assert.equal(
    askToken({
      service: 'notes',
      capability: 'list_notes',
      caveats: { folder: 'inbox' },
    }),
    'notes:list_notes:folder=inbox',
  )

  const foreignUnconnected = kit(
    () => {
      throw new ForeignKitError(409, loginRequired)
    },
    { status: 'login_required', missing: ['notes'] },
  )
  const first = bound(foreignUnconnected.calls)
  await assert.rejects(
    first.reads.read('list_notes', { folder: 'inbox' }),
    /interrupted/,
  )
  assert.deepEqual(first.needs, [
    {
      kind: 'connection',
      service: 'notes',
      reconnect: false,
      ask: {
        service: 'notes',
        capability: 'list_notes',
        caveats: { folder: 'inbox' },
      },
    },
  ])

  const foreignAccessExpired = bound(
    kit(refuse(409, loginRequired), () => {
      throw new ForeignKitError(401, { error: 'invalid_token' })
    }).calls,
  )
  assert.deepEqual(await foreignAccessExpired.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'sign-in', service: 'notes' },
  })
})

test("a connection names each capability, keeps Kit's caveats, and asks Kit for exactly that", () => {
  assert.deepEqual(declarationOf(notes), {
    required: ['notes'],
    capabilities: [
      { service: 'notes', capability: 'whoami' },
      {
        service: 'notes',
        capability: 'list_notes',
        caveats: { folder: 'inbox' },
      },
    ],
  })
  assert.equal(isKitConnection(notes), true)
  assert.equal(isKitConnection({ provider: 'kit' }), false)
})

test('connections to one service are asked for together, each ask once', () => {
  const more = connection('notes', { access: ['whoami', 'read_note'] })

  assert.deepEqual(declarationOf(notes, more), {
    required: ['notes'],
    capabilities: [
      { service: 'notes', capability: 'whoami' },
      {
        service: 'notes',
        capability: 'list_notes',
        caveats: { folder: 'inbox' },
      },
      { service: 'notes', capability: 'read_note' },
    ],
  })
})

test("Kit's wide asks are refused where the connection is declared", () => {
  const wide = [
    { reads: true },
    { capability: '*' },
    {},
    { capability: 'list_notes', reads: true },
  ] as never[]

  for (const ask of wide) {
    assert.throws(
      () => connection('notes', { access: [ask] }),
      /must name each capability/,
    )
  }
  assert.throws(() => connection('notes', { access: [] }), /declares no access/)
})

test('nothing outside the declaration is sent: another capability, or inputs outside a caveat', async () => {
  const { calls, sent } = kit()
  const { reads } = bound(calls)

  await assert.rejects(reads.read('delete_note', { id: 'n1' }), KitUndeclared)
  await assert.rejects(
    reads.tryRead('list_notes', { folder: 'archive' }),
    KitUndeclared,
  )
  await assert.rejects(reads.read('list_notes'), KitUndeclared)
  assert.deepEqual(sent, [])

  await reads.read('list_notes', { folder: 'inbox', limit: 5 })
  assert.deepEqual(sent, [
    { capability: 'list_notes', input: { folder: 'inbox', limit: 5 } },
  ])
})

test('an essential read Kit will not run ends the attempt with the need, caveats included', async () => {
  const unconnected = kit(refuse(409, loginRequired), {
    status: 'login_required',
    missing: ['notes'],
  })
  const ungranted = kit(refuse(409, loginRequired), {
    status: 'login_required',
    missing: ['notes:list_notes'],
  })
  const ask = {
    service: 'notes',
    capability: 'list_notes',
    caveats: { folder: 'inbox' },
  }

  const first = bound(unconnected.calls)
  await assert.rejects(
    first.reads.read('list_notes', { folder: 'inbox' }),
    /interrupted/,
  )
  assert.deepEqual(first.needs, [
    { kind: 'connection', service: 'notes', reconnect: false, ask },
  ])
  assert.deepEqual(unconnected.asked, [[ask]])

  const second = bound(ungranted.calls)
  await assert.rejects(
    second.reads.read('list_notes', { folder: 'inbox' }),
    /interrupted/,
  )
  assert.deepEqual(second.needs, [{ kind: 'grant', service: 'notes', ask }])
})

test("each of Kit's blockers is the need it names, and a refused token is a sign-in", async () => {
  const ask = { service: 'notes', capability: 'whoami' }
  const cases: [number, unknown, KitNeed][] = [
    [401, { error: 'invalid_token' }, { kind: 'sign-in', service: 'notes' }],
    [
      200,
      {
        status: 'consent_required',
        service: 'notes',
        capability: 'whoami',
        message: 'x',
      },
      { kind: 'grant', service: 'notes', ask },
    ],
    [
      200,
      {
        status: 'consent_required',
        service: 'notes',
        capability: 'whoami',
        connect: 'reconnect',
        message: 'x',
      },
      { kind: 'connection', service: 'notes', reconnect: true, ask },
    ],
    [
      200,
      { status: 'connection_required', message: 'x' },
      { kind: 'connection', service: 'notes', reconnect: false, ask },
    ],
  ]

  for (const [status, body, need] of cases) {
    const { calls, asked } = kit(refuse(status, body))
    const { reads, needs } = bound(calls)

    await assert.rejects(reads.read('whoami'), /interrupted/)
    assert.deepEqual(needs, [need])
    assert.deepEqual(asked, [])
  }

  const signedOut = bound(
    kit(() => {
      throw new KitNotSignedIn()
    }).calls,
  )
  await assert.rejects(signedOut.reads.read('whoami'), /interrupted/)
  assert.deepEqual(signedOut.needs, [{ kind: 'sign-in', service: 'notes' }])
})

test('an optional read reports the same answers and never ends the attempt', async () => {
  const ask = { service: 'notes', capability: 'whoami' }
  const ungranted = bound(kit(refuse(409, loginRequired)).calls)
  const failing = bound(kit(refuse(502, { error: 'upstream' })).calls)
  const denied = bound(
    kit(refuse(200, { status: 'access_denied', message: 'Not this folder.' }))
      .calls,
  )

  assert.deepEqual(await ungranted.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'grant', service: 'notes', ask },
  })
  assert.deepEqual(await failing.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'failed', status: 502 },
  })
  assert.deepEqual(await denied.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'denied', message: 'Not this folder.' },
  })
  assert.deepEqual(await bound(kit(() => 'me').calls).reads.tryRead('whoami'), {
    available: true,
    value: 'me',
  })
  assert.deepEqual([...ungranted.needs, ...failing.needs, ...denied.needs], [])
})

test('Kit errors from the access check degrade optional reads and map to failed or sign-in on essential reads', async () => {
  const accessServerError = kit(
    refuse(409, loginRequired),
    refuse(503, { error: 'unavailable' }),
  )
  const optional = bound(accessServerError.calls)
  assert.deepEqual(await optional.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'failed', status: 503 },
  })
  assert.deepEqual(optional.needs, [])

  const essential = bound(accessServerError.calls)
  await assert.rejects(
    essential.reads.read('whoami'),
    /Kit did not run the call \(HTTP 503\)\./,
  )
  assert.deepEqual(essential.needs, [])

  const accessExpired = bound(
    kit(refuse(409, loginRequired), refuse(401, { error: 'invalid_token' }))
      .calls,
  )
  assert.deepEqual(await accessExpired.reads.tryRead('whoami'), {
    available: false,
    why: { kind: 'sign-in', service: 'notes' },
  })
  await assert.rejects(accessExpired.reads.read('whoami'), /interrupted/)
  assert.deepEqual(accessExpired.needs, [{ kind: 'sign-in', service: 'notes' }])
})

test('a denial and a failure of an essential read are thrown, not arranged', async () => {
  const denied = bound(
    kit(refuse(200, { status: 'access_denied', message: 'Not this folder.' }))
      .calls,
  )
  const failing = bound(kit(refuse(502, { error: 'upstream' })).calls)

  await assert.rejects(
    denied.reads.read('whoami'),
    new KitDenied('Not this folder.'),
  )
  await assert.rejects(
    failing.reads.read('whoami'),
    /Kit did not run the call \(HTTP 502\)\./,
  )
  assert.deepEqual([...denied.needs, ...failing.needs], [])
})

test("a host's own failure and a cancellation pass through both calls as themselves", async () => {
  class CallerChanged extends Error {}
  const changed = bound(
    kit(() => {
      throw new CallerChanged()
    }).calls,
  )

  await assert.rejects(changed.reads.read('whoami'), CallerChanged)
  await assert.rejects(changed.reads.tryRead('whoami'), CallerChanged)

  const cancellation = new AbortController()
  cancellation.abort(new Error('stop'))
  const { calls, sent } = kit()
  const cancelled = bound(calls, cancellation.signal)

  await assert.rejects(cancelled.reads.read('whoami'), new Error('stop'))
  await assert.rejects(cancelled.reads.tryRead('whoami'), new Error('stop'))
  assert.deepEqual(sent, [])
})

test('a stored need is read back whole or not at all', () => {
  const ask = {
    service: 'notes',
    capability: 'list_notes',
    caveats: { folder: 'inbox' },
  }
  const needs: KitNeed[] = [
    { kind: 'sign-in', service: 'notes' },
    { kind: 'grant', service: 'notes', ask },
    { kind: 'connection', service: 'notes', reconnect: true, ask },
  ]
  for (const need of needs)
    assert.deepEqual(readNeed(JSON.parse(JSON.stringify(need))), need)

  const damaged = [
    null,
    'grant',
    { kind: 'grant' },
    { kind: 'grant', service: 'notes' },
    {
      kind: 'grant',
      service: 'notes',
      ask: { service: 'other', capability: 'whoami' },
    },
    { kind: 'grant', service: 'notes', ask: { service: 'notes', reads: true } },
    {
      kind: 'grant',
      service: 'notes',
      ask: { ...ask, caveats: { folder: ['inbox'] } },
    },
    { kind: 'connection', service: 'notes', ask },
    { kind: 'approve', service: 'notes', ask },
  ]
  for (const value of damaged) assert.equal(readNeed(value), undefined)
})
