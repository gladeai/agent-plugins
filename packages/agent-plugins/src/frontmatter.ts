// YAML frontmatter envelope parser with file-specific diagnostics.
import { parse } from 'yaml'
import { mapping, PackageError } from './validation.ts'

export function parseFrontmatter(
  source: string,
  path: string,
): { data: Record<string, unknown>; body: string } {
  const envelope = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!envelope)
    throw new PackageError(path, 'expected YAML frontmatter between --- lines')
  try {
    const value: unknown = parse(envelope[1]!, {
      uniqueKeys: true,
      stringKeys: true,
    })
    return {
      data: mapping(value, path),
      body: source.slice(envelope[0].length),
    }
  } catch (error) {
    if (error instanceof PackageError) throw error
    throw new PackageError(path, String(error))
  }
}
