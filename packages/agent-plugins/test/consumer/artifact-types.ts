// Type-checked by `scripts/qualify.ts` against the declaration file the
// installed builder wrote beside the artifact. Never run.
import {
  defineAgentPlugin,
  type AgentPluginArtifactModule,
  type AgentPluginInput,
} from '@gladeai/agent-plugins'
import * as sail from './out/producer/artifact.mjs'
import type { SailInput } from './out/producer/plugin.js'

export const typed: AgentPluginArtifactModule<SailInput> = sail
export const prepared = sail.prepare({ wind: 'calm' })
// @ts-expect-error The artifact takes the producer's input, not another shape.
sail.prepare({ wind: 'breeze' })
// @ts-expect-error A plugin that takes input cannot be prepared without it.
sail.prepare()
// @ts-expect-error An artifact is not a module for some other input.
export const mistyped: AgentPluginArtifactModule<{ tide: 'ebb' }> = sail

// A plugin defined without `configure` takes no input.
const noInput = defineAgentPlugin({ manifest: { name: 'tide-tables' } })
export const takesNoInput: [AgentPluginInput<typeof noInput>] extends [void]
  ? true
  : false = true
declare const tides: AgentPluginArtifactModule<AgentPluginInput<typeof noInput>>
tides.prepare()
