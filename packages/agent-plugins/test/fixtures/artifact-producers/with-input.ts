import {
  defineAgentPlugin,
  defineInstruction,
  defineSkill,
} from '@gladeai/agent-plugins'

export interface ReleaseInput {
  readonly channel: 'stable' | 'preview'
}

const text = (content: string) => new TextEncoder().encode(content)

const releasing = defineInstruction({
  name: 'releasing',
  files: [{ path: 'releasing.md', content: text('Tag every release.\n') }],
  prepare: ({ text }, input: ReleaseInput) =>
    `${text.trimEnd()} This workspace releases to ${input.channel}.`,
})

const cutRelease = defineSkill({
  files: [
    {
      path: 'SKILL.md',
      content: text(
        '---\nname: cut-release\ndescription: Cut a release.\n---\nRead references/checklist.md.\n',
      ),
    },
    { path: 'references/checklist.md', content: text('1. Tag.\n') },
  ],
})

export const releaseGuidance = defineAgentPlugin({
  manifest: { name: 'release-guidance', version: '1.2.3' },
  instructions: [releasing],
  skills: [cutRelease],
  configure: (input: ReleaseInput) => [releasing.with(input)],
})
