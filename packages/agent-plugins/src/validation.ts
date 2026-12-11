export class PackageError extends Error {
  readonly path: string

  constructor(path: string, message: string) {
    super(`${path}: ${message}`)
    this.name = 'PackageError'
    this.path = path
  }
}

export function mapping(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new PackageError(path, 'expected an object')
  }
  return value as Record<string, unknown>
}

export function text(value: unknown, path: string): string {
  if (typeof value !== 'string')
    throw new PackageError(path, 'expected a string')
  return value
}

export function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): void {
  for (const key of required) {
    if (!(key in value))
      throw new PackageError(`${path}.${key}`, 'required field is missing')
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw new PackageError(`${path}.${key}`, 'unsupported field')
    }
  }
}

export function freeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
