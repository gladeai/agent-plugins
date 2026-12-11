// Mounts an ordinary host writes, against the declarations the installed packages
// ship. Every one must compile. `scripts/qualify.ts` type-checks this file in the
// clean consumer; it is never run.
import agentPlugin from '@gladeai/agent-plugins-eve'
import type {
  AgentPluginMount,
  InputSchema,
  InputSchemaResult,
  JsonValue,
  PreparedReceipt,
  ReadInput,
} from '@gladeai/agent-plugins-eve/types'
import * as changelog from 'changelog-guidance/artifact'
import * as testing from 'testing-guidance/artifact'
import {
  testingInput,
  testingInputSchema,
  type TestingInput,
} from 'testing-guidance/input'
import * as testingNext from 'testing-guidance-next/artifact'
import {
  testingInput as testingInputNext,
  testingInputSchema as testingInputSchemaNext,
} from 'testing-guidance-next/input'

declare const dependencies: readonly string[] | undefined
declare const hasJest: boolean

// The plugin's own helper, with and without the turn's context.
export const helper = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: async (ctx) =>
    testingInput([ctx.session.id], { state: 'unknown' }),
})
export const helperWithoutContext = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => testingInput(dependencies, { state: 'unavailable' }),
})

// An inline result, written each way a callback can be.
export const inlineWithContext = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: (ctx) => ({
    runner: ctx.session.id === '' ? 'other' : 'vitest',
    testing: { state: 'unknown' },
  }),
})
export const inlineWithoutParameter = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => ({ runner: 'vitest', testing: { state: 'unknown' } }),
})
export const inlineAsync = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: async () => ({
    runner: 'jest',
    testing: { state: 'available', toolName: 'run_tests' },
  }),
})
export const inlineBlock = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => {
    return { runner: 'both', testing: { state: 'unavailable' } }
  },
})
export const inlineConditional = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () =>
    hasJest
      ? { runner: 'jest', testing: { state: 'unknown' } }
      : { runner: 'other', testing: { state: 'unknown' } },
})
export const inlineMethod = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  async readInput() {
    return { runner: 'unknown', testing: { state: 'unknown' } }
  },
})
export const optionsInAnyOrder = agentPlugin({
  readInput: () => ({ runner: 'vitest', testing: { state: 'unknown' } }),
  inputSchema: testingInputSchema,
  plugin: testing,
})

// The next version of the plugin has another input shape, with its own helper and
// schema. An inline array stays assignable to the schema's mutable one.
export const nextHelper = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: () => testingInputNext(dependencies, { state: 'unknown' }),
})
export const nextInline = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: () => ({
    runners: ['vitest', 'jest'],
    testing: { state: 'unknown' },
  }),
})
export const nextInlineUnknown = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: async () => ({ runners: null, testing: { state: 'unavailable' } }),
})

// A plugin without input takes neither option.
export const noInput = agentPlugin({ plugin: changelog })

// A report of what the mount prepared is typed by the adapter.
export const observed = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
  onPrepared: ({ sessionId, turnId, plugin, input, instructions, skills }) => {
    const report: [string, string, string, unknown, number, readonly string[]] =
      [sessionId, turnId, plugin.packageDigest, input, instructions, skills]
    console.info(report)
  },
})
export const noInputObserved = agentPlugin({
  plugin: changelog,
  onPrepared: async (receipt) => console.info(receipt.plugin.name),
})

// Types cannot check a value the host does not type. It compiles, and the required
// schema refuses it when the turn starts.
export const untyped = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => JSON.parse('{}'),
})

// A host that loads an artifact it cannot type has a plugin whose input is
// `unknown`. Its reader may return a value typed `unknown` as well as `any`, with
// or without a promise; the schema is what checks it.
declare const loaded: AgentPluginMount<unknown>['plugin']
declare const loadedSchema: InputSchema<unknown>
declare function parsed(): unknown
export const loadedUnknown = agentPlugin({
  plugin: loaded,
  inputSchema: loadedSchema,
  readInput: () => parsed(),
})
export const loadedUnknownAsync = agentPlugin({
  plugin: loaded,
  inputSchema: loadedSchema,
  readInput: async (): Promise<unknown> => parsed(),
})
export const readUnknown: ReadInput<unknown> = (): unknown => parsed()

// Any Standard Schema whose `validate` reports the plugin's input is accepted. The
// specification's `types` property is optional and is not needed.
declare const handwritten: {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: 'host'
    readonly validate: (
      value: unknown,
    ) => { value: TestingInput } | { issues: readonly { message: string }[] }
  }
}
export const handwrittenSchema = agentPlugin({
  plugin: testing,
  inputSchema: handwritten,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})

// Helpers a host writes once and shares between mounts, typed by the names the
// adapter exports from `@gladeai/agent-plugins-eve/types`.
const readTesting: ReadInput<TestingInput> = async (ctx) =>
  testingInput([ctx.session.id], { state: 'unknown' })
const report = (receipt: PreparedReceipt): void => {
  const input: JsonValue | undefined = receipt.input
  console.info(receipt.turnId, receipt.plugin.name, input, receipt.skills)
}
/** A schema of the host's own that holds the plugin's schema to one more rule. */
const withKnownRunner: InputSchema<TestingInput> = {
  '~standard': {
    version: 1,
    vendor: 'host',
    validate(value): InputSchemaResult<TestingInput> {
      const parsed = testingInputSchema.safeParse(value)
      if (!parsed.success) return { issues: parsed.error.issues }
      return parsed.data.runner === 'unknown'
        ? { issues: [{ message: 'this host always knows its runner' }] }
        : { value: parsed.data }
    },
  },
}
export const sharedHelpers = agentPlugin({
  plugin: testing,
  inputSchema: withKnownRunner,
  readInput: readTesting,
  onPrepared: report,
})
// A mount's options, built before the mount file calls the factory.
const options: AgentPluginMount<TestingInput> = {
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: readTesting,
  onPrepared: report,
}
export const fromOptions = agentPlugin(options)
const noInputOptions: AgentPluginMount<void> = {
  plugin: changelog,
  onPrepared: report,
}
export const fromNoInputOptions = agentPlugin(noInputOptions)

// The artifact's `prepare` is typed by the plugin's own input.
testing.prepare({ runner: 'vitest', testing: { state: 'unknown' } })
testingNext.prepare({ runners: [], testing: { state: 'unknown' } })
changelog.prepare()
