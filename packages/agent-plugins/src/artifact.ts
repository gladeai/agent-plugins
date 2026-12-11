import { createHash } from 'node:crypto'
import type { AgentPlugin, PreparedAgentPlugin } from './authoring.ts'
import type { PackageDigest } from './snapshot.ts'

/** The module format `buildAgentPluginArtifact` writes. */
export const AGENT_PLUGIN_ARTIFACT_FORMAT = 'glade-agent-plugin-artifact/1'

/** What a built artifact says about itself, as its `artifact` export. */
export interface AgentPluginArtifact {
  readonly format: typeof AGENT_PLUGIN_ARTIFACT_FORMAT
  /** The package's manifest name. */
  readonly name: string
  readonly version: string | null
  /** Digest of the content the artifact prepares from. */
  readonly packageDigest: PackageDigest
}

/**
 * What a built artifact module exports: `import * as plugin from
 * 'testing-guidance/artifact'`.
 *
 * The artifact carries its own Agent Plugin library instance, so `prepare`
 * returns a structural {@link PreparedAgentPlugin} that any host's collection
 * and finalization accept. `Input` is `void` for a plugin that takes no input;
 * its `prepare` is then called without an argument. A host that loads artifacts
 * it cannot type leaves `Input` as `unknown`.
 */
export interface AgentPluginArtifactModule<Input = unknown> {
  readonly artifact: AgentPluginArtifact
  readonly prepare: (input: Input) => PreparedAgentPlugin
}

/** The input a plugin's preparation takes; `void` when it takes none. */
export type AgentPluginInput<Plugin extends AgentPlugin<never>> =
  Plugin extends AgentPlugin<infer Input> ? Input : never

/**
 * Identifies the exact bytes of one Agent Plugin artifact: its preparation code,
 * the Agent Plugin library it was built with, and the package content it embeds.
 *
 * Distinct from {@linkcode PackageDigest}, which identifies only the content bytes a
 * preparation reads. Two artifacts can embed identical content and still prepare
 * differently; only this digest says which code runs.
 */
export type ArtifactDigest = `sha256:${string}`

export function artifactDigest(bytes: Uint8Array): ArtifactDigest {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}
