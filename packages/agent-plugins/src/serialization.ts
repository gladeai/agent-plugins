import { Buffer } from 'node:buffer'
import { PackageSnapshot, type PackageDigest } from './snapshot.ts'
import { exactKeys, mapping, PackageError, text } from './validation.ts'

const format = 'agent-plugin-bytes/1'

function assertLimit(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)
    throw new PackageError('snapshot', 'expected a positive byte limit')
}

/**
 * Encodes the complete snapshot, including binary supporting files, as
 * `agent-plugin-bytes/1`: UTF-8 JSON carrying the package digest and each
 * file's path and canonical base64 bytes in manifest order. Throws
 * {@link PackageError} before exceeding the host's byte limit.
 */
export function encodePackageSnapshot(
  snapshot: PackageSnapshot,
  maxBytes: number,
): Uint8Array {
  assertLimit(maxBytes)
  const prefix = `{"format":${JSON.stringify(format)},"packageDigest":${JSON.stringify(snapshot.digest)},"files":[`
  const files: string[] = []
  let size = Buffer.byteLength(prefix) + 2
  for (const file of snapshot.files) {
    // Check the binary expansion before allocating its encoded string.
    const minimum = 4 * Math.ceil(file.bytes / 3)
    if (size + minimum > maxBytes)
      throw new PackageError(
        'snapshot',
        'encoded package exceeds the byte limit',
      )
    const entry = JSON.stringify({
      path: file.path,
      base64: Buffer.from(snapshot.read(file.path)).toString('base64'),
    })
    size += Buffer.byteLength(entry) + (files.length === 0 ? 0 : 1)
    if (size > maxBytes)
      throw new PackageError(
        'snapshot',
        'encoded package exceeds the byte limit',
      )
    files.push(entry)
  }
  if (size > maxBytes)
    throw new PackageError('snapshot', 'encoded package exceeds the byte limit')
  return Buffer.from(`${prefix}${files.join(',')}]}`)
}

/**
 * Rebuilds a snapshot from `agent-plugin-bytes/1` and verifies that its
 * recomputed digest is the one the host selected. The embedded digest is not
 * trusted on its own; non-canonical base64, invalid paths and duplicates are
 * rejected.
 */
export function decodePackageSnapshot(
  bytes: Uint8Array,
  expectedDigest: PackageDigest,
  maxBytes: number,
): PackageSnapshot {
  assertLimit(maxBytes)
  if (bytes.byteLength > maxBytes)
    throw new PackageError('snapshot', 'encoded package exceeds the byte limit')
  const saved = mapping(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    'snapshot',
  )
  exactKeys(saved, ['format', 'packageDigest', 'files'], [], 'snapshot')
  if (saved.format !== format || saved.packageDigest !== expectedDigest)
    throw new PackageError(
      'snapshot',
      'encoding or package identity differs from the selection',
    )
  if (!Array.isArray(saved.files))
    throw new PackageError('snapshot.files', 'expected an array')
  const entries = saved.files.map((value: unknown, index: number) => {
    const location = `snapshot.files[${index}]`
    const file = mapping(value, location)
    exactKeys(file, ['path', 'base64'], [], location)
    const path = text(file.path, `${location}.path`)
    const base64 = text(file.base64, `${location}.base64`)
    const content = Buffer.from(base64, 'base64')
    if (content.toString('base64') !== base64)
      throw new PackageError(location, 'expected canonical base64 bytes')
    return [path, content] as const
  })
  const snapshot = new PackageSnapshot(entries)
  if (snapshot.digest !== expectedDigest)
    throw new PackageError(
      'snapshot',
      'file manifest differs from the selected package',
    )
  return snapshot
}
