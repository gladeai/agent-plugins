import agentPlugin from '@gladeai/agent-plugins-eve'
import * as testingPlugin from 'testing-guidance/artifact'
import { testingInputSchema } from 'testing-guidance/input'

// This plugin's skill has a supporting file, which eve can only install in a sandbox.
// This agent declares none, and the mount reads nothing from one itself, so the adapter
// is what finds out whether the session has one. The callback takes no parameter and
// returns the input inline.
export default agentPlugin({
  plugin: testingPlugin,
  inputSchema: testingInputSchema,
  readInput: () => ({ runner: 'unknown', testing: { state: 'unknown' } }),
})
