import { declarationOf, type KitServiceAccess } from './connection.ts'
import type { Ask } from './protocol.ts'
import { KitNotSignedIn, type KitCalls } from './reads.ts'

/**
 * Where a service stands with Kit before any call is made, as far as Kit's
 * access check says.
 *
 * - `connected`: the person's account at the service is connected in Kit,
 *   and this host's client holds at least one approval there. Kit decides
 *   each call when it is made, so a particular call may still need its own
 *   approval, and a connection that has lapsed at the service still reads
 *   as connected here. Kit reports both on the call.
 * - `sign-in`: the host holds no sign-in Kit accepts.
 * - `connection`: the person's account at the service is not connected.
 * - `grant`: the service is connected, and this client holds no approval
 *   there.
 */
export type KitStanding = 'connected' | 'sign-in' | 'connection' | 'grant'

/**
 * Where the service of these connections stands. Asks Kit one question,
 * asks the person nothing, and calls no capability. Rejects with whatever
 * `calls.access` rejects with, other than not being signed in.
 */
export async function standingOf(
  connections: readonly [KitServiceAccess, ...KitServiceAccess[]],
  calls: KitCalls,
  signal: AbortSignal,
): Promise<KitStanding> {
  const [{ service }] = connections
  if (connections.some((connection) => connection.service !== service)) {
    throw new TypeError(
      "A standing is one service's. These connections are for several.",
    )
  }

  return accessStanding(
    service,
    declarationOf(...connections).capabilities ?? [],
    calls,
    signal,
  )
}

/** Kit's access check for `asks` on one service, read as a standing. */
export async function accessStanding(
  service: string,
  asks: readonly Ask[],
  calls: KitCalls,
  signal: AbortSignal,
): Promise<KitStanding> {
  let access: Awaited<ReturnType<KitCalls['access']>>
  try {
    access = await calls.access(service, asks, signal)
  } catch (error) {
    if (error instanceof KitNotSignedIn) return 'sign-in'

    throw error
  }

  if (access.status === 'ok') return 'connected'

  // `missing` holds the service's own key when it is not connected, else the asks still to approve.
  return access.missing.includes(service) ? 'connection' : 'grant'
}
