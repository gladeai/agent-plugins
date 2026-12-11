import { parseFrontmatter } from './frontmatter.ts'
import type { LoadedPlugin } from './plugin.ts'
import { contentDigest } from './snapshot.ts'
import { exactKeys, freeze, mapping, PackageError, text } from './validation.ts'

export interface CopilotRule {
  readonly path: string
  readonly content: string
  readonly sha256: string
}

/**
 * Reads the supported Copilot subset: unconditional rules at
 * `com.github.copilot/rules/*.instructions.md` with `applyTo: "**"`, in
 * package-path order. Any other file under `com.github.copilot/`, a conditional
 * rule or a `com.github.copilot` manifest registration throws
 * {@link PackageError}, so a host never treats unsupported behavior as
 * unconditional. Requires no other extension.
 */
export function loadCopilotRules(plugin: LoadedPlugin): readonly CopilotRule[] {
  const extension = plugin.manifest.extensions['com.github.copilot']
  if (extension !== undefined)
    exactKeys(
      mapping(extension, 'extensions.com.github.copilot'),
      [],
      [],
      'extensions.com.github.copilot',
    )

  const rules: CopilotRule[] = []
  for (const { path } of plugin.snapshot.files) {
    if (
      path !== 'com.github.copilot' &&
      !path.startsWith('com.github.copilot/')
    )
      continue
    if (!/^com\.github\.copilot\/rules\/[^/]+\.instructions\.md$/.test(path))
      throw new PackageError(
        path,
        'unsupported Copilot component in the unconditional-rule subset',
      )

    const { data, body } = parseFrontmatter(
      plugin.snapshot.readText(path),
      path,
    )
    exactKeys(data, ['applyTo'], ['name', 'description'], path)
    if (data.applyTo !== '**')
      throw new PackageError(path, 'only unconditional rules are supported')
    for (const key of ['name', 'description'])
      if (key in data) text(data[key], `${path}.${key}`)
    rules.push(freeze({ path, content: body, sha256: contentDigest(body) }))
  }
  return freeze(rules)
}

/** How the shared reader treated one file under `com.github.copilot/`. */
export type CopilotComponentStatus =
  /** Returned in {@link CopilotComponents.rules}. */
  | 'unconditional-rule'
  /** A rule whose `applyTo` is not `"**"`; never applied as unconditional. */
  | 'conditional-rule'
  /** Present in the package but not interpreted here. */
  | 'not-interpreted'

export interface CopilotComponent {
  readonly path: string
  readonly kind: 'rule' | 'command' | 'agent' | 'hook' | 'other'
  readonly status: CopilotComponentStatus
}

export interface CopilotComponents {
  /** Unconditional rules, in package-path order, as {@link loadCopilotRules}. */
  readonly rules: readonly CopilotRule[]
  /** Every file under `com.github.copilot/`, in package-path order. */
  readonly components: readonly CopilotComponent[]
  /** A nonempty `com.github.copilot` manifest registration, which is not interpreted. */
  readonly registration: Readonly<Record<string, unknown>> | null
}

const componentKinds: readonly [RegExp, CopilotComponent['kind']][] = [
  [/^com\.github\.copilot\/rules\/[^/]+\.instructions\.md$/, 'rule'],
  [/^com\.github\.copilot\/commands\//, 'command'],
  [/^com\.github\.copilot\/agents\//, 'agent'],
  [/^com\.github\.copilot\/hooks\//, 'hook'],
]

/**
 * Reads unconditional rules and reports every other Copilot component without
 * interpreting it. Commands, agents and hooks are listed as `not-interpreted`:
 * nothing is executed, invoked or converted, so a host can expose the rules and
 * say plainly what it does not support. A malformed rule still throws
 * {@link PackageError}. Use {@link loadCopilotRules} where any other component
 * must reject the package.
 */
export function readCopilotComponents(plugin: LoadedPlugin): CopilotComponents {
  const extension = plugin.manifest.extensions['com.github.copilot']
  let registration: Readonly<Record<string, unknown>> | null = null
  if (extension !== undefined) {
    const value = mapping(extension, 'extensions.com.github.copilot')
    if (Object.keys(value).length) registration = freeze({ ...value })
  }

  const rules: CopilotRule[] = []
  const components: CopilotComponent[] = []
  for (const { path } of plugin.snapshot.files) {
    if (!path.startsWith('com.github.copilot/')) continue
    const kind =
      componentKinds.find(([pattern]) => pattern.test(path))?.[1] ?? 'other'
    if (kind !== 'rule') {
      components.push({ path, kind, status: 'not-interpreted' })
      continue
    }

    const { data, body } = parseFrontmatter(
      plugin.snapshot.readText(path),
      path,
    )
    exactKeys(data, ['applyTo'], ['name', 'description'], path)
    for (const key of ['name', 'description'])
      if (key in data) text(data[key], `${path}.${key}`)
    if (data.applyTo !== '**') {
      text(data.applyTo, `${path}.applyTo`)
      components.push({ path, kind, status: 'conditional-rule' })
      continue
    }
    rules.push(freeze({ path, content: body, sha256: contentDigest(body) }))
    components.push({ path, kind, status: 'unconditional-rule' })
  }
  return freeze({ rules, components, registration })
}
