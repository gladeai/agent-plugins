import { defineState } from 'eve/context'
import type { DynamicTurn, HookContext, HookEvent } from 'eve/hooks'

import extension from '../extension.js'
import { prepareMount } from './prepare.js'
import type { PreparedSnapshot } from './prepared-snapshot.js'

// eve scopes this name to the mount, because this module is part of the extension's source.
const saved = defineState<PreparedSnapshot | null>(
  'plugin.prepared',
  () => null,
)

/**
 * The extension's `turn.started` handler. It prepares the mounted plugin for
 * the turn and publishes the result for the turn's instruction and skill
 * definitions.
 *
 * Publishing is this mount's last step, after everything of its own that can
 * fail. That is all it promises. Each mount publishes on its own, so when
 * another mount's handler fails the turn, this mount's snapshot for that turn
 * stays published, and nothing rolls it back.
 */
export async function prepareTurn(
  event: HookEvent<'turn.started'>,
  ctx: HookContext<'turn.started'>,
): Promise<void> {
  const snapshot = await prepareMount(extension.config, event.data.turnId, ctx)
  saved.update(() => snapshot)
}

/**
 * The snapshot this mount published for the session's latest turn. The mount's
 * instruction definition and its skill definition each deliver their own part
 * of it. `turn` is the session's latest turn as eve reports it to a dynamic
 * definition.
 *
 * It refuses a snapshot prepared for any other turn, which is what a mount is
 * left holding when its own preparation of the latest turn failed. The stamp
 * says which turn prepared a snapshot, not that the turn succeeded: a mount
 * that prepared a turn another mount failed holds a snapshot that matches.
 *
 * eve fails such a turn before any model call, so both cases reach only eve
 * rebuilding definitions in a process that holds none, as the next turn
 * begins. There eve logs the refused mount and keeps what it last recorded for
 * it, evaluates the matching mount and may install its files, and then the
 * next turn prepares both again.
 */
export function currentSnapshot(turn: DynamicTurn | null): PreparedSnapshot {
  const snapshot = saved.get()
  if (snapshot === null)
    throw new Error(
      "This mount's Agent Plugin has not been prepared in this session.",
    )
  // State saved by another version of this adapter is not necessarily a `PreparedSnapshot`.
  if ((snapshot.format as number) !== 1)
    throw new Error(
      "This mount's Agent Plugin was prepared by another version of the adapter. The next turn prepares it again.",
    )
  if (snapshot.turnId !== turn?.id)
    throw new Error(
      `This mount's Agent Plugin was prepared for ${snapshot.turnId}, not for the session's latest turn (${turn?.id ?? 'none'}). Preparing it for that turn failed or did not run.`,
    )
  return snapshot
}
