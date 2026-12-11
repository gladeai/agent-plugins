/// <reference types="@gladeai/agent-plugins/client" />
// A producer as an author writes one: authored files bound at build time and a
// typed input. `build-artifact.ts` builds it with the installed builder.
import {
  defineAgentPlugin,
  defineInstruction,
  defineSkill,
} from '@gladeai/agent-plugins'
import riggingFiles from './rigging.md?agent-files'
import sailMendingFiles from './skills/sail-mending?agent-files'

export interface SailInput {
  readonly wind: 'calm' | 'gale'
}

const rigging = defineInstruction({
  name: 'rigging',
  files: riggingFiles,
  prepare: ({ text }, input: SailInput) =>
    `${text.trimEnd()} The wind is ${input.wind}.`,
})

export const sailGuidance = defineAgentPlugin({
  manifest: { name: 'sail-guidance', version: '2.0.0' },
  instructions: [rigging],
  skills: [defineSkill({ files: sailMendingFiles })],
  configure: (input: SailInput) => [rigging.with(input)],
})
