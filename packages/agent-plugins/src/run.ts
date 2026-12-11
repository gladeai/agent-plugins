import { attempt, type Provider, type ProviderSession } from './host.ts'
import {
  parseSchema,
  type Operation,
  type Requirement,
  type Requirements,
} from './operation.ts'

/** How one invocation ended. `detail` is for the model: sentences about what happened, and no data. */
export type Ending<Output> =
  | { readonly kind: 'finished'; readonly output: Output }
  | {
      readonly kind: 'unfinished'
      readonly reason:
        /** The input was not one the operation takes. Nothing ran. */
        | 'invalid-input'
        /** This host has no provider for something the operation requires. Nothing ran. */
        | 'unsupported'
        /** The person said no to arranging access. */
        | 'declined'
        /** The person was asked and has not answered. Not a refusal. */
        | 'pending'
        /** Access was arranged, and the operation was refused for the same need again. */
        | 'still-required'
        | 'cancelled'
        | 'failed'
      readonly detail: string
    }

export interface RunOptions {
  readonly providers: ReadonlyMap<string, Provider>
  readonly signal: AbortSignal
  /** Fixed event names only: never an input, an output or an error's text. */
  readonly diagnostic?: (event: string) => void
}

/**
 * The host's sentences for an invocation that stopped at a need. `missing`
 * is the provider's sentence about the need. A host that records its own
 * steps says the same things.
 */
export const stoppedAt = {
  declined: (missing: string) => `The person declined. ${missing}`,
  pending: (missing: string) =>
    `Access has not been confirmed. ${missing} The person may still be deciding, or may have refused. Ask them before trying again.`,
  stillRequired: (missing: string) =>
    `Access was reported as arranged, but the tool was refused for it again. ${missing} The person was not asked a second time.`,
} as const

/** More attempts than any real sequence of needs takes. Reached only if needs keep changing without being asked. */
const MOST_ATTEMPTS = 8

/**
 * Run an operation to an ending, in this process, keeping only its input.
 *
 * Each time a requirement's handle interrupts an attempt, the provider
 * arranges the need with the person and the operation runs again from the
 * start. The person is asked at most once for each need. Nothing the
 * operation read is kept across the wait.
 *
 * Always resolves. A host that must outlive its process records the same
 * steps itself, with `attempt` and the provider sessions.
 */
export async function run<
  Requires extends Requirements,
  Input,
  Output,
  Returned,
>(
  operation: Operation<Requires, Input, Output, Returned>,
  rawInput: unknown,
  options: RunOptions,
): Promise<Ending<Output>> {
  const { signal } = options
  const diagnostic = options.diagnostic ?? (() => {})

  let input: Input
  try {
    input = await parseSchema(operation.input, rawInput)
  } catch (error) {
    if (signal.aborted)
      return unfinished('cancelled', 'The request was cancelled.')

    return unfinished(
      'invalid-input',
      error instanceof TypeError
        ? error.message
        : 'The input was not what this tool takes.',
    )
  }

  const sessions = new Map<string, ProviderSession>()

  try {
    signal.throwIfAborted()

    for (const requirement of Object.values(
      operation.requires as Requirements,
    )) {
      const provider = options.providers.get(requirement.provider)
      if (!provider) {
        return unfinished(
          'unsupported',
          `This host has no way to supply ${requirement.provider}, which the tool requires.`,
        )
      }

      if (!sessions.has(provider.key))
        sessions.set(provider.key, provider.open({ signal }))
    }

    const bind = (
      requirement: Requirement<unknown>,
      context: Parameters<ProviderSession['bind']>[1],
    ) => sessions.get(requirement.provider)!.bind(requirement, context)

    const asked = new Set<string>()

    for (let attempts = 0; attempts < MOST_ATTEMPTS; attempts++) {
      const outcome = await attempt(operation, input, bind, signal)
      if (outcome.kind === 'finished') {
        const output = await parseSchema(operation.output, outcome.output)
        signal.throwIfAborted()
        diagnostic('finished')
        return { kind: 'finished', output }
      }

      const session = sessions.get(outcome.provider)!
      const key = `${outcome.provider} ${session.keyOf(outcome.need)}`
      const missing = session.describe(outcome.need)
      diagnostic(`needs ${session.keyOf(outcome.need)}`)

      if (asked.has(key)) {
        return unfinished('still-required', stoppedAt.stillRequired(missing))
      }

      const arrangement = await session.arrange(outcome.need, signal)
      signal.throwIfAborted()
      diagnostic(`${session.keyOf(outcome.need)} ${arrangement.kind}`)

      if (arrangement.kind === 'declined') {
        return unfinished('declined', stoppedAt.declined(missing))
      }

      if (arrangement.kind === 'pending') {
        return unfinished('pending', stoppedAt.pending(missing))
      }

      if (arrangement.asked) asked.add(key)
    }

    return unfinished(
      'failed',
      'What the tool needed kept changing while it ran.',
    )
  } catch (error) {
    if (signal.aborted) {
      diagnostic('cancelled')
      return unfinished('cancelled', 'The request was cancelled.')
    }

    diagnostic(`failed (${error instanceof Error ? error.name : 'unknown'})`)
    const recognized = explained(options.providers, error)
    if (recognized !== undefined) return unfinished('failed', recognized)

    // An operation's own errors name what a service answered. They carry no credential.
    const detail =
      error instanceof Error
        ? error.message.replace(/\s+/g, ' ').slice(0, 300)
        : 'unknown error'

    return unfinished('failed', `It failed before it completed (${detail}).`)
  }
}

/** The first provider's sentence about a failure it recognizes. */
export function explained(
  providers: ReadonlyMap<string, Provider>,
  error: unknown,
): string | undefined {
  for (const provider of providers.values()) {
    const sentence = provider.explain(error)
    if (sentence !== undefined) return sentence
  }

  return undefined
}

/** What the model reads for an ending. */
export function present<Requires extends Requirements, Input, Output, Returned>(
  operation: Operation<Requires, Input, Output, Returned>,
  ending: Ending<Output>,
): string {
  return ending.kind === 'finished'
    ? operation.present(ending.output)
    : operation.presentUnfinished(ending.detail)
}

const unfinished = (
  reason: Extract<Ending<never>, { kind: 'unfinished' }>['reason'],
  detail: string,
) => ({ kind: 'unfinished', reason, detail }) as const
