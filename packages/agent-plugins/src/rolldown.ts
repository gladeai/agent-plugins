// Build-time file binding for plugin authors. `import files from
// './skill?agent-files'` names a skill directory literally, and
// `import files from './core.instructions.md?agent-files'` one file; this Rolldown
// plugin (usable from tsdown's `plugins`) captures the directory with the same
// policy as `capturePackageDirectory` and embeds its exact bytes in the output,
// so installed consumers need no build step and no filesystem access.
import { lstat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { DEFAULT_CAPTURE_BYTES, readCaptureBytes } from './capture-bytes.ts'
import { capturePackageDirectory } from './node.ts'
import { PackageSnapshot } from './snapshot.ts'

const QUERY = '?agent-files'

/** The subset of Rolldown's plugin interface this plugin uses. */
export interface AgentFilesPlugin {
  readonly name: string
  resolveId(source: string, importer: string | undefined): string | null
  load(
    this: { addWatchFile(path: string): void },
    id: string,
  ): Promise<string | null>
}

export function agentPluginFiles(): AgentFilesPlugin {
  return {
    name: 'glade:agent-files',
    resolveId(source, importer) {
      if (!source.endsWith(QUERY)) return null
      const directory = source.slice(0, -QUERY.length)
      const base = importer ? dirname(importer) : process.cwd()
      return resolve(base, directory) + QUERY
    },
    async load(id) {
      if (!id.endsWith(QUERY)) return null
      const target = id.slice(0, -QUERY.length)
      // The literal input itself must not redirect to another location.
      // Parent directories and the source import remain trusted build inputs.
      const info = await lstat(target)
      if (info.isSymbolicLink())
        throw new Error(`agent-files input must not be a symlink: ${target}`)
      // One file becomes a one-entry list named by its basename.
      if (info.isFile()) {
        this.addWatchFile(target)
        return emitFiles(
          new PackageSnapshot([
            [
              basename(target),
              await readCaptureBytes(
                target,
                basename(target),
                DEFAULT_CAPTURE_BYTES,
                true,
              ),
            ],
          ]),
        )
      }
      const directory = target
      const snapshot = await capturePackageDirectory(directory)
      this.addWatchFile(directory)
      const directories = new Set<string>()
      for (const file of snapshot.files) {
        this.addWatchFile(join(directory, file.path))
        for (let d = dirname(file.path); d !== '.'; d = dirname(d))
          directories.add(d)
      }
      for (const d of directories) this.addWatchFile(join(directory, d))
      return emitFiles(snapshot)
    },
  }
}

function emitFiles(snapshot: PackageSnapshot): string {
  const entries = snapshot.files.map((file) => {
    const bytes = snapshot.read(file.path)
    const text = exactText(bytes)
    return text === undefined
      ? `{ path: ${JSON.stringify(file.path)}, content: bytes(${JSON.stringify(Buffer.from(bytes).toString('base64'))}) }`
      : `{ path: ${JSON.stringify(file.path)}, content: text(${JSON.stringify(text)}) }`
  })
  return [
    'const text = (s) => new TextEncoder().encode(s)',
    'const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))',
    `export default Object.freeze([\n  ${entries.join(',\n  ')},\n])`,
  ].join('\n')
}

/** The file as a string only when encoding that string gives back these bytes. */
function exactText(bytes: Uint8Array): string | undefined {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch {
    return undefined
  }
  return Buffer.from(text, 'utf8').equals(bytes) ? text : undefined
}
