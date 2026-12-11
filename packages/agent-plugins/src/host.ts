import {
  requireUnreserved,
  type Operation,
  type Requirement,
  type Requirements,
} from './operation.ts'

/** What a handle works with during one attempt. */
export interface AttemptContext<Need> {
  /**
   * Aborts with the host's cancellation, as soon as the attempt is
   * interrupted or fails, and when it is over. A handle starts nothing once
   * it has aborted.
   */
  readonly signal: AbortSignal

  /**
   * The attempt owns `work` a handle started: it reports nothing until the
   * work has settled, and a rejection nobody awaited is not left unhandled.
   * Returns `work`.
   */
  own<T>(work: Promise<T>): Promise<T>

  /**
   * End the attempt: `need` stands in the way and only the host can arrange
   * it. The attempt's outcome is the first need raised, whatever the
   * operation does with the rejection.
   */
  interrupt(need: Need): never
}

/**
 * A host's supply of one kind of requirement: Kit connections, for example.
 * Shared by every invocation.
 */
export interface Provider<Need = unknown> {
  /** Matches `Requirement.provider`. */
  readonly key: string

  /**
   * Begin one invocation, or continue one.
   *
   * Without `binding`, the invocation is unbound: it takes the caller it
   * first acts as. With `binding`, which is what an earlier session for the
   * same invocation reported, it continues as that caller or not at all.
   * `null` is a binding too: the invocation had no caller, and has none
   * until `pin` or an arrangement gives it one, whoever has signed in since.
   * Throws for a binding it cannot read.
   */
  open(options: {
    readonly signal: AbortSignal
    readonly binding?: unknown
  }): ProviderSession<Need>

  /** One sentence for the model about a failure this provider recognizes, or undefined for any other. */
  explain(error: unknown): string | undefined
}

/** One provider's side of one invocation. */
export interface ProviderSession<Need = unknown> {
  /** The handle an attempt's operation receives for `requirement`. */
  bind(
    requirement: Requirement<unknown>,
    attempt: AttemptContext<Need>,
  ): unknown

  /**
   * Who and what this invocation acts as so far, or null when nobody. Plain
   * data without credentials: a host that outlives its process stores it and
   * hands it to `open`.
   */
  binding(): unknown

  /**
   * Settle who the invocation acts as, without asking anything of a service,
   * and answer with the binding. An invocation without a caller takes the
   * one signed in now, if any. One with a caller keeps it.
   *
   * A host that outlives its process pins and stores the answer before the
   * first attempt, so that an attempt cut short still left a record of who
   * it ran as.
   */
  pin(): Promise<unknown>

  /**
   * Arrange a need with the person. Resolves when the host has reason to
   * think it is met, or knows it is not. The next attempt is the check that
   * counts. A host that finds a need recorded by an earlier process runs
   * the operation again before it arranges anything: the need may have been
   * met since.
   */
  arrange(need: Need, signal: AbortSignal): Promise<Arrangement>

  /** A need as it came back from storage. Throws when it is not one of this provider's. */
  restore(need: unknown): Need
  /** Needs with the same key are the same request to the person. */
  keyOf(need: Need): string
  /** One sentence for the model about what is missing. */
  describe(need: Need): string
}

/**
 * What a handle needs of an attempt in which the person is asked for
 * nothing: when to stop, and who owns what it started.
 */
export type AttemptLifetime = Pick<AttemptContext<never>, 'signal' | 'own'>

export type Arrangement =
  /** `asked` is false when the person was not asked: something else may have met the need meanwhile. */
  | { readonly kind: 'arranged'; readonly asked: boolean }
  /** The person said no. */
  | { readonly kind: 'declined' }
  /** The person was asked and has not answered. Not a refusal. */
  | { readonly kind: 'pending' }

export type Attempt<Output, Need = unknown> =
  | { readonly kind: 'finished'; readonly output: Output }
  /** Nothing the operation returned or threw counts. `need` is what to arrange before running it again. */
  | {
      readonly kind: 'interrupted'
      readonly provider: string
      readonly need: Need
    }

class AttemptEnded extends Error {
  constructor(why: string) {
    super(`The attempt ${why}.`)
    this.name = 'AttemptEnded'
  }
}

/**
 * Run an operation once, from its parsed input.
 *
 * The outcome belongs to the host, and is reported only once everything the
 * attempt's handles started has settled:
 *
 * - When a handle interrupts, the attempt is `interrupted`, even if the
 *   operation caught the rejection, returned a value, or never awaited the
 *   call. Its other work is cancelled.
 * - The host's own cancellation rejects with the signal's reason.
 * - Any other failure rejects as it was thrown, and cancels what was started.
 *
 * Afterwards the handles are dead: `signal` has aborted.
 */
export async function attempt<
  Requires extends Requirements,
  Input,
  Output,
  Returned,
>(
  operation: Operation<Requires, Input, Output, Returned>,
  input: Input,
  bind: (
    requirement: Requirement<unknown>,
    context: AttemptContext<unknown>,
  ) => unknown,
  signal: AbortSignal,
): Promise<Attempt<Returned>> {
  requireUnreserved(operation)
  signal.throwIfAborted()

  const lifetime = openLifetime(signal)
  const interruption: {
    first?: { readonly provider: string; readonly need: unknown }
  } = {}

  const handles: Record<string, unknown> = {}
  for (const [name, requirement] of Object.entries(
    operation.requires as Requirements,
  )) {
    handles[name] = bind(requirement, {
      signal: lifetime.signal,
      own: lifetime.own,

      interrupt(need) {
        const failure = new AttemptEnded(
          'was interrupted for the host to arrange access',
        )
        if (!interruption.first) {
          interruption.first = { provider: requirement.provider, need }
          lifetime.end(failure)
        }

        throw failure
      },
    })
  }

  // Started inside a promise, so an `execute` that throws before it returns
  // one ends the attempt the way a rejection does.
  const run = await settle(
    Promise.resolve().then(() =>
      operation.execute({ input }, {
        ...handles,
        signal: lifetime.signal,
      } as Parameters<typeof operation.execute>[1]),
    ),
  )

  // Work left running by an operation that finished may still interrupt it.
  // Work left by one that failed has no outcome anyone will use.
  if (!run.ok) lifetime.end(new AttemptEnded('failed'))
  await lifetime.drained()
  lifetime.end(new AttemptEnded('is over'))

  signal.throwIfAborted()
  if (interruption.first) return { kind: 'interrupted', ...interruption.first }
  if (!run.ok) throw run.error

  return { kind: 'finished', output: run.value }
}

/**
 * Run host work as one attempt, where there is no operation to run again:
 * an act a host performs once, with the reads around it.
 *
 * `work` binds its handles to the lifetime it is given. As with `attempt`,
 * nothing is reported until everything those handles started has settled,
 * and the handles are dead afterwards. A handle that `own`s what it sent can
 * therefore let its caller stop waiting, and still finish recording what
 * happened before the host hears anything.
 *
 * Unlike `attempt`, what `work` returns or throws is reported as it is, also
 * after the host cancelled: an act's host must still say what its attempt
 * left behind. Cancellation reaches `work` through the lifetime's signal.
 */
export async function withAttempt<T>(
  signal: AbortSignal,
  work: (lifetime: AttemptLifetime) => Promise<T>,
): Promise<T> {
  const lifetime = openLifetime(signal)

  const run = await settle(
    Promise.resolve().then(() =>
      work({ signal: lifetime.signal, own: lifetime.own }),
    ),
  )

  if (!run.ok) lifetime.end(new AttemptEnded('failed'))
  await lifetime.drained()
  lifetime.end(new AttemptEnded('is over'))

  if (!run.ok) throw run.error

  return run.value
}

/** One attempt's signal and what it owns: the part `attempt` and `withAttempt` share. */
function openLifetime(signal: AbortSignal) {
  const ending = new AbortController()
  const owned = new Set<Promise<unknown>>()

  return {
    signal: AbortSignal.any([signal, ending.signal]),

    own<T>(work: Promise<T>): Promise<T> {
      const settled = work.then(
        () => {},
        () => {},
      )
      owned.add(settled)
      void settled.then(() => owned.delete(settled))

      return work
    },

    /** Abort the attempt's signal. The first reason stands. */
    end(reason: Error): void {
      ending.abort(reason)
    },

    /** Resolves once nothing owned is unsettled, including work owned while this waited. */
    async drained(): Promise<void> {
      while (owned.size > 0) await Promise.all(owned)
    },
  }
}

type Settled<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown }

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  )
