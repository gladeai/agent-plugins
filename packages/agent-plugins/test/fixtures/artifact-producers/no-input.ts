import { defineAgentPlugin, defineInstruction } from '@gladeai/agent-plugins'

const changelog = defineInstruction({
  name: 'changelog',
  files: [
    {
      path: 'changelog.md',
      content: new TextEncoder().encode('Record every change.\n'),
    },
  ],
})

export const changelogGuidance = defineAgentPlugin({
  manifest: { name: 'changelog-guidance' },
  instructions: [changelog],
})
