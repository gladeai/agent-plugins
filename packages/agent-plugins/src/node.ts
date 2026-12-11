import { readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { DEFAULT_CAPTURE_BYTES, readCaptureBytes } from './capture-bytes.ts'
import { PackageSnapshot } from './snapshot.ts'
import { PackageError } from './validation.ts'

export interface CaptureLimits {
  /** Maximum logical files and directories traversed, including aliases. */
  readonly maxEntries?: number
  /** Maximum total bytes across logical file paths, including aliases. */
  readonly maxBytes?: number
}

/** Import an entire stable directory into owned bytes. This acquisition policy
 * rejects any unreadable/escaping entry; loadPlugin applies component semantics
 * once a complete snapshot is available. It never executes package files.
 * Defaults limit capture to 10,000 logical entries and 64 MiB of file bytes;
 * hosts may set lower or higher positive safe-integer limits. */
export async function capturePackageDirectory(
  directory: string,
  limits: CaptureLimits = {},
): Promise<PackageSnapshot> {
  const maxEntries = limits.maxEntries ?? 10_000
  const maxBytes = limits.maxBytes ?? DEFAULT_CAPTURE_BYTES
  for (const [name, limit] of [
    ['maxEntries', maxEntries],
    ['maxBytes', maxBytes],
  ] as const)
    if (!Number.isSafeInteger(limit) || limit <= 0)
      throw new PackageError(name, 'expected a positive safe integer')
  const root = await realpath(directory)
  const entries: Array<readonly [string, Uint8Array]> = []
  let visited = 0
  let totalBytes = 0
  async function walk(
    logical: string,
    packagePath: string,
    ancestors: ReadonlySet<string>,
  ): Promise<void> {
    if (++visited > maxEntries)
      throw new PackageError(
        packagePath,
        'capture exceeds the logical entry limit',
      )
    const physical = await realpath(logical)
    const local = relative(root, physical)
    if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep))
      throw new PackageError(
        packagePath,
        'resolved path escapes the package root',
      )
    const info = await stat(physical)
    if (info.isDirectory()) {
      if (ancestors.has(physical))
        throw new PackageError(packagePath, 'directory symlink cycle')
      const next = new Set([...ancestors, physical])
      for (const name of await readdir(physical)) {
        let path = name
        if (packagePath) path = `${packagePath}/${name}`
        await walk(join(physical, name), path, next)
      }
    } else if (info.isFile()) {
      if (info.size > maxBytes - totalBytes)
        throw new PackageError(packagePath, 'capture exceeds the byte limit')
      const bytes = await readCaptureBytes(
        physical,
        packagePath,
        maxBytes - totalBytes,
      )
      totalBytes += bytes.byteLength
      entries.push([packagePath, bytes])
    } else
      throw new PackageError(
        packagePath,
        'expected a regular file or directory',
      )
  }
  await walk(root, '', new Set())
  return new PackageSnapshot(entries)
}
