/// <reference types="@gladeai/agent-plugins/client" />
// A plugin that takes no input and ships one instruction: no skill, so nothing
// for a host to install. `scripts/pack-archives.ts` builds and packs it.
import { defineAgentPlugin, defineInstruction } from '@gladeai/agent-plugins'
import changelogFiles from './changelog.md?agent-files'

export const changelogGuidance = defineAgentPlugin({
  manifest: { name: 'changelog-guidance', version: '1.0.0' },
  instructions: [
    defineInstruction({ name: 'changelog', files: changelogFiles }),
  ],
})
