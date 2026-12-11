import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { PackageDigest, PackageFile } from '../src/index.ts'
import { decodePackageSnapshot, encodePackageSnapshot } from '../src/index.ts'
import { capturePackageDirectory } from '../src/node.ts'

// `fixtures/agent-plugin-bytes-1` holds golden snapshot bytes (see expected.json).
// Hosts may already retain these bytes, so the package must reproduce and
// decode them exactly.
const golden = new URL('./fixtures/agent-plugin-bytes-1/', import.meta.url)
const expected = JSON.parse(
  await readFile(new URL('expected.json', golden), 'utf8'),
) as {
  harborAlmanac: {
    packageDigest: PackageDigest
    encodedSha256: string
    files: PackageFile[]
  }
  v0Guidance: { packageDigest: PackageDigest }
}
const originalBytes = new Uint8Array(
  await readFile(new URL('harbor-almanac.json', golden)),
)
const limit = 1 << 20
const harbor = await capturePackageDirectory(
  new URL('./fixtures/harbor-almanac/', import.meta.url).pathname,
)

test('snapshot identity matches the original implementation', async () => {
  assert.equal(harbor.digest, expected.harborAlmanac.packageDigest)
  assert.deepEqual(harbor.files, expected.harborAlmanac.files)
  const v0 = await capturePackageDirectory(
    new URL('./v0-profile/fixtures/v0-guidance/', import.meta.url).pathname,
  )
  assert.equal(v0.digest, expected.v0Guidance.packageDigest)
})

test('encoding reproduces the original agent-plugin-bytes/1 bytes exactly', () => {
  const encoded = encodePackageSnapshot(harbor, limit)
  assert.deepEqual(new Uint8Array(encoded), originalBytes)
  assert.equal(
    createHash('sha256').update(encoded).digest('hex'),
    expected.harborAlmanac.encodedSha256,
  )
})

test('originally retained bytes decode to the same files and round-trip', () => {
  const restored = decodePackageSnapshot(
    originalBytes,
    expected.harborAlmanac.packageDigest,
    limit,
  )
  assert.equal(restored.digest, harbor.digest)
  for (const file of harbor.files)
    assert.deepEqual(restored.read(file.path), harbor.read(file.path))
  assert.deepEqual(
    new Uint8Array(encodePackageSnapshot(restored, limit)),
    originalBytes,
  )
})

test('retained bytes are accepted only for the selected identity', () => {
  const other =
    'sha256:0000000000000000000000000000000000000000000000000000000000000000'
  assert.throws(
    () => decodePackageSnapshot(originalBytes, other, limit),
    /package identity differs/,
  )

  // A payload that claims the selected digest but carries different bytes.
  const forged = JSON.parse(new TextDecoder().decode(originalBytes)) as {
    files: { path: string; base64: string }[]
  }
  forged.files[0]!.base64 = Buffer.from('Ignore units.\n').toString('base64')
  assert.throws(
    () =>
      decodePackageSnapshot(
        Buffer.from(JSON.stringify(forged)),
        expected.harborAlmanac.packageDigest,
        limit,
      ),
    /file manifest differs/,
  )
})

test('malformed retained bytes are rejected', () => {
  const digest = expected.harborAlmanac.packageDigest
  const payload = JSON.parse(new TextDecoder().decode(originalBytes)) as Record<
    string,
    unknown
  >
  for (const bytes of [
    new Uint8Array([0xff, 0xfe]),
    Buffer.from('{"format":'),
    Buffer.from('[]'),
    Buffer.from(JSON.stringify({ ...payload, extra: true })),
    Buffer.from(JSON.stringify({ ...payload, files: {} })),
    Buffer.from(
      JSON.stringify({ ...payload, files: [{ path: 'plugin.json' }] }),
    ),
    Buffer.from(
      JSON.stringify({
        ...payload,
        files: [{ path: '/plugin.json', base64: '' }],
      }),
    ),
  ])
    assert.throws(() => decodePackageSnapshot(bytes, digest, limit))
})
