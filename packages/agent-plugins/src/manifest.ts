import { PackageSnapshot } from './snapshot.ts'
import { exactKeys, freeze, mapping, PackageError, text } from './validation.ts'

export const AGENT_PLUGINS_SCHEMA =
  'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
export interface Diagnostic {
  readonly path: string
  readonly message: string
}
export interface PluginManifest {
  readonly $schema: typeof AGENT_PLUGINS_SCHEMA
  readonly name: string
  readonly version?: string
  readonly description?: string
  readonly author?: Readonly<{ name?: string; email?: string; url?: string }>
  readonly homepage?: string
  readonly repository?: string
  readonly license?: string
  readonly keywords?: readonly string[]
  readonly extensions: Readonly<Record<string, unknown>>
}
const fields = new Set([
  '$schema',
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'extensions',
])

export function readManifest(
  snapshot: PackageSnapshot,
  diagnostics: Diagnostic[],
): PluginManifest {
  let raw: Record<string, unknown>
  try {
    raw = mapping(JSON.parse(snapshot.readText('plugin.json')), 'plugin.json')
  } catch (error) {
    if (error instanceof PackageError) throw error
    throw new PackageError('plugin.json', 'invalid JSON')
  }
  const clean: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!fields.has(key))
      diagnostics.push({
        path: `plugin.json.${key}`,
        message: 'unknown field ignored',
      })
    else clean[key] = value
  }
  if (clean.$schema !== AGENT_PLUGINS_SCHEMA)
    throw new PackageError(
      'plugin.json.$schema',
      'unsupported or missing Agent Plugins version',
    )
  const name = text(clean.name, 'plugin.json.name')
  if (
    name.length > 64 ||
    !/^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(name)
  ) {
    throw new PackageError('plugin.json.name', 'invalid plugin name')
  }
  for (const key of [
    'version',
    'description',
    'homepage',
    'repository',
    'license',
  ]) {
    if (key in clean) text(clean[key], `plugin.json.${key}`)
  }
  if ('author' in clean) {
    const author = mapping(clean.author, 'plugin.json.author')
    exactKeys(author, [], ['name', 'email', 'url'], 'plugin.json.author')
    for (const [key, value] of Object.entries(author))
      text(value, `plugin.json.author.${key}`)
  }
  if ('keywords' in clean) {
    if (
      !Array.isArray(clean.keywords) ||
      clean.keywords.some((value) => typeof value !== 'string')
    ) {
      throw new PackageError(
        'plugin.json.keywords',
        'expected an array of strings',
      )
    }
  }
  let extensions: Record<string, unknown> = {}
  if ('extensions' in clean) {
    try {
      // Namespace interpreters validate their own values. Core loading must
      // leave unknown namespaces alone, including malformed values.
      extensions = mapping(clean.extensions, 'plugin.json.extensions')
    } catch (error) {
      if (!(error instanceof PackageError)) throw error
      diagnostics.push({
        path: 'plugin.json.extensions',
        message: error.message,
      })
    }
  }
  clean.extensions = extensions
  // Every admitted field has been checked above. Unknown top-level fields are
  // diagnosed and ignored as required by the normative manifest loading rules.
  return freeze(clean) as unknown as PluginManifest
}
