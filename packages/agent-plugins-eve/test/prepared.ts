// Prepared plugins for the tests, made the way an artifact makes them: with
// the contract's own authoring and preparation.
import {
  contentDigest,
  defineAgentPlugin,
  defineInstruction,
  defineSkill,
  prepareAgentPlugin,
  type AgentPluginArtifact,
  type PreparedAgentPlugin,
} from '@gladeai/agent-plugins'

const text = (content: string) => new TextEncoder().encode(content)

export const GUIDE = 'Cover the empty case.\n'

export function skillEntrypoint(frontmatter = ''): string {
  return `---\nname: add-a-test\ndescription: Add a test.\n${frontmatter}---\nRead references/guide.md.\n`
}

export interface TestingInput {
  readonly runner: string
}

/** A plugin with one instruction that reads its input and one skill with a guide. */
export function testingPlugin(
  options: {
    readonly entrypoint?: string
    readonly files?: readonly { path: string; content: Uint8Array }[]
  } = {},
) {
  const testing = defineInstruction({
    name: 'testing',
    files: [{ path: 'testing.md', content: text('Run the tests.\n') }],
    prepare: (source, input: TestingInput) =>
      `${source.text.trimEnd()} This workspace uses ${input.runner}.`,
  })
  const addTest = defineSkill({
    files: [
      {
        path: 'SKILL.md',
        content: text(options.entrypoint ?? skillEntrypoint()),
      },
      ...(options.files ?? [
        { path: 'references/guide.md', content: text(GUIDE) },
      ]),
    ],
  })
  return defineAgentPlugin({
    manifest: { name: 'testing-guidance', version: '0.1.0' },
    instructions: [testing],
    skills: [addTest],
    configure: (input: TestingInput) => [testing.with(input)],
  })
}

/** A plugin that takes no input and delivers one instruction. */
export const changelogPlugin = defineAgentPlugin({
  manifest: { name: 'changelog-guidance', version: '1.0.0' },
  instructions: [
    defineInstruction({
      name: 'changelog',
      files: [
        { path: 'changelog.md', content: text('Record every change.\n') },
      ],
    }),
  ],
})

export const prepared = (runner = 'vitest'): PreparedAgentPlugin =>
  prepareAgentPlugin(testingPlugin(), { runner })

export function artifactOf(plugin: PreparedAgentPlugin): AgentPluginArtifact {
  return {
    format: 'glade-agent-plugin-artifact/1',
    name: plugin.name,
    version: '0.1.0',
    packageDigest: plugin.packageDigest,
  }
}

/** A mutable copy of a prepared plugin, for tests that prepare something eve cannot deliver. */
export function editable(plugin: PreparedAgentPlugin) {
  return {
    name: plugin.name as string,
    packageDigest: plugin.packageDigest as string,
    instructions: plugin.instructions.map((instruction) => ({
      ...instruction,
    })) as Record<string, unknown>[],
    skills: plugin.skills.map((skill) => ({
      ...skill,
      files: skill.files.map((file) => ({
        path: file.path as unknown,
        content: file.content as unknown,
        sha256: file.sha256 as unknown,
        source: file.source as unknown,
      })) as Record<string, unknown>[],
    })) as (Record<string, unknown> & { files: Record<string, unknown>[] })[],
  } as Record<string, unknown> & {
    instructions: Record<string, unknown>[]
    skills: (Record<string, unknown> & { files: Record<string, unknown>[] })[]
  }
}

/** Replaces a prepared file's bytes and records their digest, as a preparation would. */
export function rewrite(
  file: Record<string, unknown>,
  content: Uint8Array,
): void {
  file.content = content
  file.sha256 = contentDigest(content)
}
