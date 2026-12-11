// Minimal POSIX path helpers for browser-safe package path normalization and
// skill discovery, matching node:path's posix semantics without importing Node.

export function isAbsolute(path: string): boolean {
  return path.startsWith('/')
}

export function normalize(path: string): string {
  if (path.length === 0) return '.'
  const absolute = path.startsWith('/')
  const trailingSlash = path.endsWith('/')
  const parts = path.split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop()
      } else if (!absolute) {
        resolved.push('..')
      }
    } else {
      resolved.push(part)
    }
  }
  let result = resolved.join('/')
  if (!result && !absolute) result = '.'
  if (result && trailingSlash) result += '/'
  return absolute ? `/${result}` : result
}

export function join(...paths: readonly string[]): string {
  const joined = paths.filter((p) => p.length > 0).join('/')
  if (joined.length === 0) return '.'
  return normalize(joined)
}

export function dirname(path: string): string {
  if (path.length === 0) return '.'
  let end = path.length - 1
  while (end > 0 && path.charCodeAt(end) === 47) end--
  const slash = path.lastIndexOf('/', end)
  if (slash === -1) return '.'
  if (slash === 0) return '/'
  let trimmed = slash
  while (trimmed > 1 && path.charCodeAt(trimmed - 1) === 47) trimmed--
  return path.slice(0, trimmed)
}

export function basename(path: string): string {
  if (path.length === 0) return ''
  let end = path.length
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--
  if (end === 0) return ''
  const slash = path.lastIndexOf('/', end - 1)
  return path.slice(slash + 1, end)
}
