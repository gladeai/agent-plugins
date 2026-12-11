import type {
  AgentPluginMount,
  InputSchema,
  JsonValue,
  PreparedReceipt,
  ReadInput,
} from '@gladeai/agent-plugins-eve/types'
import * as testingPlugin from 'testing-guidance/artifact'
import {
  testingInput,
  testingInputSchema,
  type TestingInput,
} from 'testing-guidance/input'

// A reader and an observer written once and shared between mounts.
export const readTesting: ReadInput<TestingInput> = async (ctx) =>
  testingInput([ctx.session.id], { state: 'unknown' })

export function report(receipt: PreparedReceipt): void {
  const input: JsonValue | undefined = receipt.input
  console.info(receipt.turnId, receipt.plugin.name, input, receipt.skills)
}

// The plugin's schema, named by the type the mount expects of it.
export const schema: InputSchema<TestingInput> = testingInputSchema

// A mount's options, ready for `agentPlugin(options)` in a mount file.
export const options: AgentPluginMount<TestingInput> = {
  plugin: testingPlugin,
  inputSchema: schema,
  readInput: readTesting,
  onPrepared: report,
}
