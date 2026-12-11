import type { PreparedAgentPlugin } from '@gladeai/agent-plugins'
import type { HookContext } from 'eve/hooks'

import type { BoundMount, PreparedReceipt } from '../extension.js'
import { acceptedInput } from './input.js'
import {
  describeArtifact,
  snapshotOf,
  type PreparedSnapshot,
} from './prepared-snapshot.js'

/**
 * Prepares one mount for one turn and returns what it should publish, or
 * throws. Nothing is published here, so a failure at any step leaves the mount
 * as it was. In order:
 *
 * 1. read the host's input and accept it: the plugin's schema, then JSON as it is;
 * 2. call the plugin's synchronous `prepare` with exactly that value;
 * 3. check what the plugin prepared against what eve can deliver, except
 *    whether a skill's name still fits under its mount's, which eve checks
 *    after the mount has published;
 * 4. ask for the session's sandbox when a selected skill has supporting files;
 * 5. report to `onPrepared`, when the mount set one.
 */
export async function prepareMount(
  mount: BoundMount,
  turnId: string,
  ctx: HookContext<'turn.started'>,
): Promise<PreparedSnapshot> {
  const { plugin } = mount
  const input =
    mount.input &&
    acceptedInput(
      mount.input.schema,
      await mount.input.read(ctx),
      describeArtifact(plugin.artifact),
    )
  // The mount's types held `readInput` and `inputSchema` to this plugin's input; the bound
  // mount no longer carries that type. A plugin without input is prepared without an argument.
  const prepare = plugin.prepare as (...input: unknown[]) => PreparedAgentPlugin
  const prepared = input === undefined ? prepare() : prepare(input)
  const snapshot = snapshotOf({
    artifact: plugin.artifact,
    ...(input !== undefined && { input }),
    prepared,
    turnId,
  })
  await requireSandboxForSupportingFiles(snapshot, ctx)
  if (mount.onPrepared) await observed(mount.onPrepared, snapshot, ctx)
  return snapshot
}

/**
 * eve installs a skill's supporting files in the session's sandbox, and skips
 * them without an error when there is none. A mount that selected such a skill
 * therefore asks for the sandbox here, through the same `ctx.getSandbox()` any
 * hook has, and fails the turn when eve cannot supply one. A mount with no
 * supporting files to install never asks.
 *
 * A sandbox that resolves here can still fail when eve writes to it later.
 * That is eve's installation, which this does not replace.
 */
async function requireSandboxForSupportingFiles(
  snapshot: PreparedSnapshot,
  ctx: HookContext<'turn.started'>,
): Promise<void> {
  const skills = snapshot.skills
    .filter((skill) => skill.files.length > 0)
    .map(({ name }) => name)
  if (skills.length === 0) return
  try {
    await ctx.getSandbox()
  } catch (error) {
    throw new Error(
      `${describePlugin(snapshot)} selected the skill${skills.length === 1 ? '' : 's'} ${skills.join(', ')}, whose supporting files eve installs in the session's sandbox, and this session has no usable sandbox: ${reason(error)}`,
      { cause: error },
    )
  }
}

/**
 * Reports what the mount is about to publish. The report comes before
 * publication so that a failing observer leaves nothing published: the turn
 * fails and the mount keeps what it held before.
 *
 * The report is a frozen copy. An observer that edits it, to redact or relabel
 * what it logs, gets a `TypeError` and so fails the turn; it cannot change the
 * plugin identity or the input the snapshot records.
 */
async function observed(
  onPrepared: NonNullable<BoundMount['onPrepared']>,
  snapshot: PreparedSnapshot,
  ctx: HookContext<'turn.started'>,
): Promise<void> {
  const receipt: PreparedReceipt = Object.freeze({
    sessionId: ctx.session.id,
    turnId: snapshot.turnId,
    plugin: Object.freeze({ ...snapshot.plugin }),
    // Already frozen throughout: it is the value the plugin prepared from.
    ...(snapshot.input !== undefined && { input: snapshot.input }),
    instructions: snapshot.instructions.length,
    skills: Object.freeze(snapshot.skills.map(({ name }) => name)),
  })
  try {
    await onPrepared(receipt)
  } catch (error) {
    throw new Error(
      `${describePlugin(snapshot)} was prepared for this turn, but the mount's onPrepared failed, so nothing was published: ${reason(error)}`,
      { cause: error },
    )
  }
}

const describePlugin = ({ plugin }: PreparedSnapshot) =>
  describeArtifact(plugin)

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
