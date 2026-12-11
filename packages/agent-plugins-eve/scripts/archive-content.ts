import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

/**
 * A fresh pack must contain the identical tar stream: paths, modes, metadata
 * and file bytes. Gzip records the packing OS in its header, so compressed
 * archive hashes differ between macOS and Linux even when that stream agrees.
 * The separately pinned archive hash still identifies the archive we install.
 */
export function assertSamePackageContents(
  expectedArchive: Uint8Array,
  rebuiltArchive: Uint8Array,
): void {
  const digest = (archive: Uint8Array) =>
    createHash('sha256').update(gunzipSync(archive)).digest('hex')
  assert.equal(
    digest(rebuiltArchive),
    digest(expectedArchive),
    'the vendored contract tar contents equal a fresh pack of packages/agent-plugins',
  )
}
