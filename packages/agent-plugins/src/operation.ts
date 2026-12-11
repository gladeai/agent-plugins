import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec'

declare const HANDLE: unique symbol

/**
 * Something an operation needs that only its host can supply: a connection,
 * an account, a workspace.
 *
 * A requirement is declared with a provider's own support package and says
 * what that provider needs to know. This package reads only `provider`. The
 * operation never sees the requirement's credential or how it was arranged:
 * at execution it receives the handle the provider binds in its place.
 */
export interface Requirement<Handle> {
  /** Names the provider a host must have in order to run the operation. */
  readonly provider: string
  /** Type only: what the operation receives in place of this requirement. */
  readonly [HANDLE]?: Handle
}

export type Requirements = Readonly<Record<string, Requirement<unknown>>>

/** `execute` receives the host's cancellation under this name, so no requirement may take it. */
export const RESERVED_NAMES: readonly string[] = ['signal']

/** The handle for each named requirement. */
export type Handles<Requires extends Requirements> = {
  readonly [Name in keyof Requires]: Requires[Name] extends Requirement<
    infer Handle
  >
    ? Handle
    : never
}

/** What `execute` works with: its requirements' handles, and the host's cancellation. */
export type Access<Requires extends Requirements> = Handles<Requires> & {
  readonly signal: AbortSignal
}

/**
 * One thing a package offers a model, with what it needs from a host.
 *
 * `name`, `description`, `inputSchema` and the two `present` functions are
 * what the model sees. `requires` is what the host arranges, and the model
 * never sees it.
 *
 * Supplied input and returned output are JSON data. Schemas may transform
 * them: execute receives validated input; present receives validated output.
 * Durable hosts retain the supplied/returned data and validate from that,
 * never by feeding a transformed value back through its schema. Validation
 * must be repeatable and must not perform service work.
 */
export interface Operation<
  Requires extends Requirements = Requirements,
  Input = unknown,
  Output = unknown,
  Returned = Output,
> {
  /** The package's own name for the operation. A host may offer it under another. */
  readonly name: string
  readonly description: string
  /** Validation plus model-facing JSON Schema conversion; Zod implements both. */
  readonly input: StandardSchemaV1<unknown, Input> &
    StandardJSONSchemaV1<unknown, Input>
  /** Generated from input's Standard JSON Schema interface, in input mode. */
  readonly inputSchema: Readonly<Record<string, unknown>>
  /** Validates the value execute returns, before presentation or durable reuse. */
  readonly output: StandardSchemaV1<Returned, Output>
  /** For the person, before the operation runs. */
  readonly approval: {
    /** A short name for the action, such as `Read Slack thread`. */
    readonly title: string
    /** What the host shows while it runs. */
    readonly progress: string
    /** The question the person answers. */
    readonly question: string
    /** What in this input the person is agreeing to, shown as given. */
    subject(input: Input): string
  }
  readonly requires: Requires & { readonly signal?: never }

  /**
   * Runs from `input` alone and changes nothing outside the host, so a host
   * may run it again from the start: after access is arranged, or in another
   * process. That is the author's statement. A provider's handle may offer
   * only what the provider's package declared as reads, and nothing can
   * check what the operation does besides.
   */
  execute(
    request: { readonly input: Input },
    access: Access<Requires>,
  ): Promise<Returned>

  /** What the model reads for a finished run. */
  present(output: Output): string
  /**
   * What the model reads when the run produced nothing. `reason` is a
   * sentence the host wrote about why.
   */
  presentUnfinished(reason: string): string
}

/** An operation whose input and output types are not known where it is held. */
// The erased types belong to each operation's schemas.
// oxlint-disable-next-line typescript/no-explicit-any
export type AnyOperation = Operation<Requirements, any, any, any>

type InputSchema = StandardSchemaV1 & StandardJSONSchemaV1

type DefinedOperation<
  Requires extends Requirements,
  Input extends InputSchema,
  Output extends StandardSchemaV1,
> = Omit<
  Operation<
    Requires,
    StandardSchemaV1.InferOutput<Input>,
    StandardSchemaV1.InferOutput<Output>,
    StandardSchemaV1.InferInput<Output>
  >,
  'input' | 'output'
> & {
  readonly input: Input
  readonly output: Output
}

/** Accept schemas directly, infer execution/presentation types, and derive the model's schema. */
export function defineOperation<
  const Requires extends Requirements,
  Input extends InputSchema,
  Output extends StandardSchemaV1,
>(
  operation: Omit<DefinedOperation<Requires, Input, Output>, 'inputSchema'>,
): DefinedOperation<Requires, Input, Output> {
  requireUnreserved(operation)

  return {
    ...operation,
    inputSchema: operation.input['~standard'].jsonSchema.input({
      target: 'draft-07',
    }),
  }
}

/** Whether a value is a declared operation. */
export function isOperation(value: unknown): value is AnyOperation {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Partial<AnyOperation>

  return (
    typeof candidate.name === 'string' &&
    typeof candidate.description === 'string' &&
    Boolean(candidate.input?.['~standard']) &&
    Boolean(candidate.output?.['~standard']) &&
    typeof candidate.requires === 'object' &&
    candidate.requires !== null &&
    typeof candidate.execute === 'function' &&
    typeof candidate.present === 'function' &&
    typeof candidate.presentUnfinished === 'function'
  )
}

/** Await either synchronous or asynchronous Standard Schema validation. */
export async function parseSchema<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
): Promise<Output> {
  const result = await schema['~standard'].validate(value)
  if (result.issues)
    throw new TypeError(result.issues.map((issue) => issue.message).join(' '))

  return result.value
}

/** `declared` is an operation, or anything else that executes with its requirements' handles: `what` says which. */
export function requireUnreserved(
  declared: { readonly name: string; readonly requires: Requirements },
  what = 'operation',
): void {
  for (const name of Object.keys(declared.requires)) {
    if (RESERVED_NAMES.includes(name)) {
      throw new TypeError(
        `The ${what} ${declared.name} names a requirement \`${name}\`, which execution reserves.`,
      )
    }
  }
}
