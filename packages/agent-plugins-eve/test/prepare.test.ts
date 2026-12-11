import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  prepareAgentPlugin,
  type PreparedAgentPlugin,
} from '@gladeai/agent-plugins'
import type { HookContext } from 'eve/hooks'
import { z } from 'zod'
import type {
  BoundMount,
  PreparedReceipt,
} from '../dist/extension/extension.js'
import { prepareMount } from './built.ts'
import {
  artifactOf,
  changelogPlugin,
  prepared,
  skillEntrypoint,
  testingPlugin,
  type TestingInput,
} from './prepared.ts'

const schema = z.object({ runner: z.string().min(1) })

/** A turn's context as far as a mount uses it, recording what the mount asked of it. */
function turnContext(sandbox: 'usable' | 'absent' | 'unusable' = 'usable') {
  const asked = { sandbox: 0 }
  const ctx = {
    session: { id: 'session_1' },
    getSandbox() {
      asked.sandbox += 1
      // eve throws when the agent declares no sandbox and rejects when one cannot start.
      if (sandbox === 'absent')
        throw new Error('This agent declares no sandbox.')
      return sandbox === 'usable'
        ? Promise.resolve({})
        : Promise.reject(new Error('The sandbox did not start.'))
    },
  } as unknown as HookContext<'turn.started'>
  return { ctx, asked }
}

/** A mount of the testing plugin whose `prepare` records every call it receives. */
function testingMount(
  read: () => unknown,
  options: {
    plugin?: ReturnType<typeof testingPlugin>
    onPrepared?: NonNullable<BoundMount['onPrepared']>
  } = {},
) {
  const plugin = options.plugin ?? testingPlugin()
  const calls: unknown[][] = []
  const mount: BoundMount = {
    plugin: {
      artifact: artifactOf(prepareAgentPlugin(plugin, { runner: 'any' })),
      prepare: ((...input: unknown[]) => {
        calls.push(input)
        return prepareAgentPlugin(plugin, input[0] as TestingInput)
      }) as BoundMount['plugin']['prepare'],
    },
    input: { read, schema },
    ...(options.onPrepared && { onPrepared: options.onPrepared }),
  }
  return { mount, calls }
}

test('the plugin prepares from exactly the value the session keeps', async () => {
  const read = { runner: 'vitest', undeclared: true }
  const { mount, calls } = testingMount(() => read)
  const { ctx } = turnContext()
  const snapshot = await prepareMount(mount, 'turn_1', ctx)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.length, 1)
  assert.equal(calls[0]?.[0], snapshot.input)
  assert.deepEqual(snapshot.input, { runner: 'vitest' })
  assert.ok(Object.isFrozen(snapshot.input))
  assert.equal(snapshot.turnId, 'turn_1')
  assert.deepEqual(
    snapshot.instructions.map((instruction) => instruction.text),
    ['Run the tests. This workspace uses vitest.'],
  )
})

test('input is refused before the plugin prepares from it', async () => {
  for (const [read, problem] of [
    [
      { runner: 3 },
      /Error: readInput returned input that Agent Plugin testing-guidance@0\.1\.0 does not accept: runner: /,
    ],
    [{ runner: '' }, /does not accept: runner: /],
    [undefined, /does not accept/],
    ['vitest', /does not accept/],
  ] as const) {
    const { mount, calls } = testingMount(() => read)
    await assert.rejects(
      prepareMount(mount, 'turn_1', turnContext().ctx),
      problem,
    )
    assert.deepEqual(calls, [])
  }
  // A value that only stops being JSON once the schema has accepted it.
  const loose = testingMount(() => ({ runner: 'vitest', at: new Date(0) }))
  const dated: BoundMount = {
    ...loose.mount,
    input: {
      read: loose.mount.input!.read,
      schema: z.object({ runner: z.string(), at: z.date() }),
    },
  }
  await assert.rejects(
    prepareMount(dated, 'turn_1', turnContext().ctx),
    /Error: The input of Agent Plugin testing-guidance@0\.1\.0, at at, is not a plain object/,
  )
  assert.deepEqual(loose.calls, [])
})

test('a plugin that mutates its input fails instead of changing what is kept', async () => {
  const { mount } = testingMount(() => ({ runner: 'vitest' }))
  const mutating: BoundMount = {
    ...mount,
    plugin: {
      artifact: mount.plugin.artifact,
      prepare: ((input: { runner: string }) => {
        input.runner = 'jest'
        return prepared('jest')
      }) as unknown as BoundMount['plugin']['prepare'],
    },
  }
  await assert.rejects(
    prepareMount(mutating, 'turn_1', turnContext().ctx),
    TypeError,
  )
})

test('a plugin without input is prepared without an argument and reads nothing', async () => {
  const calls: unknown[][] = []
  const plugin = prepareAgentPlugin(changelogPlugin)
  const mount: BoundMount = {
    plugin: {
      artifact: { ...artifactOf(plugin), version: '1.0.0' },
      prepare: ((...input: unknown[]): PreparedAgentPlugin => {
        calls.push(input)
        return prepareAgentPlugin(changelogPlugin)
      }) as BoundMount['plugin']['prepare'],
    },
  }
  const { ctx, asked } = turnContext('absent')
  const snapshot = await prepareMount(mount, 'turn_1', ctx)
  assert.deepEqual(calls, [[]])
  assert.equal('input' in snapshot, false)
  assert.deepEqual(snapshot.skills, [])
  // Instructions need no sandbox, so an agent without one is never asked for it.
  assert.equal(asked.sandbox, 0)
})

test('a selected skill with supporting files needs a usable sandbox', async () => {
  const withGuide = testingMount(() => ({ runner: 'vitest' }))
  const usable = turnContext('usable')
  assert.equal(
    (await prepareMount(withGuide.mount, 'turn_1', usable.ctx)).skills.length,
    1,
  )
  assert.equal(usable.asked.sandbox, 1)

  for (const sandbox of ['absent', 'unusable'] as const) {
    const { ctx, asked } = turnContext(sandbox)
    const reported: PreparedReceipt[] = []
    const { mount } = testingMount(() => ({ runner: 'vitest' }), {
      onPrepared: (receipt) => void reported.push(receipt),
    })
    await assert.rejects(
      prepareMount(mount, 'turn_1', ctx),
      (error: Error) =>
        error.message.startsWith(
          "Agent Plugin testing-guidance@0.1.0 selected the skill add-a-test, whose supporting files eve installs in the session's sandbox, and this session has no usable sandbox: ",
        ) && error.cause instanceof Error,
    )
    assert.equal(asked.sandbox, 1)
    assert.deepEqual(reported, [])
  }
})

test('a skill that is only its SKILL.md asks for no sandbox', async () => {
  const { mount } = testingMount(() => ({ runner: 'vitest' }), {
    plugin: testingPlugin({ files: [] }),
  })
  const { ctx, asked } = turnContext('absent')
  const snapshot = await prepareMount(mount, 'turn_1', ctx)
  assert.deepEqual(snapshot.skills[0]?.files, [])
  assert.equal(snapshot.skills[0]?.entrypoint, skillEntrypoint())
  assert.equal(asked.sandbox, 0)
})

test('onPrepared receives what the mount is about to publish, once', async () => {
  const reported: PreparedReceipt[] = []
  const { mount } = testingMount(() => ({ runner: 'jest' }), {
    onPrepared: async (receipt) => void reported.push(receipt),
  })
  const snapshot = await prepareMount(mount, 'turn_7', turnContext().ctx)
  assert.deepEqual(reported, [
    {
      sessionId: 'session_1',
      turnId: 'turn_7',
      plugin: snapshot.plugin,
      input: { runner: 'jest' },
      instructions: 1,
      skills: ['add-a-test'],
    },
  ])
})

test('onPrepared cannot change what the mount publishes', async () => {
  const { mount: silent } = testingMount(() => ({ runner: 'jest' }))
  const expected = await prepareMount(silent, 'turn_7', turnContext().ctx)

  // A callback that edits its report, as one that redacts or relabels it
  // before logging might. Each edit is refused, and none reaches the snapshot.
  const refused: string[] = []
  const attempt = (what: string, edit: () => void) => {
    try {
      edit()
    } catch (error) {
      if (error instanceof TypeError) refused.push(what)
      else throw error
    }
  }
  const { mount } = testingMount(() => ({ runner: 'jest' }), {
    onPrepared(report) {
      const receipt = report as {
        -readonly [Key in keyof PreparedReceipt]: PreparedReceipt[Key]
      }
      const plugin = receipt.plugin as { name: string; packageDigest: string }
      attempt('plugin.name', () => (plugin.name = 'other-guidance'))
      attempt('plugin.packageDigest', () => (plugin.packageDigest = 'sha256:0'))
      attempt('skills', () => (receipt.skills as string[]).push('another'))
      attempt(
        'input',
        () => ((receipt.input as { runner: string }).runner = ''),
      )
      attempt('turnId', () => (receipt.turnId = 'turn_8'))
    },
  })
  const snapshot = await prepareMount(mount, 'turn_7', turnContext().ctx)
  assert.deepEqual(snapshot, expected)
  assert.deepEqual(refused, [
    'plugin.name',
    'plugin.packageDigest',
    'skills',
    'input',
    'turnId',
  ])
})

test('a mount is prepared by its options, never by how prepare is declared', async () => {
  const calls: unknown[][] = []
  // A no-input artifact whose `prepare` declares a parameter, as a wrapper or
  // a default value would: it is still called without an argument.
  const changelog = prepareAgentPlugin(changelogPlugin)
  const noInput: BoundMount = {
    plugin: {
      artifact: artifactOf(changelog),
      prepare: function (_input?: unknown) {
        // oxlint-disable-next-line prefer-rest-params
        calls.push(Array.from(arguments))
        return changelog
      } as BoundMount['plugin']['prepare'],
    },
  }
  assert.equal(noInput.plugin.prepare.length, 1)
  await prepareMount(noInput, 'turn_1', turnContext().ctx)
  assert.deepEqual(calls, [[]])

  // An input-taking artifact whose `prepare` declares none: it still gets the input.
  const received: unknown[][] = []
  const testing = prepared('vitest')
  const withInput: BoundMount = {
    plugin: {
      artifact: artifactOf(testing),
      prepare: ((...input: unknown[]) => {
        received.push(input)
        return testing
      }) as BoundMount['plugin']['prepare'],
    },
    input: { read: () => ({ runner: 'vitest' }), schema },
  }
  assert.equal(withInput.plugin.prepare.length, 0)
  await prepareMount(withInput, 'turn_1', turnContext().ctx)
  assert.deepEqual(received, [[{ runner: 'vitest' }]])
})

test('a schema that validates asynchronously is refused before the plugin prepares', async () => {
  const { mount, calls } = testingMount(() => ({ runner: 'vitest' }))
  const asynchronous: BoundMount = {
    ...mount,
    input: {
      read: mount.input!.read,
      schema: z.object({
        runner: z.string().refine(async (runner) => runner.length > 0),
      }),
    },
  }
  await assert.rejects(
    prepareMount(asynchronous, 'turn_1', turnContext().ctx),
    /Error: The input schema of Agent Plugin testing-guidance@0\.1\.0 must validate synchronously/,
  )
  assert.deepEqual(calls, [])
})

test('a plugin that prepares what eve cannot deliver fails before it is reported or published', async () => {
  // A list of one instruction that is missing: the hole would be stored as `null`.
  const { mount } = testingMount(() => ({ runner: 'jest' }))
  const receipts: PreparedReceipt[] = []
  const sparse: BoundMount = {
    plugin: {
      artifact: mount.plugin.artifact,
      prepare: (() => ({
        ...prepared('jest'),
        instructions: Array(1),
      })) as unknown as BoundMount['plugin']['prepare'],
    },
    input: mount.input!,
    onPrepared: (receipt) => void receipts.push(receipt),
  }
  // `prepareTurn` publishes only what this resolves with.
  await assert.rejects(
    prepareMount(sparse, 'turn_1', turnContext().ctx),
    /Error: Agent Plugin testing-guidance@0\.1\.0 prepared instruction 0 is not an object\./,
  )
  assert.deepEqual(receipts, [])
})

test('a failing onPrepared fails the turn before anything is published', async () => {
  for (const onPrepared of [
    () => {
      throw new Error('The log is full.')
    },
    () => Promise.reject(new Error('The log is full.')),
  ]) {
    const { mount } = testingMount(() => ({ runner: 'jest' }), { onPrepared })
    await assert.rejects(
      prepareMount(mount, 'turn_1', turnContext().ctx),
      (error: Error) =>
        error.message ===
          "Agent Plugin testing-guidance@0.1.0 was prepared for this turn, but the mount's onPrepared failed, so nothing was published: The log is full." &&
        (error.cause as Error).message === 'The log is full.',
    )
  }
})
