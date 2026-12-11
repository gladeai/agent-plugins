import agentPlugin from '@gladeai/agent-plugins-eve'
import * as testingPlugin from 'testing-guidance-next/artifact'
import { testingInputSchema } from 'testing-guidance-next/input'

import { readJson } from '../lib/host-file.js'

// Testing guidance for the api package, from testing-guidance 0.2.0, whose input has
// another shape than 0.1.0's. This host keeps the input in a file of its own and returns
// what the file holds, untyped. The plugin's schema is what checks it, every turn.
export default agentPlugin({
  plugin: testingPlugin,
  inputSchema: testingInputSchema,
  async readInput(ctx) {
    return readJson(await ctx.getSandbox(), 'api/testing.json')
  },
})
