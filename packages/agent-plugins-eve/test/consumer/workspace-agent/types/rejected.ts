// Mounts that must not compile, against the declarations the installed packages
// ship. A `// refused:` line names a case, which runs to the next such line.
// `scripts/qualify.ts` type-checks this file in the clean consumer and requires
// an error inside every case and none anywhere else. It records the error each
// case produces. The file is never run.
import agentPlugin from '@gladeai/agent-plugins-eve'
import type {
  AgentPluginMount,
  ReadInput,
} from '@gladeai/agent-plugins-eve/types'
import * as changelog from 'changelog-guidance/artifact'
import * as testing from 'testing-guidance/artifact'
import * as testingInputModule from 'testing-guidance/input'
import { testingInput, testingInputSchema } from 'testing-guidance/input'
import * as testingNext from 'testing-guidance-next/artifact'
import {
  testingInput as testingInputNext,
  testingInputSchema as testingInputSchemaNext,
} from 'testing-guidance-next/input'

declare const dependencies: readonly string[] | undefined
declare const untypedSchema: {
  '~standard': {
    version: 1
    vendor: string
    validate: (value: unknown) => unknown
  }
}
/** A plugin whose input type came out as `never`, as unresolved declarations can leave it. */
declare const neverPlugin: {
  artifact: typeof testing.artifact
  prepare: (input: never) => ReturnType<typeof testing.prepare>
}
declare const readEarlier: ReadInput<ReturnType<typeof testingInput>>
declare const untypedPlugin: {
  artifact: typeof testing.artifact
  prepare: (input: any) => ReturnType<typeof testing.prepare>
}

// refused: wrong input shape, inline without a parameter
export const wrongShape = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => ({ runner: 'mocha', testing: { state: 'unknown' } }),
})
// refused: wrong input shape, inline with the context
export const wrongShapeWithContext = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: (ctx) => ({
    runner: ctx.session.id,
    testing: { state: 'unknown' },
  }),
})
// refused: wrong input, asynchronous
export const wrongAsync = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  async readInput(ctx) {
    return { runner: 'vitest' as const, session: ctx.session.id }
  },
})
// refused: a required nested field is missing
export const missingField = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => ({ runner: 'vitest', testing: { state: 'available' } }),
})
// refused: the callback returns nothing
export const returnsNothing = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => undefined,
})

// refused: the earlier version's helper on the next version's plugin
export const earlierHelper = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})
// refused: the next version's helper on the earlier version's plugin
export const laterHelper = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
  readInput: () => testingInputNext(dependencies, { state: 'unknown' }),
})
// refused: the earlier version's inline shape on the next version's plugin
export const earlierShape = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: () => ({ runner: 'vitest', testing: { state: 'unknown' } }),
})

// refused: the next version's schema on the earlier version's plugin
export const laterSchema = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchemaNext,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})
// refused: the earlier version's schema on the next version's plugin
export const earlierSchema = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchema,
  readInput: () => testingInputNext(dependencies, { state: 'unknown' }),
})
// refused: a schema that does not say what it validates
export const schemaWithoutOutput = agentPlugin({
  plugin: testing,
  inputSchema: untypedSchema,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})

// refused: a plugin that takes input, mounted without readInput
export const missingReadInput = agentPlugin({
  plugin: testing,
  inputSchema: testingInputSchema,
})
// refused: a plugin that takes input, mounted without its schema
export const missingSchema = agentPlugin({
  plugin: testing,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})
// refused: a plugin that takes input, mounted with neither
export const missingBoth = agentPlugin({ plugin: testing })
// refused: a plugin whose input is not typed still needs both
export const untypedPluginAlone = agentPlugin({ plugin: untypedPlugin })

// refused: a plugin without input, given readInput
export const noInputWithReadInput = agentPlugin({
  plugin: changelog,
  readInput: () => ({ runner: 'vitest' }),
})
// refused: a plugin without input, given a schema
export const noInputWithSchema = agentPlugin({
  plugin: changelog,
  inputSchema: testingInputSchema,
})

// refused: something that is not a built plugin
export const notAPlugin = agentPlugin({
  plugin: testingInputModule,
  inputSchema: testingInputSchema,
  readInput: () => testingInput(dependencies, { state: 'unknown' }),
})
// refused: an option the mount does not have
export const unknownOption = agentPlugin({
  plugin: changelog,
  input: { runner: 'vitest' },
})
// refused: an observer that is not a function
export const observerNotAFunction = agentPlugin({
  plugin: changelog,
  onPrepared: true,
})

// refused: the artifact's prepare refuses another version's input
testing.prepare({ runners: [], testing: { state: 'unknown' } })
// refused: the next artifact's prepare refuses the earlier input
testingNext.prepare({ runner: 'vitest', testing: { state: 'unknown' } })
// refused: an artifact that takes input is not prepared without it
testing.prepare()

// refused: a plugin whose input type is never, mounted as if it took none
export const neverAsNoInput = agentPlugin({ plugin: neverPlugin })
// refused: mount options for a plugin whose input type is never, without both options
export const neverOptions: AgentPluginMount<never> = { plugin: neverPlugin }
// refused: a shared readInput helper typed for the earlier version, on the next version's plugin
export const earlierSharedHelper = agentPlugin({
  plugin: testingNext,
  inputSchema: testingInputSchemaNext,
  readInput: readEarlier,
})
// refused: mount options typed for one plugin, given another plugin's schema
export const mixedOptions: AgentPluginMount<ReturnType<typeof testingInput>> = {
  plugin: testing,
  inputSchema: testingInputSchemaNext,
  readInput: readEarlier,
}
// refused: the adapter's types are not exported from its root
export type NotFromTheRoot =
  import('@gladeai/agent-plugins-eve').PreparedReceipt
// refused: the adapter's internal modules are not importable
export type NotInternal =
  import('@gladeai/agent-plugins-eve/dist/extension/extension.js').BoundMount
