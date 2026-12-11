/** The part of an eve sandbox this reads. */
interface FileReader {
  readFile(options: {
    path: string
  }): PromiseLike<ReadableStream<Uint8Array> | null>
}

/**
 * A JSON file this host keeps in the workspace, as whatever it holds. The
 * result is untyped: what reads it decides whether it is acceptable.
 */
export async function readJson(
  workspace: FileReader,
  path: string,
): Promise<any> {
  const file = await workspace.readFile({ path })
  if (file === null) throw new Error(`${path} is missing.`)
  return JSON.parse(await new Response(file).text())
}
