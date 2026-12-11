import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import agentPlugin from '@gladeai/agent-plugins-eve'
import { artifactOf, prepared } from './prepared.ts'

const plugin = { artifact: artifactOf(prepared()), prepare: () => prepared() }
const inputSchema = z.object({ runner: z.string() })
const readInput = () => ({ runner: 'vitest' })
/** A hand-written Standard Schema, with some of its properties replaced. */
const standard = (replaced: Record<string, unknown> = {}) => ({
  '~standard': {
    version: 1,
    vendor: 'host',
    validate: (value: unknown) => ({ value }),
    ...replaced,
  },
})
// The factory's types refuse most of these; a mount written without them reaches this check.
const mount = agentPlugin as unknown as (config: unknown) => unknown

test('a mount binds its plugin, its input reader and schema, and its observer', () => {
  const onPrepared = () => {}
  mount({ plugin, readInput, inputSchema, onPrepared })
  assert.deepEqual(agentPlugin.config, {
    plugin,
    input: { read: readInput, schema: inputSchema },
    onPrepared,
  })
  mount({ plugin })
  assert.deepEqual(agentPlugin.config, { plugin })
})

test('a hand-written Standard Schema of version 1 binds', () => {
  const inputSchema = standard()
  mount({ plugin, readInput, inputSchema })
  assert.equal(agentPlugin.config.input?.schema, inputSchema)
})

const refused: readonly [what: string, config: unknown, problem: RegExp][] = [
  ['no plugin', {}, /plugin must be a built Agent Plugin/],
  [
    'a plugin that is not an artifact',
    { plugin: { prepare() {} } },
    /built Agent Plugin/,
  ],
  [
    'another artifact format',
    {
      plugin: {
        ...plugin,
        artifact: { ...plugin.artifact, format: 'artifact/2' },
      },
    },
    /plugin\.artifact\.format is "artifact\/2"; this adapter delivers glade-agent-plugin-artifact\/1/,
  ],
  [
    'an artifact without its identity',
    { plugin: { ...plugin, artifact: { format: plugin.artifact.format } } },
    /must state its name, version and packageDigest/,
  ],
  ['an unknown option', { plugin, input: {} }, /unknown option input/],
  [
    'readInput without a schema',
    { plugin, readInput },
    /readInput needs inputSchema/,
  ],
  [
    'a schema without readInput',
    { plugin, inputSchema },
    /inputSchema needs readInput/,
  ],
  [
    'a readInput that is not a function',
    { plugin, inputSchema, readInput: { runner: 'vitest' } },
    /readInput must be a function/,
  ],
  [
    'a schema that is not a Standard Schema',
    { plugin, readInput, inputSchema: { parse() {} } },
    /inputSchema must be a Standard Schema/,
  ],
  [
    'a Standard Schema of another version',
    { plugin, readInput, inputSchema: standard({ version: 2 }) },
    /inputSchema must be a Standard Schema of version 1/,
  ],
  [
    'a Standard Schema without a version',
    { plugin, readInput, inputSchema: standard({ version: undefined }) },
    /inputSchema must be a Standard Schema of version 1/,
  ],
  [
    'a Standard Schema without a vendor',
    { plugin, readInput, inputSchema: standard({ vendor: undefined }) },
    /inputSchema must be a Standard Schema of version 1/,
  ],
  [
    'an observer that is not a function',
    { plugin, onPrepared: true },
    /onPrepared must be a function/,
  ],
]

test('a mount eve cannot bind fails when the agent loads it', () => {
  for (const [what, config, problem] of refused)
    assert.throws(
      () => mount(config),
      (error: Error) =>
        error.message.startsWith('Invalid extension config: ') &&
        problem.test(error.message),
      what,
    )
})
