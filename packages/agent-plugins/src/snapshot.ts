import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import * as posix from './posix-path.ts'
import { PackageError } from './validation.ts'

const utf8Encoder = new TextEncoder()

/**
 * Identifies the complete contents of one package version under
 * `agent-plugin-snapshot/1`: the SHA-256 of the sorted file manifest of paths,
 * byte lengths and per-file hashes. Any changed, added, removed or renamed
 * file produces a different digest.
 */
export type PackageDigest = `sha256:${string}`
/**
 * Names one file within one particular package version. Only a snapshot with
 * the same {@link PackageDigest} can dereference it.
 */
export interface PackageFileReference {
  readonly packageDigest: PackageDigest
  readonly path: string
}
/** A manifest entry. `sha256` is the lowercase hex digest of the original bytes. */
export interface PackageFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
}

/**
 * Lowercase hex SHA-256 of bytes, or of a string's UTF-8 encoding. Unlike a
 * {@link PackageDigest}, it carries no `sha256:` prefix.
 */
export function contentDigest(bytes: Uint8Array | string): string {
  const input = typeof bytes === 'string' ? utf8Encoder.encode(bytes) : bytes
  return bytesToHex(sha256(input))
}

function comparePaths(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function assertPackagePath(path: string): void {
  if (
    !path ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.includes(':') ||
    posix.isAbsolute(path) ||
    posix.normalize(path) !== path ||
    path === '.' ||
    path === '..' ||
    path.startsWith('../') ||
    path.endsWith('/')
  ) {
    throw new PackageError(
      path,
      'expected a normalized package-relative file path',
    )
  }
}

/**
 * Resolves a relative reference, such as a skill's `references/guide.md`,
 * against a package directory (`'.'` for the package root). The result obeys
 * the same path rules as snapshot entries, so a reference cannot escape the
 * package. Throws {@link PackageError} for absolute, escaping or malformed input.
 */
export function resolvePackagePath(base: string, reference: string): string {
  if (
    !reference ||
    posix.isAbsolute(reference) ||
    reference.includes('\\') ||
    reference.includes(':') ||
    reference.includes('\0')
  ) {
    throw new PackageError(reference, 'expected a relative file reference')
  }
  const path = posix.normalize(posix.join(base, reference))
  assertPackagePath(path)
  return path
}

/**
 * An immutable, in-memory copy of every file in one package version. Bytes are
 * copied on construction and on every read, so callers never share backing
 * data. Entries may come from any storage system; `@gladeai/agent-plugins/node`
 * provides filesystem acquisition.
 *
 * Retention here ends with the process. A host that commits a reference beyond
 * that must retain the bytes durably, for example with
 * `encodePackageSnapshot`.
 */
export class PackageSnapshot {
  readonly digest: PackageDigest
  readonly files: readonly PackageFile[]
  #contents: Map<string, Uint8Array>

  constructor(entries: Iterable<readonly [string, Uint8Array | string]>) {
    this.#contents = new Map()
    for (const [path, value] of entries) {
      assertPackagePath(path)
      if (this.#contents.has(path))
        throw new PackageError(path, 'duplicate package path')
      let bytes: Uint8Array
      if (typeof value === 'string') bytes = new TextEncoder().encode(value)
      else bytes = new Uint8Array(value)
      this.#contents.set(path, bytes)
    }
    for (const path of this.#contents.keys()) {
      let parent = posix.dirname(path)
      while (parent !== '.') {
        if (this.#contents.has(parent))
          throw new PackageError(parent, 'path is both a file and a directory')
        parent = posix.dirname(parent)
      }
    }
    this.files = Object.freeze(
      [...this.#contents]
        .map(([path, bytes]) =>
          Object.freeze({
            path,
            bytes: bytes.byteLength,
            sha256: contentDigest(bytes),
          }),
        )
        .sort((a, b) => comparePaths(a.path, b.path)),
    )
    this.digest = `sha256:${contentDigest(JSON.stringify({ format: 'agent-plugin-snapshot/1', files: this.files }))}`
    Object.freeze(this)
  }

  has(path: string): boolean {
    assertPackagePath(path)
    return this.#contents.has(path)
  }

  reference(path: string): PackageFileReference {
    this.read(path)
    return Object.freeze({ packageDigest: this.digest, path })
  }

  read(path: string): Uint8Array {
    assertPackagePath(path)
    const bytes = this.#contents.get(path)
    if (!bytes)
      throw new PackageError(path, 'file is absent from the selected package')
    return bytes.slice()
  }

  readText(path: string): string {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        this.read(path),
      )
    } catch (error) {
      if (error instanceof PackageError) throw error
      throw new PackageError(path, 'expected valid UTF-8 text')
    }
  }

  dereference(reference: PackageFileReference): Uint8Array {
    if (reference.packageDigest !== this.digest) {
      throw new PackageError(
        reference.path,
        'reference belongs to a different package snapshot',
      )
    }
    return this.read(reference.path)
  }
}
