/**
 * Structural Kit protocol types and error classifiers.
 *
 * Keeps `@gladeai/agent-plugins/kit` independent of any host Kit SDK package
 * while remaining structurally compatible with Kit wire errors and ask/declaration
 * shapes produced by external hosts.
 */

/** Caveats on capability inputs (plain values only). */
export type AskCaveats = Record<string, string | number | boolean>

export interface Ask {
  /** A service key. */
  service: string
  /** One capability key; omit for a wide ask. */
  capability?: string
  /** Every read on the service. */
  reads?: boolean
  /** `name=value` caveats on the inputs. */
  caveats?: AskCaveats
}

export interface Declaration {
  required?: string[]
  optional?: string[]
  capabilities?: Ask[]
}

export interface ConsentRequired {
  status: 'consent_required'
  service: string
  capability: string
  request?: string
  approveUrl?: string
  selfApprove?: true
  connect?: 'connect' | 'reconnect'
  reason?: string
  call?: {
    capability: string
    input: Record<string, unknown>
  }
  values?: Record<string, unknown>
  run?: string
  message: string
}

export interface LoginRequired {
  status: 'login_required'
  missing: string[]
  linkUrl: string
  message: string
}

export interface ConnectionRequired {
  status: 'connection_required'
  message: string
}

export interface AccessDenied {
  status: 'access_denied'
  message: string
}

export interface InvalidRequest {
  status: 'invalid_request'
  issues: string[]
  message: string
}

export type KitBlocker =
  | ConsentRequired
  | LoginRequired
  | ConnectionRequired
  | AccessDenied
  | InvalidRequest

export interface KitErrorLike extends Error {
  readonly status: number
  readonly body: unknown
  readonly code?: string | null | undefined
}

const BLOCKER_STATUSES: readonly string[] = [
  'consent_required',
  'login_required',
  'connection_required',
  'access_denied',
  'invalid_request',
]

/** One capability: `service[:read|:capability|:*][:name=value]...`. */
export function askToken(ask: Ask): string {
  const caveats = Object.entries(ask.caveats ?? {}).map(
    ([name, value]) => `${name}=${encodeURIComponent(String(value))}`,
  )

  return [
    ask.service,
    ask.reads ? 'read' : (ask.capability ?? (caveats.length ? '*' : null)),
    ...caveats,
  ]
    .filter((part) => part !== null)
    .join(':')
}

export function isBlocker(value: unknown): value is KitBlocker {
  if (typeof value !== 'object' || value === null || !('status' in value)) {
    return false
  }

  return (
    typeof value.status === 'string' && BLOCKER_STATUSES.includes(value.status)
  )
}

function asRecord(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null
    ? (body as Record<string, unknown>)
    : {}
}

export class KitError extends Error implements KitErrorLike {
  readonly status: number
  readonly body: unknown
  readonly code: string | null

  constructor(status: number, body: unknown, message?: string) {
    const fields = asRecord(body)
    const code =
      typeof fields.error === 'string'
        ? fields.error
        : typeof fields.status === 'string'
          ? fields.status
          : null
    super(
      message ??
        `Kit: ${status}${code ? ` ${code}` : ''}${typeof fields.message === 'string' ? ` - ${fields.message}` : ''}`,
    )
    this.name = 'KitError'
    this.status = status
    this.body = body
    this.code = code
  }

  static from(status: number, body: unknown): KitError {
    if (!isBlocker(body)) return new KitError(status, body)

    return new KitError(status, body, body.message)
  }

  toJSON(): unknown {
    return this.body
  }
}

export function isKitError(error: unknown): error is KitErrorLike {
  return (
    error instanceof Error &&
    typeof (error as { status?: unknown }).status === 'number' &&
    'body' in error
  )
}
