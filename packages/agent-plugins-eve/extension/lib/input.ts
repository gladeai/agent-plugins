/** A value that JSON stores without changing it. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/** What a Standard Schema's `validate` returns. */
export type InputSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly InputSchemaIssue[] }

export interface InputSchemaIssue {
  readonly message: string
  readonly path?:
    | readonly (PropertyKey | { readonly key: PropertyKey })[]
    | undefined
}

/**
 * A schema for the plugin's input, in the [Standard Schema](https://standardschema.dev)
 * form: a Zod schema is one. `Output` is what `validate` reports on success,
 * which is the value the plugin's `prepare` receives.
 *
 * The schema must validate synchronously. `validate` is typed as Standard
 * Schema types it, with a result or a promise of one, because that is the type
 * every Zod schema declares; a type without the promise would refuse them all.
 * A schema that does return a promise, such as a Zod schema with an
 * asynchronous refinement, is refused when the turn starts, before the plugin
 * prepares. The promise is not awaited; if it later rejects, that is discarded.
 * Glade's host validates a plugin's input synchronously too, so a schema a
 * plugin publishes behaves the same in both hosts.
 */
export interface InputSchema<Output> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => InputSchemaResult<Output> | Promise<InputSchemaResult<Output>>
  }
}

/**
 * The one input a preparation uses: what the host read, as the plugin's schema
 * accepts it synchronously, checked to be JSON and frozen.
 *
 * The plugin prepares from this value and the session keeps it, so the two
 * cannot differ. Nothing is adjusted to make that true. A value that JSON would
 * store differently is refused here, before the plugin sees it: `undefined`, a
 * number that is not finite or is negative zero, a missing array element, a key
 * that is not an enumerable string, a value that contains itself, or anything
 * that is not a plain object, plain array, string, number, boolean or `null`.
 */
export function acceptedInput(
  schema: InputSchema<unknown>,
  read: unknown,
  plugin: string,
): JsonValue {
  const result = schema['~standard'].validate(read)
  if (isThenable(result)) {
    // Refused, not awaited. Its outcome is still observed and discarded: a
    // validation that rejects would otherwise be an unhandled rejection, which
    // ends the host's process.
    Promise.resolve(result).then(discard, discard)
    throw new Error(
      `The input schema of ${plugin} must validate synchronously.`,
    )
  }
  if (result.issues !== undefined)
    throw new Error(
      `readInput returned input that ${plugin} does not accept: ${result.issues.map(describe).join('; ')}`,
    )
  return durableJson(result.value, `The input of ${plugin}`)
}

/** A promise, from this realm or another, or anything else with a `then`. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function discard(): void {}

/**
 * A frozen copy of `value`, or an error naming the first part of it that JSON
 * would not store as it is. `what` names the value in that error.
 */
export function durableJson(value: unknown, what: string): JsonValue {
  return copy(value, what, '', new Set())
}

/**
 * `within` holds the objects and arrays that contain `value`, so a value that
 * refers back to one of them is refused where it does so. The same object
 * reached twice without containing itself is copied at each place, as JSON
 * stores it.
 */
function copy(
  value: unknown,
  what: string,
  path: string,
  within: Set<object>,
): JsonValue {
  const refuse = (problem: string): never => {
    throw new Error(`${path === '' ? what : `${what}, at ${path},`} ${problem}`)
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0))
      refuse(`is ${describeNumber(value)}, which JSON cannot store.`)
    return value
  }
  if (typeof value !== 'object')
    return refuse(`is ${describeOther(value)}, which JSON cannot store.`)
  if (within.has(value))
    refuse('refers back to a value that contains it, which JSON cannot store.')
  const prototype: unknown = Object.getPrototypeOf(value)
  within.add(value)
  try {
    if (Array.isArray(value)) {
      if (prototype !== Array.prototype)
        refuse('is not a plain array, so JSON would not store it as it is.')
      const items: JsonValue[] = []
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index))
          refuse(`has no element ${index}, which JSON stores as null.`)
        items.push(copy(value[index], what, `${path}[${index}]`, within))
      }
      if (Reflect.ownKeys(value).length !== value.length + 1)
        refuse('has a key that is not an element, which JSON would not store.')
      return Object.freeze(items)
    }
    if (prototype !== Object.prototype && prototype !== null)
      refuse('is not a plain object, so JSON would not store it as it is.')
    const keys = Object.keys(value)
    // JSON keeps enumerable string keys only.
    if (Reflect.ownKeys(value).length !== keys.length)
      refuse('has a symbol or hidden key, which JSON would not store.')
    return Object.freeze(
      Object.fromEntries(
        keys.map((key) => [
          key,
          copy(
            (value as Record<string, unknown>)[key],
            what,
            path === '' ? key : `${path}.${key}`,
            within,
          ),
        ]),
      ),
    )
  } finally {
    within.delete(value)
  }
}

function describeNumber(value: number): string {
  return Object.is(value, -0) ? 'negative zero' : String(value)
}

function describeOther(value: unknown): string {
  return value === undefined ? 'undefined' : `a ${typeof value}`
}

function describe(issue: InputSchemaIssue): string {
  const path = (issue.path ?? [])
    .map((segment) =>
      String(typeof segment === 'object' ? segment.key : segment),
    )
    .join('.')
  return path === '' ? issue.message : `${path}: ${issue.message}`
}
