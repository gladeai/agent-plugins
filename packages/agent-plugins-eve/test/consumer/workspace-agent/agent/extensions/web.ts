// #region eve-testing
import agentPlugin from '@gladeai/agent-plugins-eve'
import * as testingPlugin from 'testing-guidance/artifact'
import { testingInput, testingInputSchema } from 'testing-guidance/input'

import { declaredDependencies } from '../lib/workspace.js'

// Testing guidance for the web package, from testing-guidance 0.1.0. This agent
// supplies no test tool. The mount opts in to a report of what it prepares.
export default agentPlugin({
  // #region testing-package
  plugin: testingPlugin,
  inputSchema: testingInputSchema,
  // #endregion testing-package
  // #region workspace-input
  async readInput(ctx) {
    const dependencies = await declaredDependencies(
      await ctx.getSandbox(),
      'web/package.json',
    )
    return testingInput(dependencies, { state: 'unavailable' })
  },
  // #endregion workspace-input
  // #region prepared-report
  onPrepared(receipt) {
    console.info(
      `[agent-plugin] ${JSON.stringify({ mount: 'web', ...receipt })}`,
    )
  },
  // #endregion prepared-report
})
// #endregion eve-testing
