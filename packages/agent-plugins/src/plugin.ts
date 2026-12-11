import * as posix from './posix-path.ts'
import { parseFrontmatter } from './frontmatter.ts'
import {
  readManifest,
  type Diagnostic,
  type PluginManifest,
} from './manifest.ts'
import {
  contentDigest,
  PackageSnapshot,
  type PackageFileReference,
} from './snapshot.ts'
import { freeze, mapping, PackageError, text } from './validation.ts'

export interface PluginSkill {
  readonly name: string
  readonly description: string
  /** The complete `SKILL.md` text, including frontmatter. */
  readonly content: string
  /** Hex SHA-256 of `content`; unchanged when only supporting files change. */
  readonly sha256: string
  /** The skill's package directory, against which its references resolve. */
  readonly directory: string
  readonly file: PackageFileReference
  readonly license?: string
  readonly compatibility?: string
  readonly metadata?: Readonly<Record<string, string>>
  /**
   * `allowed-tools` exactly as authored: the Agent Skills space-delimited
   * string, or the YAML list form some hosts use. Absent when not declared.
   * The package does not grant or check tools; hosts decide what it means.
   */
  readonly allowedTools?: string | readonly string[]
  /** Hidden from the model catalog unless the host explicitly enables it. */
  readonly disableModelInvocation?: boolean
}
export interface LoadedPlugin {
  readonly snapshot: PackageSnapshot
  readonly manifest: PluginManifest
  readonly skills: readonly PluginSkill[]
  readonly diagnostics: readonly Diagnostic[]
}

function readSkill(snapshot: PackageSnapshot, path: string): PluginSkill {
  const content = snapshot.readText(path)
  const { data } = parseFrontmatter(content, path)
  const name = text(data.name, `${path}.name`)
  const directory = posix.dirname(path)
  if (
    name.length > 64 ||
    !/^(?!.*--)[\p{Ll}\p{Nd}]+(?:-[\p{Ll}\p{Nd}]+)*$/u.test(name) ||
    name !== posix.basename(directory)
  ) {
    throw new PackageError(
      path,
      'skill name must be lowercase, valid and match its directory',
    )
  }
  const description = text(data.description, `${path}.description`)
  if (!description.trim() || description.length > 1024)
    throw new PackageError(path, 'description must contain 1–1024 characters')
  const license =
    'license' in data ? text(data.license, `${path}.license`) : undefined
  const allowedTools = readAllowedTools(data, path)
  const disableModelInvocation = readInvocationPolicy(data, path)
  const compatibility =
    'compatibility' in data
      ? text(data.compatibility, `${path}.compatibility`)
      : undefined
  if (compatibility !== undefined) {
    if (!compatibility.trim() || compatibility.length > 500)
      throw new PackageError(
        path,
        'compatibility must contain 1–500 characters',
      )
  }
  const metadata =
    'metadata' in data
      ? Object.fromEntries(
          Object.entries(mapping(data.metadata, `${path}.metadata`)).map(
            ([key, value]) =>
              [key, text(value, `${path}.metadata.${key}`)] as const,
          ),
        )
      : undefined
  return freeze({
    name,
    description,
    content,
    sha256: contentDigest(content),
    directory,
    file: snapshot.reference(path),
    ...(license === undefined ? {} : { license }),
    ...(compatibility === undefined ? {} : { compatibility }),
    ...(metadata === undefined ? {} : { metadata }),
    ...(allowedTools === undefined ? {} : { allowedTools }),
    ...(disableModelInvocation === undefined ? {} : { disableModelInvocation }),
  })
}

/**
 * `disable-model-invocation` as the frontmatter states it: `undefined` when
 * the field is left out. Anything but a YAML boolean throws, so a restriction
 * written in a form this package cannot read is never taken as absent.
 */
function readInvocationPolicy(
  data: Record<string, unknown>,
  path: string,
): boolean | undefined {
  if (!('disable-model-invocation' in data)) return undefined
  const value = data['disable-model-invocation']
  if (typeof value !== 'boolean')
    throw new PackageError(path, 'disable-model-invocation must be a boolean')
  return value
}

/** What a skill's `SKILL.md` states about the skill. */
export interface SkillEntrypoint {
  readonly name: string
  readonly description: string
  /** `true` only when the frontmatter states `disable-model-invocation: true`. */
  readonly disableModelInvocation: boolean
}

/**
 * Reads what the text of a `SKILL.md` states, for a host or a preparation that
 * holds the delivered text and not a package snapshot. `path` names the file
 * in errors.
 *
 * The frontmatter is read as YAML with unique string keys, the same way
 * {@link loadPlugin} reads an authored skill. Throws {@link PackageError} when
 * there is no frontmatter, a key is repeated, `name` or `description` is not a
 * non-empty string, or `disable-model-invocation` is present and not a YAML
 * boolean.
 */
export function readSkillEntrypoint(
  content: string,
  path: string,
): SkillEntrypoint {
  const { data } = parseFrontmatter(content, path)
  if (typeof data.name !== 'string' || data.name === '')
    throw new PackageError(`${path}.name`, 'expected a skill name')
  if (typeof data.description !== 'string' || data.description === '')
    throw new PackageError(`${path}.description`, 'expected a description')
  return {
    name: data.name,
    description: data.description,
    disableModelInvocation: readInvocationPolicy(data, path) === true,
  }
}

function readAllowedTools(
  data: Record<string, unknown>,
  path: string,
): string | readonly string[] | undefined {
  if (!('allowed-tools' in data)) return undefined
  const value = data['allowed-tools']
  if (!Array.isArray(value)) return text(value, `${path}.allowed-tools`)
  return value.map((entry, index) =>
    text(entry, `${path}.allowed-tools.${index}`),
  )
}

/**
 * Reads the manifest and discovers `skills/<name>/SKILL.md` following Agent
 * Plugins 1.0. Unknown manifest fields and invalid skills become
 * `diagnostics`; extension values are left for their namespace owners. An
 * invalid core manifest throws {@link PackageError}. Reads only the snapshot
 * and never executes package content.
 */
export function loadPlugin(snapshot: PackageSnapshot): LoadedPlugin {
  const diagnostics: Diagnostic[] = []
  const manifest = readManifest(snapshot, diagnostics)
  const skills: PluginSkill[] = []
  if (snapshot.has('skills')) {
    diagnostics.push({
      path: 'skills',
      message: 'skill location is a file, expected a directory',
    })
  } else {
    for (const { path } of snapshot.files) {
      if (!/^skills\/[^/]+\/SKILL\.md$/.test(path)) continue
      try {
        skills.push(readSkill(snapshot, path))
      } catch (error) {
        if (!(error instanceof PackageError)) throw error
        diagnostics.push({ path, message: error.message })
      }
    }
  }
  return Object.freeze({
    snapshot,
    manifest,
    skills: freeze(skills),
    diagnostics: freeze(diagnostics),
  })
}
