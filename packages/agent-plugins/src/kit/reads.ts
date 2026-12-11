import type { AttemptContext } from '../host.ts'
import { askFor, type KitConnection, type KitNeed } from './connection.ts'
import { isBlocker, isKitError, type Ask } from './protocol.ts'
import { accessStanding } from './standing.ts'

export type KitInput = Readonly<Record<string, unknown>>

/**
 * A connection, bound for one attempt of one operation as one caller.
 *
 * Both calls reach only what the connection declared and reject with
 * `KitUndeclared` otherwise, before anything is sent. Cancellation, a
 * changed sign-in and a failure of the host reject as themselves from both.
 */
export interface KitReads {
  /**
   * A read the operation cannot finish without. Resolves with the service's
   * answer. When access is missing, the attempt ends for the host to arrange
   * it, and the operation runs again from its input afterwards. Rejects with
   * `KitDenied` when the person's grant excludes these inputs.
   */
  read(capability: string, input?: KitInput): Promise<unknown>

  /**
   * A read the operation can do without. Never asks the person for
   * anything: when Kit will not run the call, the answer says why and the
   * operation continues.
   */
  tryRead(capability: string, input?: KitInput): Promise<KitAttempt>
}

export type KitAttempt =
  | { readonly available: true; readonly value: unknown }
  | { readonly available: false; readonly why: KitRefusal }

export type KitRefusal =
  | KitNeed
  /** The person's grant excludes these inputs. Asking again will not change it. */
  | { readonly kind: 'denied'; readonly message: string }
  /** Kit answered with an error that is not about access. */
  | { readonly kind: 'failed'; readonly status: number }

/**
 * Kit as one caller, for one invocation. The host that holds the credential
 * implements this, renews as needed, and never lets the caller change
 * underneath it.
 */
export interface KitCalls {
  /**
   * One capability on one service, answering with the service's response.
   * Rejects with a Kit error when Kit does not run the call, and
   * with `KitNotSignedIn` when the host has no sign-in to send.
   */
  call(
    service: string,
    capability: string,
    input: KitInput,
    signal: AbortSignal,
  ): Promise<unknown>

  /**
   * Kit's service connection and approval check. `ok` does not establish that
   * every ask would run; each call still decides its access. `missing` holds
   * a service's key when it is not connected.
   */
  access(
    service: string,
    asks: readonly Ask[],
    signal: AbortSignal,
  ): Promise<KitAccess>
}

export type KitAccess =
  | { readonly status: 'ok' }
  | { readonly status: 'login_required'; readonly missing: readonly string[] }

/** The host holds no sign-in to send, or Kit no longer accepts the one it holds. */
export class KitNotSignedIn extends Error {
  constructor() {
    super('This host is not signed in to Kit.')
    this.name = 'KitNotSignedIn'
  }
}

/** The package called something its connection did not declare. A mistake in the package. */
export class KitUndeclared extends Error {
  constructor(service: string, capability: string) {
    super(
      `This package did not declare ${service}:${capability} with these inputs.`,
    )
    this.name = 'KitUndeclared'
  }
}

/** The person's grant excludes these inputs. Do not retry around it. */
export class KitDenied extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KitDenied'
  }
}

/**
 * One read of what `connection` declared, which Kit may refuse: the
 * service's answer, or why Kit did not run the call. It asks the person for
 * nothing. Rejects with `KitUndeclared` before anything is sent when the
 * connection did not declare the call.
 */
export async function attemptRead(
  connection: KitConnection,
  calls: KitCalls,
  capability: string,
  input: KitInput,
  signal: AbortSignal,
): Promise<KitAttempt> {
  const { service } = connection

  const ask = askFor(connection, capability, input)
  if (!ask) throw new KitUndeclared(service, capability)
  signal.throwIfAborted()

  try {
    return {
      available: true,
      value: await calls.call(service, capability, input, signal),
    }
  } catch (error) {
    return {
      available: false,
      why: await refusalOf(error, ask, calls, signal),
    }
  }
}

/** Bind `connection` for one attempt. */
export function bindReads(
  connection: KitConnection,
  calls: KitCalls,
  attempt: AttemptContext<KitNeed>,
): KitReads {
  const run = (capability: string, input: KitInput): Promise<KitAttempt> =>
    attemptRead(connection, calls, capability, input, attempt.signal)

  const essential = async (
    capability: string,
    input: KitInput,
  ): Promise<unknown> => {
    const answer = await run(capability, input)
    if (answer.available) return answer.value

    const { why } = answer
    if (why.kind === 'denied') throw new KitDenied(why.message)
    if (why.kind === 'failed')
      throw new Error(`Kit did not run the call (HTTP ${why.status}).`)

    return attempt.interrupt(why)
  }

  // The promise the operation receives is the one the attempt owns, from the
  // moment the call starts. One the operation never awaits still decides how
  // the attempt ends, and its rejection is not left unhandled: an interruption
  // is recorded by the attempt, and any other is the operation's to await.
  return {
    read: (capability, input = {}) => attempt.own(essential(capability, input)),
    tryRead: (capability, input = {}) => attempt.own(run(capability, input)),
  }
}

/**
 * Why Kit did not run a call, from what `KitCalls.call` rejected with.
 * Rethrows anything that is not Kit's answer about this call.
 *
 * A client without the general `connections` scope receives `login_required`
 * both when a service is unconnected and when this specific capability lacks a
 * grant; the access check distinguishes those two cases. Similarly, a lapsed
 * connection can return `login_required` while the access check still reports
 * the service connected, which surfaces as `grant` here.
 */
async function refusalOf(
  error: unknown,
  ask: Ask,
  calls: KitCalls,
  signal: AbortSignal,
): Promise<KitRefusal> {
  const { service } = ask
  if (error instanceof KitNotSignedIn) return { kind: 'sign-in', service }
  if (!isKitError(error)) throw error

  // Kit refuses a token it no longer accepts before it looks at the call.
  if (error.status === 401) return { kind: 'sign-in', service }
  if (!isBlocker(error.body)) return { kind: 'failed', status: error.status }

  const blocker = error.body
  switch (blocker.status) {
    case 'login_required': {
      let standing: Awaited<ReturnType<typeof accessStanding>>
      try {
        standing = await accessStanding(service, [ask], calls, signal)
      } catch (failure) {
        if (isKitError(failure)) {
          return failure.status === 401
            ? { kind: 'sign-in', service }
            : { kind: 'failed', status: failure.status }
        }
        throw failure
      }
      if (standing === 'sign-in') return { kind: 'sign-in', service }

      // Kit refused this call, so even a service that stands connected lacks this call's grant.
      return standing === 'connection'
        ? { kind: 'connection', service, reconnect: false, ask }
        : { kind: 'grant', service, ask }
    }

    case 'consent_required':
      return blocker.connect
        ? {
            kind: 'connection',
            service,
            reconnect: blocker.connect === 'reconnect',
            ask,
          }
        : { kind: 'grant', service, ask }

    case 'connection_required':
      return { kind: 'connection', service, reconnect: false, ask }

    case 'access_denied':
      return { kind: 'denied', message: blocker.message }

    case 'invalid_request':
      return { kind: 'failed', status: error.status }
  }
}
