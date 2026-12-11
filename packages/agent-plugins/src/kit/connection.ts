import type { Requirement } from '../operation.ts'
import { askToken, type Ask, type Declaration } from './protocol.ts'
import type { KitReads } from './reads.ts'

/** The provider a host must have for a Kit connection. */
export const KIT_PROVIDER = 'kit'

/**
 * One of the person's services, reached through Kit, with the most this
 * package may use of it.
 *
 * `access` is in Kit's own terms, caveats included, and is what the host
 * asks the person to approve. It holds no credential and names no account:
 * the host binds it to whoever is signed in when the operation runs.
 *
 * The bound is this package's. Kit sees one client for the whole host, and
 * that client's grants are whatever all of the host's packages were approved
 * for together. Kit decides on every call.
 */
export interface KitServiceAccess {
  /** Kit's key for the service. */
  readonly service: string
  /** How the service is named to the person. */
  readonly label: string
  /** For the person, when the host asks for access: what the package does with it. */
  readonly purpose: string | undefined
  readonly access: readonly Ask[]
}

/** Read authority bound by the repeatable operation runner. Write declarations never implement this. */
export interface KitConnection extends KitServiceAccess, Requirement<KitReads> {
  readonly provider: typeof KIT_PROVIDER
}

/** One capability the package may call, with Kit's caveats on its inputs when it declares any. */
export interface DeclaredRead {
  readonly capability: string
  readonly caveats?: NonNullable<Ask['caveats']>
}

export interface ConnectionOptions {
  /**
   * Every capability the package may call, by name: a key, or a key with
   * caveats on its inputs.
   *
   * Listing a capability is the author's statement that calling it only
   * reads, which is what lets a host run the operation again. Kit's SDK
   * gives an agent no way to check that, so nothing here does, and Kit's
   * wide asks (`reads`, or a service with no capability) are refused: they
   * would let through a call nobody reviewed. Whether a call is permitted
   * is a separate matter, and Kit's alone.
   */
  readonly access: readonly (string | DeclaredRead)[]
  readonly label?: string
  readonly purpose?: string
}

/**
 * What stands between the person and a call. The three are resolved by
 * different steps, so a host must not merge them. Plain data: no link, token
 * or request id, so a host may keep one while it waits.
 *
 * A token the host can renew by itself never appears here.
 */
export type KitNeed =
  /** The host holds no sign-in Kit accepts: the person never signed it in, or that sign-in ended. */
  | { readonly kind: 'sign-in'; readonly service: string }
  /** The person's account at the service is not connected in Kit, or its connection lapsed (`reconnect`). */
  | {
      readonly kind: 'connection'
      readonly service: string
      readonly reconnect: boolean
      readonly ask: Ask
    }
  /** The service is connected. This host's client has not been allowed this call. */
  | { readonly kind: 'grant'; readonly service: string; readonly ask: Ask }

/** Declare a connection to `service`. */
export function connection(
  service: string,
  options: ConnectionOptions,
): KitConnection {
  if (options.access.length === 0)
    throw new TypeError(`The connection to ${service} declares no access.`)

  return {
    provider: KIT_PROVIDER,
    service,
    label: options.label ?? service,
    purpose: options.purpose,
    access: options.access.map((declared) => namedAsk(service, declared)),
  }
}

function namedAsk(service: string, declared: string | DeclaredRead): Ask {
  const { capability, caveats, ...rest } =
    typeof declared === 'string' ? { capability: declared } : declared

  if (
    typeof capability !== 'string' ||
    !capability ||
    capability === '*' ||
    Object.keys(rest).length > 0
  ) {
    throw new TypeError(
      `The connection to ${service} must name each capability it reads, and nothing wider.`,
    )
  }

  return {
    service,
    capability,
    ...(caveats ? { caveats: { ...caveats } } : {}),
  }
}

export function isKitConnection(
  requirement: Requirement<unknown>,
): requirement is KitConnection {
  const { service, access } = requirement as Partial<KitConnection>

  return (
    requirement.provider === KIT_PROVIDER &&
    typeof service === 'string' &&
    Array.isArray(access) &&
    access.every(
      (ask) =>
        ask.service === service &&
        typeof ask.capability === 'string' &&
        ask.reads === undefined,
    )
  )
}

/**
 * What a host asks Kit for on the person's consent screen: everything these
 * connections declare, each ask once, and no Kit scope.
 */
export function declarationOf(
  ...connections: readonly KitServiceAccess[]
): Declaration {
  const asks = new Map<string, Ask>()
  for (const { access } of connections) {
    for (const ask of access) asks.set(askToken(ask), ask)
  }

  return {
    required: [...new Set(connections.map((connection) => connection.service))],
    capabilities: [...asks.values()],
  }
}

/**
 * The declared ask that covers this call: the one naming its capability
 * whose caveats these inputs meet. Undefined when the package declared none.
 */
export function askFor(
  connection: Pick<KitServiceAccess, 'access'>,
  capability: string,
  input: Readonly<Record<string, unknown>>,
): Ask | undefined {
  return connection.access.find(
    (ask) =>
      ask.capability === capability &&
      ask.reads === undefined &&
      Object.entries(ask.caveats ?? {}).every(
        ([name, value]) => input[name] === value,
      ),
  )
}

/** A need as it came back from storage, or undefined when it is not one. */
export function readNeed(value: unknown): KitNeed | undefined {
  if (typeof value !== 'object' || value === null) return undefined

  const { kind, service, reconnect, ask } = value as Record<string, unknown>
  if (typeof service !== 'string' || !service) return undefined
  if (kind === 'sign-in') return { kind, service }

  const read = readAsk(ask)
  if (!read || read.service !== service) return undefined
  if (kind === 'grant') return { kind, service, ask: read }
  if (kind === 'connection' && typeof reconnect === 'boolean')
    return { kind, service, reconnect, ask: read }

  return undefined
}

function readAsk(value: unknown): Ask | undefined {
  if (typeof value !== 'object' || value === null) return undefined

  const { service, capability, caveats } = value as Record<string, unknown>
  if (
    typeof service !== 'string' ||
    typeof capability !== 'string' ||
    !service ||
    !capability
  )
    return undefined
  if (caveats === undefined) return { service, capability }

  if (typeof caveats !== 'object' || caveats === null || Array.isArray(caveats))
    return undefined
  const plain = Object.values(caveats).every((each) =>
    ['string', 'number', 'boolean'].includes(typeof each),
  )

  return plain
    ? {
        service,
        capability,
        caveats: { ...(caveats as NonNullable<Ask['caveats']>) },
      }
    : undefined
}
