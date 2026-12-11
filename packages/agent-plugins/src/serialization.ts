import { PackageSnapshot, type PackageDigest } from './snapshot.ts'
import { exactKeys, mapping, PackageError, text } from './validation.ts'

const format = 'agent-plugin-bytes/1'
const utf8Encoder = new TextEncoder()
const base64Alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const base64Lookup = new Int8Array(128).fill(-1)
for (let i = 0; i < base64Alphabet.length; i++)
  base64Lookup[base64Alphabet.charCodeAt(i)] = i

function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const hasB1 = i + 1 < bytes.length
    const hasB2 = i + 2 < bytes.length
    const b1 = hasB1 ? bytes[i + 1]! : 0
    const b2 = hasB2 ? bytes[i + 2]! : 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    parts.push(
      base64Alphabet[(triplet >>> 18) & 63]! +
        base64Alphabet[(triplet >>> 12) & 63]! +
        (hasB1 ? base64Alphabet[(triplet >>> 6) & 63]! : '=') +
        (hasB2 ? base64Alphabet[triplet & 63]! : '='),
    )
  }
  return parts.join('')
}

function decodeCanonicalBase64(input: string, location: string): Uint8Array {
  if (input.length === 0) return new Uint8Array(0)
  if (input.length % 4 !== 0)
    throw new PackageError(location, 'expected canonical base64 bytes')
  const pad = input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0
  const outputLength = (input.length / 4) * 3 - pad
  const out = new Uint8Array(outputLength)
  let outOffset = 0
  for (let i = 0; i < input.length; i += 4) {
    const c0 = input.charCodeAt(i)
    const c1 = input.charCodeAt(i + 1)
    const c2 = input.charCodeAt(i + 2)
    const c3 = input.charCodeAt(i + 3)
    const v0 = c0 < 128 ? base64Lookup[c0]! : -1
    const v1 = c1 < 128 ? base64Lookup[c1]! : -1
    if (v0 < 0 || v1 < 0)
      throw new PackageError(location, 'expected canonical base64 bytes')
    const isLast = i + 4 === input.length
    if (isLast && pad === 2) {
      if (c2 !== 61 || c3 !== 61 || (v1 & 0x0f) !== 0)
        throw new PackageError(location, 'expected canonical base64 bytes')
      out[outOffset++] = (v0 << 2) | (v1 >>> 4)
    } else if (isLast && pad === 1) {
      const v2 = c2 < 128 ? base64Lookup[c2]! : -1
      if (v2 < 0 || c3 !== 61 || (v2 & 0x03) !== 0)
        throw new PackageError(location, 'expected canonical base64 bytes')
      out[outOffset++] = (v0 << 2) | (v1 >>> 4)
      out[outOffset++] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
    } else {
      const v2 = c2 < 128 ? base64Lookup[c2]! : -1
      const v3 = c3 < 128 ? base64Lookup[c3]! : -1
      if (v2 < 0 || v3 < 0)
        throw new PackageError(location, 'expected canonical base64 bytes')
      out[outOffset++] = (v0 << 2) | (v1 >>> 4)
      out[outOffset++] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
      out[outOffset++] = ((v2 & 0x03) << 6) | v3
    }
  }
  return out
}

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength
}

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
  let size = utf8ByteLength(prefix) + 2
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
      base64: encodeBase64(snapshot.read(file.path)),
    })
    size += utf8ByteLength(entry) + (files.length === 0 ? 0 : 1)
    if (size > maxBytes)
      throw new PackageError(
        'snapshot',
        'encoded package exceeds the byte limit',
      )
    files.push(entry)
  }
  if (size > maxBytes)
    throw new PackageError('snapshot', 'encoded package exceeds the byte limit')
  return utf8Encoder.encode(`${prefix}${files.join(',')}]}`)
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
    const content = decodeCanonicalBase64(base64, location)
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
