import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  admitAction,
  type ActionClaim,
  type ActionReview,
} from '../admission.ts'
import type { AppTarget } from '../app.ts'
import { parseSchema } from '../operation.ts'
import {
  defineAct,
  type ActDeclaration,
  type ActStep,
  type Admitted,
  type AnyObservation,
  type Validated,
} from '../work.ts'
import type { KitInput } from './reads.ts'

/**
 * A change a package asks Kit to make for one app, and how any host performs
 * it once.
 *
 * The package declares the action with `kitAction`: the observation a host
 * reads to judge the change, how it reviews an approved change against that
 * fresh reading, how it words the change for the person, and the one request
 * Kit is sent. A host binds the action to an approved call (`KitActionCall`)
 * and hands both to `performAction`, which is the same for every action and
 * every host.
 *
 * Three facts stay apart. Kit answered the request: that is the host's record
 * of the attempt. The package observed the change afterwards: that is the
 * work's own report. The app can use it: that is somebody else's check.
 */
type Schema = StandardSchemaV1
type AnySchema = StandardSchemaV1<unknown, unknown>

/** The app one call is bound to. Its host resolved it, and can tell when it is no longer that app. */
export interface LinkedApp {
  readonly target: AppTarget

  /** Rejects unless the app is still the one this call was bound to, or once `signal` has aborted. */
  check(signal: AbortSignal): Promise<void>
}

/** The one request Kit is sent for an approved action. */
export interface KitRequest {
  readonly service: string
  readonly capability: string
  readonly input: KitInput
}

/**
 * An approved change in words, for the person deciding. Plain text: a host
 * escapes it for its own surface and shows beside it the app it resolved
 * itself.
 */
export interface ActionDescription {
  /** What approving changes, and what it leaves alone. */
  readonly change: string
  /** The exact references the request submits, shown as they will be sent. */
  readonly submits: readonly {
    readonly label: string
    readonly value: string
  }[]
  /** What remains a separate step afterwards. */
  readonly separately: string
}

/**
 * What a package declares about a Kit action beyond `defineAct`: the
 * product's own decisions and the request.
 *
 * The action's `observe` is `defineAct`'s: the declared observation a host
 * runs under the app and caller it pinned, immediately before it claims and
 * sends. Its outcome is what `review` judges, and what it requires is what
 * the host binds for that reading. The capability below is the one thing
 * the action adds to that, and no observation's reads reach it.
 */
export interface KitActionRules<
  Input extends Schema,
  Observed extends Schema,
  Effect,
  Reason extends string,
> {
  /** Kit's key for the service, and the one capability that makes the change. */
  readonly service: string
  readonly capability: string

  /** Whether a fresh reading still calls for exactly the approved change. Only computes. */
  review(
    approved: Validated<Input>,
    observed: Validated<Observed>,
  ): ActionReview<Reason>

  /** The approved change in words. Only computes. */
  describe(approved: Validated<Input>): ActionDescription

  /** The request for the approved change, with nothing added to what was approved. Only computes. */
  request(approved: Validated<Input>): KitRequest

  /**
   * Which effect this is, whoever asks for it: the readable values a host
   * keeps its own record of attempts under. It grants nothing. A host
   * compares it with the app it resolved itself before relying on it.
   */
  effect(approved: Validated<Input>): Effect
}

/** A declared Kit action: a host-performed step of a work, with what a Kit host needs to perform it. */
export type KitAction<
  Input extends Schema,
  Attempt extends Schema,
  Observed extends Schema,
  Effect,
  Reason extends string,
> = ActStep<Input, Attempt, Observed> &
  KitActionRules<Input, Observed, Effect, Reason>

/** A Kit action whose types are not known where it is held: a host's registry, or shared execution. */
export type AnyKitAction = KitAction<
  AnySchema,
  AnySchema,
  AnySchema,
  unknown,
  string
>

/**
 * Declare a change Kit makes for an app. Declaring it performs nothing and
 * sends nothing: a host performs it, once, for a call the person approved.
 */
export function kitAction<
  Input extends Schema,
  Attempt extends Schema,
  Observed extends Schema,
  Effect,
  Reason extends string,
>(
  action: ActDeclaration<Input, Attempt, Observed> &
    KitActionRules<Input, Observed, Effect, Reason>,
): KitAction<Input, Attempt, Observed, Effect, Reason> {
  return defineAct(action)
}

/** Whether a declared act is a Kit action: it names the service and capability Kit is asked for. */
export function isKitAction(declared: object): declared is AnyKitAction {
  const { performedBy, service, capability } = declared as Partial<AnyKitAction>

  return (
    performedBy === 'host' &&
    typeof service === 'string' &&
    typeof capability === 'string'
  )
}

/**
 * Names one authorized call of an action. Its host issues it when it admits
 * the call. A package never makes one up, and never sees one.
 */
export interface CallRef {
  /** What the id is unique within: the host's own name for where the call came from. */
  readonly scope: string
  readonly id: string
}

/** Names one attempt in its host's own record. */
export interface AttemptRef {
  readonly id: string
}

/**
 * What a host's record says became of one attempt's request.
 *
 * - `started`: claimed, and nothing more is known. The request may have been sent.
 * - `not-sent`: the transport was never entered. Only this permits another attempt.
 * - `answered`: Kit answered the one request with its ordinary success.
 * - `unanswered`: the request entered the transport, and no usable success came back.
 */
export type Transport = 'started' | 'not-sent' | 'answered' | 'unanswered'

/** An attempt as a host's record shows it to a reader that did not make it. */
export interface StandingAttempt extends AttemptRef {
  /** `Transport`, or an earlier record format's own word for an attempt that format kept. */
  readonly state: string
  /** Whether it stands in the way of a new attempt at the same effect. */
  readonly blocks: boolean
}

/**
 * What became of one send's request, for the call that made it. This is the
 * record's fact. Whether the call may still be handed it is asked
 * separately, of `withheld`.
 */
export type Sent =
  /** The transport was never entered, and the record says so. */
  | { readonly kind: 'not-sent' }
  /** Kit's ordinary success, and the record says so. */
  | { readonly kind: 'answered' }
  /** The request entered the transport and no usable success came back. The record says so. */
  | { readonly kind: 'unanswered' }
  /**
   * The call learns nothing of the request from this send.
   *
   * - `cancelled`: the call stopped waiting. Its host still records how the request ends.
   * - `record`: how the request ended could not be recorded. The record still says `started`.
   */
  | { readonly kind: 'withheld'; readonly why: 'cancelled' | 'record' }

/**
 * Why a call may no longer be handed an answer.
 *
 * - `cancelled`: the call, or the session it was bound through, has ended.
 * - `authority`: the app or the caller is no longer the bound one.
 */
export type Withheld = 'cancelled' | 'authority'

/**
 * A package's observations for one app as one caller, during one attempt:
 * everything a preparation may use. Nothing here can claim or send.
 */
export interface KitActionReads {
  /**
   * Run a declared observation once, with a handle for each thing that
   * observation requires and for nothing else: its reads reach what its own
   * connections declared, never what another step declared, and never an
   * action's capability. Rejects for a requirement this host does not
   * supply. `input` is the observation's validated input.
   *
   * The app and caller are checked before it, and its answer, the data the
   * observation returned, is handed back only if both still stood after it.
   * Every call reads again: nothing is kept from one call for another.
   */
  observe(observation: AnyObservation, input: unknown): Promise<unknown>

  /** The latest recorded attempt at `effect`, by any call, or undefined when there is none. Sends nothing. */
  standing(
    action: AnyKitAction,
    effect: unknown,
  ): Promise<StandingAttempt | undefined>

  /** Rejects unless the app and caller are still the bound ones. */
  check(): Promise<void>

  /**
   * Why nothing more may be handed on under this binding, or undefined
   * while it may. A host asks this last, before it releases an answer or a
   * report that no reading of its own has just checked.
   */
  withheld(): Promise<Withheld | undefined>
}

/** What a host's record already holds for one call. */
export type Recalled =
  /** This exact call made its attempt already, and `evidence` is what that left. */
  | Extract<ActionClaim<AttemptRef, Transport>, { kind: 'recorded' }>
  /** An attempt under this call's name that is not this call's. It blocks, and answers nothing. */
  | Extract<ActionClaim<AttemptRef, Transport>, { kind: 'existing' }>

/** The same reads, with the record, the claim and the single send of one approved call of one action. */
export interface KitActionCall extends Pick<
  KitActionReads,
  'observe' | 'withheld'
> {
  /**
   * What the record already holds under this call's name, or undefined when
   * the call has made no attempt. Reads the host's own record and nothing
   * else. Rejects when `request` or `effect` is not for the bound action and
   * app, or when the record cannot be read.
   */
  recall(effect: unknown, request: KitRequest): Promise<Recalled | undefined>

  /**
   * Record this call's attempt at `effect`, durably, before anything is sent.
   * Rejects when `request` or `effect` is not for the bound action and app,
   * when the call has ended, or when the record cannot be read or written:
   * nothing is claimed then.
   */
  claim(
    effect: unknown,
    request: KitRequest,
  ): Promise<ActionClaim<AttemptRef, Transport>>

  /**
   * Send the claimed request, at most once. The host that bound this call
   * owns the request and its record until both have settled, also when the
   * call itself stops waiting.
   */
  send(): Promise<Sent>
}

/** Why a host ended an action's request without an answer for the work. */
export type ActionStop =
  /** The host's record could not be read for this call. Nothing was read of the app, claimed or sent now. */
  | 'record-unavailable'
  /** The fresh reading could not be made, or read. Nothing was claimed or sent. */
  | 'review-unavailable'
  /** The attempt could not be recorded, or was not for the bound app. Nothing was sent. */
  | 'claim-unavailable'
  /** An earlier attempt at the same effect stands in the way. Nothing was sent. */
  | 'previous-attempt'
  /** The request may have reached Kit, and no usable answer came back. */
  | 'unanswered'
  /** How the request ended could not be recorded. */
  | 'unrecorded'
  /** The app or caller changed before an answer could be released. A record names what was sent, if anything. */
  | 'authority-changed'
  /** The call ended before an answer could be released. A record names what was sent, if anything. */
  | 'cancelled'

/** What performing an action came to, for the host that runs the work. */
export type ActionOutcome<Reason> =
  /** The work continues with this answer. `attempt` names the attempt behind a provider outcome. */
  | {
      readonly kind: 'admitted'
      readonly answer: Admitted<unknown, unknown>
      readonly attempt?: AttemptRef
    }
  /** The package's own review refused the approved change against what is there now. Nothing was claimed or sent. */
  | { readonly kind: 'refused'; readonly reason: Reason }
  /** The host stopped the request. The work is told nothing. `attempt` names the attempt that matters, when there is one. */
  | {
      readonly kind: 'stopped'
      readonly reason: ActionStop
      readonly attempt?: AttemptRef
    }

/**
 * Perform an approved action once, for any Kit action and any host.
 *
 * The order is the whole of it.
 *
 * 1. The request and the effect are fixed from what was approved.
 * 2. The host's record is asked what this exact call already left. A call
 *    that made its attempt is answered from that record and from nothing
 *    else: the app is not read again, because a reading could only show what
 *    is there now, never what this call's request did.
 * 3. Otherwise the action's observation is read fresh, under the bound app
 *    and caller, and the package's review judges it. The observation is the
 *    declaration the action names, which its work may call as well: this
 *    reading is a new call of it, and no earlier answer stands in for it. It
 *    is asked nothing. A reading that already shows the change answers this
 *    call with nothing claimed or sent. That is this call's own observation:
 *    it is no receipt, and it resolves nothing about an earlier attempt by
 *    another call. Only a review that still calls for the change reaches
 *    the claim, which records this call's attempt before anything is sent,
 *    or finds what stands in the way.
 * 4. Then the one send.
 *
 * An ordinary ending becomes the answer the action declared for it, and is
 * handed on only while the call may still receive it. Any other ending
 * stops the request here. This function never reads the work's report.
 *
 * Rejects only if the package's own `request` or `effect` throws, before
 * anything is read or recorded.
 */
export async function performAction<Reason extends string>(
  action: KitAction<AnySchema, AnySchema, AnySchema, unknown, Reason>,
  approved: unknown,
  call: KitActionCall,
): Promise<ActionOutcome<Reason>> {
  const request = action.request(approved)
  const effect = action.effect(approved)

  let recalled: Recalled | undefined
  try {
    recalled = await call.recall(effect, request)
  } catch {
    return { kind: 'stopped', reason: 'record-unavailable' }
  }
  if (recalled) return fromRecord(action, call, recalled)

  // The work is answered with the reading as the observation supplied it, and validates
  // that once itself. Review reads the validated value, which is never validated again.
  const { observe } = action
  let supplied: unknown
  const admission = await admitAction(action, approved, {
    async observe() {
      // An observation that must be told something is not admitted here: no input is made up for it.
      const unasked = await parseSchema(observe.input, {})
      supplied = await call.observe(observe, unasked)

      return parseSchema(observe.outcome, supplied)
    },

    claim: (claimed) => call.claim(claimed, request),
  })

  switch (admission.kind) {
    case 'satisfied':
      return release(call, {
        kind: 'admission-satisfied',
        observed: supplied,
      })

    case 'refused':
      return { kind: 'refused', reason: admission.reason }

    case 'unavailable':
      return {
        kind: 'stopped',
        reason:
          admission.stage === 'claim'
            ? 'claim-unavailable'
            : 'review-unavailable',
      }

    case 'existing':
    case 'recorded':
      // `recorded` here is this call's own attempt, claimed since it was last asked for.
      return fromRecord(action, call, admission)

    case 'claimed':
      break
  }

  const { attempt } = admission
  const sent = await call.send()

  switch (sent.kind) {
    case 'not-sent':
    case 'answered':
    case 'unanswered':
      return fromRecord(action, call, {
        kind: 'recorded',
        attempt,
        evidence: sent.kind,
      })

    case 'withheld':
      return {
        kind: 'stopped',
        reason: sent.why === 'record' ? 'unrecorded' : 'cancelled',
        attempt,
      }
  }
}

/**
 * What a record lets a call continue with. Only the two ordinary endings of
 * the call's own attempt answer the work. An attempt that is still
 * `started`, or went unanswered, stays unresolved however often its call
 * asks, and anybody else's attempt answers nothing.
 */
async function fromRecord(
  action: AnyKitAction,
  call: KitActionCall,
  recorded: Recalled,
): Promise<ActionOutcome<never>> {
  const { attempt } = recorded
  if (recorded.kind === 'existing')
    return { kind: 'stopped', reason: 'previous-attempt', attempt }

  switch (recorded.evidence) {
    case 'not-sent':
      return release(
        call,
        { kind: 'provider-outcome', outcome: action.answer.notSent },
        attempt,
      )

    case 'answered':
      return release(
        call,
        { kind: 'provider-outcome', outcome: action.answer.answered },
        attempt,
      )

    case 'started':
    case 'unanswered':
      return { kind: 'stopped', reason: 'unanswered', attempt }
  }
}

/**
 * Hand an answer to the work, if the call may still receive one. Every
 * answer leaves through here, so an ended call or a changed app or caller
 * stops the request whatever the record holds.
 */
async function release(
  call: KitActionCall,
  answer: Admitted<unknown, unknown>,
  attempt?: AttemptRef,
): Promise<ActionOutcome<never>> {
  const made = attempt ? { attempt } : {}

  const withheld = await call.withheld()
  if (withheld)
    return {
      kind: 'stopped',
      reason: withheld === 'authority' ? 'authority-changed' : 'cancelled',
      ...made,
    }

  return { kind: 'admitted', answer, ...made }
}
