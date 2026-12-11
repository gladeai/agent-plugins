export {
  admitAction,
  type ActionAdmission,
  type ActionClaim,
  type ActionReview,
  type ReviewedAction,
} from './admission.ts'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  parseSchema,
  requireUnreserved,
  type Access,
  type Requirement,
  type Requirements,
} from './operation.ts'

/**
 * Work a package authors once for several hosts: which step follows which.
 *
 * A package declares the steps its work may call, and says what one
 * invocation does with its input: a call, what follows that call's answer,
 * and at last a result. Constructing the work, making a call and saying what
 * follows it perform nothing. A host performs each step the work asks for,
 * keeps what was asked and what was answered, and reads from the work what
 * follows.
 *
 * Schemas follow `defineOperation`. What a call is asked with, what a step
 * answers and what the work returns are the data a schema accepts, and that
 * is what a host retains. An execution, a body and a continuation receive
 * the schema's validated value. A host validates from the retained data each
 * time, and never feeds a validated value back through its schema.
 *
 * Requirements follow `defineOperation` too, and belong to the step that
 * declares them. What a request can need is what its work's declared steps
 * require, and nothing another request of the same package declares.
 *
 * Provisional, and bounded to what one existing-store connection needs: an
 * observation, one act and a result, one call after another.
 */
type Schema = StandardSchemaV1
type AnySchema = StandardSchemaV1<unknown, unknown>

/** The data a schema accepts: what is requested or returned, and what a host retains. */
export type Supplied<S extends Schema> = StandardSchemaV1.InferInput<S>

/** The schema's validated value: what an execution or a handler works with. */
export type Validated<S extends Schema> = StandardSchemaV1.InferOutput<S>

interface Step<Input extends Schema, Outcome extends Schema> {
  /** Names the step in a host's records. A work's steps have distinct names. */
  readonly name: string
  /** What the step is asked. */
  readonly input: Input
  /** What it answers. */
  readonly outcome: Outcome
}

/**
 * A step the package performs itself, with the handle its host binds for
 * each thing it requires.
 *
 * A host may run it again from the start, so it reads and changes nothing.
 * That is the author's statement: `requires` says what a host supplies, and
 * stops nothing else an execution might do.
 *
 * One declaration serves every place the reading is made: a work may call it
 * more than once, and an act may name it as the reading its host makes
 * before it sends. Each of those is its own call with its own answer. What
 * they share is this declaration: its schemas and what it requires.
 */
export interface ObservationStep<
  Input extends Schema,
  Outcome extends Schema,
  Requires extends Requirements = Requirements,
> extends Step<Input, Outcome> {
  readonly performedBy: 'package'
  /** What a host arranges for this step alone. Declaring it binds nothing. */
  readonly requires: Requires & { readonly signal?: never }

  execute(
    request: { readonly input: Validated<Input> },
    access: Access<Requires>,
  ): Promise<Supplied<Outcome>>
}

/** An observation whose types are not known where it is held: a host's plan, or shared execution. */
export type AnyObservation = ObservationStep<AnySchema, AnySchema>

export function defineObservation<
  Input extends Schema,
  Outcome extends Schema,
  const Requires extends Requirements,
>(
  observation: Omit<ObservationStep<Input, Outcome, Requires>, 'performedBy'>,
): ObservationStep<Input, Outcome, Requires> {
  requireUnreserved(observation, 'observation')

  return { ...observation, performedBy: 'package' }
}

/** Whether a value is a declared observation, whatever its schemas and requirements. */
export function isObservation(value: unknown): value is AnyObservation {
  if (typeof value !== 'object' || value === null) return false

  const { performedBy, input, outcome, requires, execute } =
    value as Partial<AnyObservation>

  return (
    performedBy === 'package' &&
    typeof execute === 'function' &&
    typeof requires === 'object' &&
    requires !== null &&
    Boolean(input?.['~standard']) &&
    Boolean(outcome?.['~standard'])
  )
}

/**
 * Run an observation once. `bind` supplies the handle for each requirement
 * the observation declares, and for nothing else: a host that cannot supply
 * one throws there, before the observation runs. `input` is the
 * observation's validated input, and the answer is the data it returned,
 * which its host validates.
 */
export async function observeWith(
  observation: AnyObservation,
  input: unknown,
  bind: (requirement: Requirement<unknown>) => unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const handles: Record<string, unknown> = {}
  for (const [name, requirement] of Object.entries(
    observation.requires as Requirements,
  )) {
    handles[name] = bind(requirement)
  }

  return observation.execute({ input }, { ...handles, signal })
}

/**
 * How a host answers a requested act. Its refusal is neither: a host that
 * will not admit an act stops the invocation and reports that itself.
 */
export type Admitted<Observed, Outcome> =
  /**
   * Admission found the act unnecessary and attempted nothing. `observed` is
   * the checked observation that showed it. This is not a provider's success.
   */
  | { readonly kind: 'admission-satisfied'; readonly observed: Observed }
  /**
   * The host admitted the act and attempted it once. `outcome` is the
   * provider's account of that attempt.
   */
  | { readonly kind: 'provider-outcome'; readonly outcome: Outcome }

type AdmittedSchema<
  Observed extends Schema,
  Attempt extends Schema,
> = StandardSchemaV1<
  Admitted<Supplied<Observed>, Supplied<Attempt>>,
  Admitted<Validated<Observed>, Validated<Attempt>>
>

/**
 * The input of an observation that is asked nothing: `{}` and no other
 * data. An observation that must be told something is not one of these.
 */
export type Unasked = StandardSchemaV1<Record<string, never>, unknown>

/** What a provider declares about an act a package can request. */
export interface ActDeclaration<
  Input extends Schema,
  Attempt extends Schema,
  Observed extends Schema,
> {
  readonly name: string
  /** The exact act: what a host shows, compares and performs. */
  readonly input: Input
  /** What one attempt answers. */
  readonly attempt: Attempt
  /**
   * The reading a host makes, fresh, before it would attempt the act: a
   * declared observation, usually the one the act's own work calls. Its
   * outcome is what admission judges, and what answers the work when that
   * reading shows the act unnecessary. What it requires is what the host
   * arranges for the reading.
   *
   * Naming the observation shares its declaration and no answer. The
   * host's reading is a call of its own, made when the act is admitted.
   *
   * It is asked nothing, because nothing here says how an approved act
   * would become what an observation is asked: a host asks it with `{}`.
   */
  readonly observe: ObservationStep<Unasked, Observed>
  /** Once started, a host never starts the act again. */
  readonly replay: 'never'
  /**
   * What the work is told about an attempt that ended ordinarily: these are
   * the only two ways a provider outcome reaches a continuation.
   *
   * An attempt that began and left no usable answer has no entry. Its host
   * stops the invocation there, keeps its own record of the attempt, and
   * tells the work nothing: no later observation can show which request
   * caused what it sees.
   */
  readonly answer: {
    /** Nothing left the host, so the attempt changed nothing. */
    readonly notSent: Supplied<Attempt>
    /**
     * The provider answered the one request with its ordinary success. That
     * is the provider's acknowledgement, not an observation of the effect.
     */
    readonly answered: Supplied<Attempt>
  }
}

/**
 * A step only a host performs: it has an effect outside the host. The host
 * supplies approval, admission and its own account of every attempt. The
 * package's handler is told how admission and the attempt came out.
 */
export type ActStep<
  Input extends Schema,
  Attempt extends Schema,
  Observed extends Schema,
> = ActDeclaration<Input, Attempt, Observed> & {
  readonly performedBy: 'host'
  /** How a host answered: an attempt's outcome, or the outcome of `observe` that made one unnecessary. */
  readonly outcome: AdmittedSchema<Observed, Attempt>
}

export function defineAct<
  Input extends Schema,
  Attempt extends Schema,
  Observed extends Schema,
  const Declared extends object,
>(
  act: ActDeclaration<Input, Attempt, Observed> & Declared,
): ActStep<Input, Attempt, Observed> & Declared {
  // An untyped package may name anything here. Only a declared observation has an outcome to answer with.
  const named: unknown = act.observe
  if (!isObservation(named)) {
    throw new TypeError(
      `The act ${act.name} names the declared observation its host reads before attempting it.`,
    )
  }

  return {
    ...act,
    performedBy: 'host',
    outcome: admitted(act.observe.outcome, act.attempt),
  }
}

/** Whether a value is a declared host act step. */
export function isAct(
  value: unknown,
): value is ActStep<AnySchema, AnySchema, AnySchema> {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Partial<ActStep<AnySchema, AnySchema, AnySchema>>

  return (
    candidate.performedBy === 'host' &&
    typeof candidate.name === 'string' &&
    candidate.replay === 'never' &&
    Boolean(candidate.input?.['~standard']) &&
    Boolean(candidate.attempt?.['~standard']) &&
    Boolean(candidate.outcome?.['~standard']) &&
    isObservation(candidate.observe) &&
    declaresAnswers(candidate.answer)
  )
}

/** Records the result it is asked with. Recording it completes the request. */
export interface CompletionStep<Result extends Schema> extends Step<
  Result,
  Result
> {
  readonly performedBy: 'record'
}

/** What a host offers: the request's input, and the result the work reports for it. */
export interface WorkRequest<Input extends Schema, Result extends Schema> {
  readonly name: string
  readonly input: Input
  readonly result: Result
  readonly completion: CompletionStep<Result>
}

/** A request whose work reports `Report`, whatever it is asked with. */
export type RequestReporting<Report> = WorkRequest<
  StandardSchemaV1<unknown, unknown>,
  StandardSchemaV1<unknown, Report>
>

export function defineRequest<Input extends Schema, Result extends Schema>(
  request: Omit<WorkRequest<Input, Result>, 'completion'>,
): WorkRequest<Input, Result> {
  return {
    ...request,
    completion: {
      name: `${request.name}.completed`,
      performedBy: 'record',
      input: request.result,
      outcome: request.result,
    },
  }
}

/** Whether a value is a declared work request. */
export function isRequest(
  value: unknown,
): value is WorkRequest<AnySchema, AnySchema> {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Partial<WorkRequest<AnySchema, AnySchema>>

  return (
    typeof candidate.name === 'string' &&
    Boolean(candidate.input?.['~standard']) &&
    Boolean(candidate.result?.['~standard']) &&
    typeof candidate.completion === 'object' &&
    candidate.completion !== null &&
    candidate.completion.performedBy === 'record'
  )
}

declare const RESULT: unique symbol

/**
 * More work an invocation asks for: one call of a declared step, and what
 * follows its answer. It is a description a host reads, and never a promise.
 * Only `Call.after` makes one, so no other object is taken for it.
 */
export interface MoreWork<Result> {
  /** Type only: the result this line of work comes to. */
  readonly [RESULT]: Result
}

/** What a body or a continuation returns: more work, or the invocation's result. */
export type Next<Result> = Result | MoreWork<Result>

/**
 * One call of a declared step. Making it performs nothing and asks for
 * nothing: a host asks the step only once the call is returned with what
 * follows it.
 */
export interface Call<Answer, Result> {
  /**
   * Say what follows this call's answer. The continuation only computes, from
   * the answer and the values around it, and returns more work or the result.
   * A host may run it again whenever it reads its record, and it must then
   * return the same. Nothing here schedules it: there is no `then`.
   */
  after(follow: (answer: Answer) => Next<Result>): MoreWork<Result>
}

/** How a declared use is known in a host's records, when its step is used more than once. */
export interface Use {
  readonly as?: string
}

/** What a work's constructor is given: a way to declare each step it may call. */
export interface Work<Result> {
  /**
   * Declare a step this work may call, once, before any invocation. The
   * declaration is what a host learns the work can need. What it returns
   * makes a call from the data the step is asked with.
   */
  use<Input extends Schema, Outcome extends Schema>(
    step: ObservationStep<Input, Outcome>,
    use?: Use,
  ): (
    input: Supplied<NoInfer<Input>>,
  ) => Call<Validated<NoInfer<Outcome>>, Result>

  use<Input extends Schema, Attempt extends Schema, Observed extends Schema>(
    step: ActStep<Input, Attempt, Observed>,
    use?: Use,
  ): (
    input: Supplied<NoInfer<Input>>,
  ) => Call<
    Admitted<Validated<NoInfer<Observed>>, Validated<NoInfer<Attempt>>>,
    Result
  >
}

declare const WORK: unique symbol

/** A package's work, as a host constructs it. */
export interface WorkDefinition {
  /** Type only: nothing but `defineWork` makes one. */
  readonly [WORK]?: never
}

/** What one invocation does with its validated input. */
type Body = (input: unknown) => unknown

interface Defined {
  readonly request: WorkRequest<AnySchema, AnySchema>
  readonly construct: (work: Work<unknown>) => Body
}

const definitions = new WeakMap<object, Defined>()

/**
 * Define the work a request is answered by. The request and the steps supply
 * every type, and each observation says itself what it requires.
 *
 * The constructor declares the steps the work may call and returns what one
 * invocation does with its input. Values an invocation has are ordinary
 * values there: a continuation reads an earlier answer from the scope around
 * it, and nothing carries it through a later step's input.
 */
export function defineWork<Input extends Schema, Result extends Schema>(
  request: WorkRequest<Input, Result>,
  construct: (
    work: Work<Supplied<NoInfer<Result>>>,
  ) => (input: Validated<NoInfer<Input>>) => Next<Supplied<NoInfer<Result>>>,
): WorkDefinition {
  const definition: WorkDefinition = Object.freeze({})
  definitions.set(definition, { request, construct } as unknown as Defined)

  return definition
}

/** Whether a value is a work definition created by `defineWork`. */
export function isWorkDefinition(value: unknown): value is WorkDefinition {
  return typeof value === 'object' && value !== null && definitions.has(value)
}

/** A step, told apart by who performs it. */
type PerformedStep =
  | { readonly kind: 'observation'; readonly step: AnyObservation }
  | {
      readonly kind: 'act'
      readonly step: ActStep<AnySchema, AnySchema, AnySchema>
    }
  | { readonly kind: 'completion'; readonly step: CompletionStep<AnySchema> }

/** One declared use, in the order the work declared it. The request's completion comes last. */
export type PlannedStep = PerformedStep & {
  readonly slot: number
  /** Names the use in a host's records. It is the step's own name unless the work gave another. */
  readonly name: string
}

/** What an invocation asks for next: a step, and the data it is asked with, copied when it was asked. */
export interface Requested {
  readonly slot: number
  readonly input: unknown
}

/** One call an invocation made, and how it was answered. */
export interface Answered {
  readonly slot: number
  /** The data the call was asked with, as its host retained it. */
  readonly supplied: unknown
  /** The step's validated outcome. */
  readonly outcome: unknown
}

/**
 * What one invocation has been through. Its host owns it and retains it
 * however it retains anything. A plan keeps nothing about an invocation, so
 * one plan serves any number of them, and two with equal input stay two.
 */
export interface Invocation {
  /** The request's validated input. */
  readonly input: unknown
  /** Each call the work made, in the order it made them. A call is known by its place here. */
  readonly answered: readonly Answered[]
}

/** A constructed work: the steps it may call, and what follows any history of them. */
export interface WorkPlan {
  readonly request: WorkRequest<AnySchema, AnySchema>
  /**
   * Every step the work declared. A host reads what the request can need
   * from these, before any invocation and without performing one.
   */
  readonly steps: readonly PlannedStep[]
  readonly completion: Extract<PlannedStep, { kind: 'completion' }>

  /**
   * Read what the work asks for after `invocation`: its next call, or its
   * completion asked with the result. Nothing is performed.
   *
   * This runs the work's body and each continuation again over the validated
   * values, and refuses a history the work would not have made: every
   * retained call must be the step, asked with the data, that the work asks
   * for at that place. A body or continuation that throws asks for nothing.
   */
  follow(invocation: Invocation): Requested
}

interface Ask {
  /** The construction whose use made the call. */
  readonly plan: object
  readonly slot: number
  readonly input: unknown
  readonly follow: (answer: unknown) => unknown
}

/** Returned work is known by membership here, so no data a schema validates can pass for it. */
const asks = new WeakMap<object, Ask>()
const calls = new WeakSet<object>()

const CLOSED = 'A work declares its steps only inside its constructor.'

/** Read a package's declarations. Nothing is performed. */
export function constructWork(definition: WorkDefinition): WorkPlan {
  const defined = definitions.get(definition)
  if (!defined) throw new TypeError('That is not defined work.')

  const { request } = defined
  const plan = Object.freeze({})
  const steps: PlannedStep[] = []
  let constructing = true

  const declare = (name: string, step: PlannedStep['step']): PlannedStep => {
    if (steps.some((each) => each.name === name))
      throw new TypeError(`Two steps are both named ${name}.`)

    const planned = { slot: steps.length, name, ...kindOf(step) }
    steps.push(planned)

    return planned
  }

  const work = {
    use(
      step: Exclude<PlannedStep['step'], CompletionStep<AnySchema>>,
      use: Use = {},
    ) {
      if (!constructing) throw new TypeError(CLOSED)
      if (step.performedBy === 'package' && !isObservation(step)) {
        throw new TypeError(
          'An observation declares its schemas, what it requires and how it reads.',
        )
      }
      if (
        step.performedBy === 'host' &&
        (step.replay !== 'never' ||
          !step.attempt?.['~standard'] ||
          !isObservation(step.observe) ||
          !declaresAnswers(step.answer))
      ) {
        throw new TypeError(
          'A host act requires its provider replay policy, its observation and its two ordinary answers.',
        )
      }

      const { slot } = declare(use.as ?? step.name, step)

      return (input: unknown): Call<unknown, unknown> => {
        const asked = structuredClone(input)

        const call: Call<unknown, unknown> = Object.freeze({
          after(follow: (answer: unknown) => unknown): MoreWork<unknown> {
            if (typeof follow !== 'function') {
              throw new TypeError(
                'What follows a call is a function of its answer.',
              )
            }

            // The brand exists in types alone. At run time, more work is known by its place in `asks`.
            const more = Object.freeze({}) as MoreWork<unknown>
            asks.set(more, { plan, slot, input: asked, follow })

            return more
          },
        })
        calls.add(call)

        return call
      }
    },
  }

  let body: Body
  try {
    body = defined.construct(work as unknown as Work<unknown>)
  } finally {
    constructing = false
  }
  if (typeof body !== 'function') {
    throw new TypeError(
      'A work’s constructor returns what one invocation does with its input.',
    )
  }

  const completion = declare(request.completion.name, request.completion)
  if (completion.kind !== 'completion')
    throw new TypeError('A request is completed by its own completion.')

  /** Read what a body or continuation returned: the call it asks for, or no call and a result. */
  const askedBy = (returned: unknown): Ask | undefined => {
    if (typeof returned !== 'object' || returned === null) return undefined

    if ('then' in returned && typeof returned.then === 'function') {
      // The rejection of a promise nobody may await is not this process's to report.
      Promise.resolve(returned).catch(() => {})
      throw new TypeError(
        'A work’s body and its continuations finish synchronously.',
      )
    }
    if (calls.has(returned))
      throw new TypeError('A returned call says what follows its answer.')

    const ask = asks.get(returned)
    if (ask && ask.plan !== plan)
      throw new TypeError(
        'That call was made by another construction of this work.',
      )

    return ask
  }

  return {
    request,
    steps,
    completion,

    follow(invocation) {
      let returned = body(invocation.input)

      for (const answered of invocation.answered) {
        const ask = askedBy(returned)
        if (!ask) {
          throw new TypeError(
            `The work completes where its record has a call of ${nameOf(steps, answered.slot)}.`,
          )
        }
        if (
          ask.slot !== answered.slot ||
          !sameData(ask.input, answered.supplied)
        ) {
          throw new TypeError(
            `The work calls ${nameOf(steps, ask.slot)} where its record has a different call of ${nameOf(steps, answered.slot)}.`,
          )
        }

        returned = ask.follow(answered.outcome)
      }

      const ask = askedBy(returned)
      if (ask) return { slot: ask.slot, input: structuredClone(ask.input) }

      return { slot: completion.slot, input: structuredClone(returned) }
    },
  }
}

/** Where a host that follows one invocation in memory stopped. */
export type Stop =
  /**
   * The work asks for an act. Nothing was performed. `supplied` is the data
   * the work asked it with and `input` its validated value. `invocation` is
   * what the invocation had been through when it asked, for whoever resumes it.
   */
  | {
      readonly at: 'act'
      readonly slot: number
      readonly step: Extract<PlannedStep, { kind: 'act' }>['step']
      readonly supplied: unknown
      readonly input: unknown
      readonly invocation: Invocation
    }
  /** The work asks to record its result. `report` is the validated result. */
  | {
      readonly at: 'completion'
      readonly supplied: unknown
      readonly report: unknown
    }

/**
 * Performs one of the package's own observations, with the handles its host
 * binds for what that observation requires. It is where a host puts its own
 * checks around the read. `input` is the observation's validated input.
 */
export type Observe = (
  observation: Extract<PlannedStep, { kind: 'observation' }>,
  input: unknown,
) => Promise<unknown>

/**
 * Start one invocation in this process, and follow it until it asks for
 * something only its host can do: an act, or recording the result.
 *
 * This is for a host that keeps an invocation in memory. `input` is the data
 * the request was made with. A host that records its steps keeps each
 * invocation's history itself and reads what follows it from `WorkPlan`.
 */
export async function start(
  plan: WorkPlan,
  input: unknown,
  observe: Observe,
): Promise<Stop> {
  return advance(
    plan,
    { input: await parseSchema(plan.request.input, input), answered: [] },
    observe,
  )
}

/**
 * Continue past an act with how its host answered it. `answer` is the data
 * the host retained. The act's own validated input is used as it was.
 */
export async function resume(
  plan: WorkPlan,
  act: Extract<Stop, { at: 'act' }>,
  answer: Admitted<unknown, unknown>,
  observe: Observe,
): Promise<Stop> {
  const outcome = await parseSchema(act.step.outcome, answer)

  return advance(
    plan,
    answeredWith(
      act.invocation,
      { slot: act.slot, input: act.supplied },
      outcome,
    ),
    observe,
  )
}

async function advance(
  plan: WorkPlan,
  from: Invocation,
  observe: Observe,
): Promise<Stop> {
  let invocation = from

  for (;;) {
    const requested = plan.follow(invocation)
    const planned = plan.steps[requested.slot]!

    const input = await parseSchema(planned.step.input, requested.input)
    if (planned.kind === 'completion')
      return { at: 'completion', supplied: requested.input, report: input }
    if (planned.kind === 'act') {
      return {
        at: 'act',
        slot: planned.slot,
        step: planned.step,
        supplied: requested.input,
        input,
        invocation,
      }
    }

    const outcome = await parseSchema(
      planned.step.outcome,
      await observe(planned, input),
    )

    invocation = answeredWith(invocation, requested, outcome)
  }
}

function answeredWith(
  invocation: Invocation,
  asked: Requested,
  outcome: unknown,
): Invocation {
  return {
    input: invocation.input,
    answered: [
      ...invocation.answered,
      { slot: asked.slot, supplied: asked.input, outcome },
    ],
  }
}

function nameOf(steps: readonly PlannedStep[], slot: number): string {
  return steps[slot]?.name ?? 'a step this work does not declare'
}

/**
 * Whether two values are the same data. A host may keep what it retains as
 * JSON, so a property holding `undefined` is the same as an absent one.
 */
function sameData(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    left === null ||
    right === null
  )
    return false

  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((each, index) => sameData(each, right[index]))
    )
  }
  if (!isRecord(left) || !isRecord(right)) return false

  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(
    (key) => sameData(left[key], right[key]),
  )
}

function isRecord(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
}

/** Both ordinary answers are present, whatever data they are. */
function declaresAnswers(answer: unknown): boolean {
  return (
    typeof answer === 'object' &&
    answer !== null &&
    Object.hasOwn(answer, 'notSent') &&
    Object.hasOwn(answer, 'answered')
  )
}

function kindOf(step: PlannedStep['step']): PerformedStep {
  switch (step.performedBy) {
    case 'package':
      return { kind: 'observation', step }
    case 'host':
      return { kind: 'act', step }
    case 'record':
      return { kind: 'completion', step }
  }
}

/**
 * An act's recorded answer, validated by the schemas its provider declared:
 * its observation's outcome, or its attempt. Each is validated here once,
 * from the data a host retained.
 * Await validation across realms as well as locally constructed Promises.
 */
function admitted<Observed extends Schema, Attempt extends Schema>(
  observed: Observed,
  attempt: Attempt,
): AdmittedSchema<Observed, Attempt> {
  type Result = StandardSchemaV1.Result<
    Admitted<Validated<Observed>, Validated<Attempt>>
  >

  const within = <Value>(
    result:
      | StandardSchemaV1.Result<Value>
      | Promise<StandardSchemaV1.Result<Value>>,
    wrap: (value: Value) => Admitted<Validated<Observed>, Validated<Attempt>>,
  ): Result | Promise<Result> => {
    const wrapped = (settled: StandardSchemaV1.Result<Value>): Result =>
      settled.issues
        ? { issues: settled.issues }
        : { value: wrap(settled.value) }

    return Promise.resolve(result).then(wrapped)
  }

  return {
    '~standard': {
      version: 1,
      vendor: '@gladeai/agent-plugins',

      validate(value) {
        if (typeof value === 'object' && value !== null && 'kind' in value) {
          if (value.kind === 'admission-satisfied' && 'observed' in value) {
            return within<Validated<Observed>>(
              observed['~standard'].validate(value.observed),
              (reading) => ({
                kind: 'admission-satisfied',
                observed: reading,
              }),
            )
          }

          if (value.kind === 'provider-outcome' && 'outcome' in value) {
            return within<Validated<Attempt>>(
              attempt['~standard'].validate(value.outcome),
              (outcome) => ({
                kind: 'provider-outcome',
                outcome,
              }),
            )
          }
        }

        return {
          issues: [{ message: 'Expected how a host answered the act.' }],
        }
      },
    },
  }
}
