import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PackageSnapshot,
  encodePackageSnapshot,
  decodePackageSnapshot,
} from '../src/index.ts'

test('retained bytes rebuild the entire package and preserve binary references', () => {
  const snapshot = new PackageSnapshot([
    ['plugin.json', '{"name":"sample"}'],
    ['skills/example/SKILL.md', 'Read references/data.bin'],
    ['skills/example/references/data.bin', new Uint8Array([0, 128, 255])],
  ])
  const encoded = encodePackageSnapshot(snapshot, 4096)
  const restored = decodePackageSnapshot(encoded, snapshot.digest, 4096)
  assert.equal(restored.digest, snapshot.digest)
  assert.deepEqual(restored.files, snapshot.files)
  assert.deepEqual(
    restored.read('skills/example/references/data.bin'),
    new Uint8Array([0, 128, 255]),
  )
  encoded.fill(0)
  assert.deepEqual(
    restored.read('skills/example/references/data.bin'),
    new Uint8Array([0, 128, 255]),
  )
})

test('changed supporting bytes cannot retain the previous package identity', () => {
  const snapshot = new PackageSnapshot([['guide.md', 'Original']])
  const encoded = encodePackageSnapshot(snapshot, 4096)
  const changed = Buffer.from(
    Buffer.from(encoded).toString().replace('T3JpZ2luYWw=', 'UmVwbGFjZWQ='),
  )
  assert.throws(
    () => decodePackageSnapshot(changed, snapshot.digest, 4096),
    /file manifest/,
  )
})

test('encoding and decoding enforce the host byte limit', () => {
  const snapshot = new PackageSnapshot([['guide.md', 'Original']])
  const bytes = encodePackageSnapshot(snapshot, 4096)
  assert.equal(
    encodePackageSnapshot(snapshot, bytes.byteLength).byteLength,
    bytes.byteLength,
  )
  assert.throws(
    () => encodePackageSnapshot(snapshot, bytes.byteLength - 1),
    /byte limit/,
  )
  assert.throws(
    () => decodePackageSnapshot(bytes, snapshot.digest, bytes.byteLength - 1),
    /byte limit/,
  )
  assert.throws(() => encodePackageSnapshot(snapshot, 0), /positive byte limit/)
})

test('decoding rejects duplicate paths, invalid base64 and unknown formats', () => {
  const snapshot = new PackageSnapshot([['guide.md', 'Original']])
  const payload = {
    format: 'agent-plugin-bytes/1',
    packageDigest: snapshot.digest,
    files: [
      { path: 'guide.md', base64: Buffer.from('Original').toString('base64') },
    ],
  }
  const decode = (value: unknown) =>
    decodePackageSnapshot(
      Buffer.from(JSON.stringify(value)),
      snapshot.digest,
      4096,
    )
  assert.throws(
    () => decode({ ...payload, files: [...payload.files, ...payload.files] }),
    /duplicate/,
  )
  assert.throws(
    () => decode({ ...payload, files: [{ path: '../guide.md', base64: '' }] }),
    /package-relative/,
  )
  assert.throws(
    () => decode({ ...payload, files: [{ path: 'guide.md', base64: '!!!' }] }),
    /canonical base64/,
  )
  assert.throws(() => decode({ ...payload, format: 'future' }), /encoding/)
})
