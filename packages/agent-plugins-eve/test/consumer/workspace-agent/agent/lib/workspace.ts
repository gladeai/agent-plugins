/** The part of an eve sandbox this reads. */
export interface ManifestReader {
  readFile(options: {
    path: string
  }): PromiseLike<ReadableStream<Uint8Array> | null>
}

const MANIFEST_LIMIT_BYTES = 1024 * 1024

/**
 * The dependency names a workspace package declares, or `undefined` when the
 * workspace does not say.
 *
 * A missing, oversized or malformed manifest is a state of the workspace, not
 * a failure of the host: the agent may be there to repair it. Those cases
 * return `undefined` and log why. A sandbox that cannot be read at all is a
 * host failure, and that error is left to propagate.
 */
export async function declaredDependencies(
  workspace: ManifestReader,
  manifestPath = 'package.json',
): Promise<readonly string[] | undefined> {
  const unknown = (reason: string): undefined => {
    console.warn(
      `[workspace] ${JSON.stringify({ dependencies: 'unknown', manifest: manifestPath, reason })}`,
    )
    return undefined
  }

  const source = await readBounded(workspace, manifestPath)
  if (source === null) return unknown('there is no manifest')
  if (source === 'too-large') {
    return unknown(`the manifest is larger than ${MANIFEST_LIMIT_BYTES} bytes`)
  }

  let manifest: unknown
  try {
    manifest = JSON.parse(source.text)
  } catch {
    return unknown('the manifest is not valid JSON')
  }
  if (!isRecord(manifest)) return unknown('the manifest is not a JSON object')

  const names: string[] = []
  for (const group of ['dependencies', 'devDependencies']) {
    const declared = manifest[group]
    if (declared === undefined) continue
    if (!isRecord(declared)) return unknown(`${group} is not a JSON object`)
    names.push(...Object.keys(declared))
  }
  return names
}

/** Reads at most the limit, so an unexpectedly large file is never held in memory whole. */
async function readBounded(
  workspace: ManifestReader,
  path: string,
): Promise<{ readonly text: string } | 'too-large' | null> {
  const stream = await workspace.readFile({ path })
  if (stream === null) return null
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MANIFEST_LIMIT_BYTES) {
      await reader.cancel()
      return 'too-large'
    }
    chunks.push(value)
  }
  return { text: Buffer.concat(chunks).toString('utf8') }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
