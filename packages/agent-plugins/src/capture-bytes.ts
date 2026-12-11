import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { PackageError } from './validation.ts'

export const DEFAULT_CAPTURE_BYTES = 64 * 1024 * 1024

/** Read no more than the remaining allowance, even if the file grows. */
export async function readCaptureBytes(
  physical: string,
  packagePath: string,
  limit: number,
  noFollow = false,
): Promise<Buffer> {
  const file = await open(
    physical,
    constants.O_RDONLY | (noFollow ? constants.O_NOFOLLOW : 0),
  )
  try {
    const chunks: Buffer[] = []
    let size = 0
    for (;;) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, limit - size + 1))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null)
      if (!bytesRead) break
      size += bytesRead
      if (size > limit)
        throw new PackageError(packagePath, 'capture exceeds the byte limit')
      chunks.push(buffer.subarray(0, bytesRead))
    }
    return Buffer.concat(chunks, size)
  } finally {
    await file.close()
  }
}
