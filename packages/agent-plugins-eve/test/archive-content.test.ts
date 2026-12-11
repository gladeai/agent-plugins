import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { assertSamePackageContents } from '../scripts/archive-content.ts'

const vendor = new URL('../../../vendor/agent-plugins/', import.meta.url)
const receipt = JSON.parse(
  await readFile(new URL('receipt.json', vendor), 'utf8'),
) as { archive: string }
const archive = await readFile(new URL(receipt.archive, vendor))

test('accepts the same package packed with macOS and Linux gzip headers', () => {
  const macOS = Buffer.from(archive)
  const linux = Buffer.from(archive)
  macOS[9] = 19
  linux[9] = 3
  assert.notDeepEqual(macOS, linux)
  assertSamePackageContents(macOS, linux)
})

test('rejects changed file bytes, paths and permissions in the tar stream', () => {
  const tar = gunzipSync(archive)
  // First member's name, mode field, and first file payload, respectively.
  for (const offset of [0, 100, 512]) {
    const changed = Buffer.from(tar)
    changed[offset] = changed[offset]! ^ 1
    assert.throws(
      () => assertSamePackageContents(archive, gzipSync(changed)),
      /vendored contract tar contents/,
    )
  }
})

test('rejects corrupt gzip data', () => {
  assert.throws(() =>
    assertSamePackageContents(archive, archive.subarray(0, 20)),
  )
})
