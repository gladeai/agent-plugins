import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  connection,
  KitError,
  KitNotSignedIn,
  standingOf,
  type KitAccess,
  type KitCalls,
} from '../src/kit/index.ts'

const never = new AbortController().signal

const notes = connection('notes', {
  access: [
    'whoami',
    { capability: 'list_notes', caveats: { folder: 'inbox' } },
  ],
})

function kit(answer: () => KitAccess) {
  const asked: { service: string; asks: unknown }[] = []
  const calls: KitCalls = {
    async call() {
      throw new Error('A standing calls no capability.')
    },

    async access(service, asks) {
      asked.push({ service, asks })

      return answer()
    },
  }

  return { calls, asked }
}

test('one question is asked, for everything the connections declare, caveats included', async () => {
  const more = connection('notes', { access: ['whoami', 'read_note'] })
  const { calls, asked } = kit(() => ({ status: 'ok' }))

  assert.equal(await standingOf([notes, more], calls, never), 'connected')
  assert.deepEqual(asked, [
    {
      service: 'notes',
      asks: [
        { service: 'notes', capability: 'whoami' },
        {
          service: 'notes',
          capability: 'list_notes',
          caveats: { folder: 'inbox' },
        },
        { service: 'notes', capability: 'read_note' },
      ],
    },
  ])
})

test("Kit's answers are the service unconnected, or connected and not approved", async () => {
  const unconnected = kit(() => ({
    status: 'login_required',
    missing: ['notes'],
  }))
  const unapproved = kit(() => ({
    status: 'login_required',
    missing: ['notes:whoami', 'notes:list_notes:folder=inbox'],
  }))

  assert.equal(
    await standingOf([notes], unconnected.calls, never),
    'connection',
  )
  assert.equal(await standingOf([notes], unapproved.calls, never), 'grant')
})

test('a host with no sign-in Kit accepts stands signed out', async () => {
  const { calls } = kit(() => {
    throw new KitNotSignedIn()
  })

  assert.equal(await standingOf([notes], calls, never), 'sign-in')
})

test('a failure to ask is thrown, never read as a standing', async () => {
  const failing = kit(() => {
    throw KitError.from(502, { error: 'upstream' })
  })
  const offline = kit(() => {
    throw new TypeError('fetch failed')
  })

  await assert.rejects(standingOf([notes], failing.calls, never), KitError)
  await assert.rejects(
    standingOf([notes], offline.calls, never),
    /fetch failed/,
  )
})

test('connections for different services are not one standing', async () => {
  const { calls, asked } = kit(() => ({ status: 'ok' }))
  const slack = connection('slack', { access: ['auth_test'] })

  await assert.rejects(standingOf([notes, slack], calls, never), /one service/)
  assert.deepEqual(asked, [])
})
