import { readCopilotComponents, type CopilotComponent } from './copilot.ts'
import type { Diagnostic } from './manifest.ts'
import { loadPlugin, type LoadedPlugin, type PluginSkill } from './plugin.ts'
import {
  contentDigest,
  type PackageDigest,
  type PackageFileReference,
  type PackageSnapshot,
} from './snapshot.ts'
import { freeze, mapping, PackageError } from './validation.ts'

/**
 * One package the host selected, in the host's recorded order. `origin` is the
 * host's stable name for where the package came from (for example
 * `bundled:v0-agent-plugin`); it is part of every contribution identity.
 */
export interface SelectedPlugin {
  readonly origin: string
  readonly snapshot: PackageSnapshot
  /** When set, the snapshot must have exactly this digest. */
  readonly expectedDigest?: PackageDigest
  /** Preparation this selection requires, rather than ordinary content loading. */
  readonly requiredInterpretation?: {
    readonly namespace: string
    readonly profile: string
  }
}

/**
 * Text a plugin contributes at a host position. `placement` is a key agreed
 * between the plugin's author code and the host adapter; the shared package
 * does not interpret it.
 */
export interface Contribution {
  /** `${origin}/${localId}`; stable while the author keeps `localId`. */
  readonly id: string
  readonly origin: string
  readonly placement: string
  readonly label: string
  readonly content: string
  readonly sha256: string
  /** Package files the content was prepared from, in authored order. */
  readonly sources: readonly PackageFileReference[]
  /** A host slot this contribution supersedes, when its author declares one. */
  readonly replaces?: string
  /** Author-supplied structure a host may need to reproduce its own records. */
  readonly detail?: unknown
}

/** What author code returns for one contribution; the operation adds identity. */
export interface AuthoredContribution {
  readonly localId: string
  readonly placement: string
  readonly label: string
  readonly content: string
  readonly sources: readonly PackageFileReference[]
  readonly replaces?: string
  readonly detail?: unknown
}

/**
 * How author code presents one of its plugin's skills to this host. Skills
 * without a decision retain their authored content and hidden/model visibility.
 */
export interface SkillDecision {
  readonly name: string
  /** `explicit` skills may be invoked by name but are not listed for the model. */
  readonly visibility: 'model' | 'explicit' | 'omitted'
  /** Replacement `SKILL.md` text; the original bytes stay in the snapshot. */
  readonly content?: string
  /** Why the content or visibility differs from the package default. */
  readonly reason?: string
}

export interface Interpretation {
  readonly contributions: readonly AuthoredContribution[]
  readonly skills?: readonly SkillDecision[]
  /** Components the interpreter deliberately did not apply, with reasons. */
  readonly omissions?: readonly Diagnostic[]
}

/**
 * Author code for one manifest extension namespace. The host registers the
 * interpreters it has installed and supplies each one's input explicitly.
 */
export interface PluginInterpreter<Input = unknown> {
  readonly namespace: string
  /** `extensions[namespace].profile` values this code understands. */
  readonly profiles: readonly string[]
  /** Identity of the installed author code, recorded with every preparation. */
  readonly code: { readonly name: string; readonly version: string }
  interpret(plugin: LoadedPlugin, profile: string, input: Input): Interpretation
}

export interface PreparationRequest {
  readonly plugins: readonly SelectedPlugin[]
  readonly interpreters?: readonly PluginInterpreter<never>[]
  /** Inputs keyed by interpreter namespace. */
  readonly inputs?: Readonly<Record<string, unknown>>
  /**
   * How an unqualified skill name resolves. `unique` aliases only names
   * exactly one selected plugin offers; `first-selected` lets the earliest
   * selected plugin keep a duplicated name. Qualified names always resolve.
   */
  readonly bareSkillNames?: 'unique' | 'first-selected'
}

export interface PreparedSkill {
  /** `${plugin name}:${skill name}`. */
  readonly qualifiedName: string
  readonly name: string
  readonly origin: string
  readonly skill: PluginSkill
  /** The `SKILL.md` text to deliver: the original, or the author's replacement. */
  readonly content: string
  readonly sha256: string
  readonly visibility: 'model' | 'explicit'
  readonly reason?: string
}

export interface PreparedPlugin {
  readonly origin: string
  readonly name: string
  readonly version: string | null
  readonly packageDigest: PackageDigest
  readonly interpreter: {
    readonly namespace: string
    readonly profile: string
    readonly code: { readonly name: string; readonly version: string }
  } | null
  /** Copilot files and how this preparation treated them. */
  readonly copilot: readonly CopilotComponent[]
  readonly diagnostics: readonly Diagnostic[]
}

export interface PreparedSelection {
  readonly plugins: readonly PreparedPlugin[]
  /** Plugin selection order, then each plugin's authored order. */
  readonly contributions: readonly Contribution[]
  readonly skills: readonly PreparedSkill[]
  /** Unqualified names that resolve, with the qualified skill each names. */
  readonly aliases: Readonly<Record<string, string>>
  /** Unqualified names more than one plugin offers and no alias resolves. */
  readonly ambiguous: Readonly<Record<string, readonly string[]>>
}

/** Default instructions placement for plugins without an interpreter. */
export const INSTRUCTIONS_PLACEMENT = 'instructions'

/**
 * Prepares an ordered selection of plugins for one host execution. Each
 * plugin keeps its own snapshot and identity. A plugin whose manifest declares
 * a registered interpreter's namespace is interpreted by that code with the
 * host's input for the namespace; any other plugin contributes its
 * unconditional Copilot rules at {@link INSTRUCTIONS_PLACEMENT} and its skills,
 * and its commands, agents and hooks are reported as not interpreted.
 *
 * Throws {@link PackageError} before anything is returned when a digest
 * differs, origins or plugin names repeat, a declared profile is unsupported,
 * a required input is missing, or author code rejects its input. Calls only
 * the explicitly registered author interpreters; package hooks and scripts
 * are not executed. Performs no fetching or filesystem writes.
 */
export function prepareAgentPlugins(
  request: PreparationRequest,
): PreparedSelection {
  const interpreters = new Map<string, PluginInterpreter<unknown>>()
  for (const interpreter of request.interpreters ?? []) {
    if (interpreters.has(interpreter.namespace))
      throw new PackageError(
        interpreter.namespace,
        'more than one interpreter registered for this namespace',
      )
    interpreters.set(
      interpreter.namespace,
      interpreter as PluginInterpreter<unknown>,
    )
  }
  for (const namespace of Object.keys(request.inputs ?? {}))
    if (!interpreters.has(namespace))
      throw new PackageError(namespace, 'input for an unregistered interpreter')

  const origins = new Set<string>()
  const names = new Set<string>()
  const plugins: PreparedPlugin[] = []
  const contributions: Contribution[] = []
  const contributionIds = new Set<string>()
  const skills: PreparedSkill[] = []

  for (const selected of request.plugins) {
    if (!selected.origin.trim() || origins.has(selected.origin))
      throw new PackageError(
        selected.origin,
        'selected plugin origins must be nonempty and unique',
      )
    origins.add(selected.origin)
    if (
      selected.expectedDigest !== undefined &&
      selected.expectedDigest !== selected.snapshot.digest
    )
      throw new PackageError(
        selected.origin,
        `selected bytes have digest ${selected.snapshot.digest}, expected ${selected.expectedDigest}`,
      )

    const plugin = loadPlugin(selected.snapshot)
    if (selected.requiredInterpretation) {
      const { namespace, profile } = selected.requiredInterpretation
      const extension = plugin.manifest.extensions[namespace]
      if (!namespace.trim() || !profile.trim())
        throw new PackageError(
          selected.origin,
          'required interpretation must name a namespace and profile',
        )
      if (!interpreters.has(namespace))
        throw new PackageError(
          selected.origin,
          `required interpreter ${namespace} is not registered`,
        )
      if (
        extension === undefined ||
        mapping(extension, `extensions.${namespace}`).profile !== profile
      )
        throw new PackageError(
          selected.origin,
          `selected package does not declare required profile ${namespace}/${profile}`,
        )
    }
    const name = plugin.manifest.name
    if (names.has(name))
      throw new PackageError(
        selected.origin,
        `plugin name ${name} is already selected`,
      )
    names.add(name)

    const declared = Object.keys(plugin.manifest.extensions).filter((key) =>
      interpreters.has(key),
    )
    if (declared.length > 1)
      throw new PackageError(
        selected.origin,
        `plugin declares more than one interpreted namespace: ${declared.join(', ')}`,
      )

    const copilot = readCopilotComponents(plugin)
    const diagnostics: Diagnostic[] = [...plugin.diagnostics]
    if (copilot.registration)
      diagnostics.push({
        path: 'extensions.com.github.copilot',
        message: 'manifest registration is not interpreted',
      })
    for (const key of Object.keys(plugin.manifest.extensions))
      if (key !== 'com.github.copilot' && !interpreters.has(key))
        diagnostics.push({
          path: `extensions.${key}`,
          message:
            'no interpreter for this namespace is registered by the host',
        })
    let interpretation: Interpretation
    let interpreter: PreparedPlugin['interpreter'] = null

    if (declared.length === 1) {
      const namespace = declared[0]!
      const author = interpreters.get(namespace)!
      const profile = mapping(
        plugin.manifest.extensions[namespace],
        `extensions.${namespace}`,
      ).profile
      if (typeof profile !== 'string' || !author.profiles.includes(profile))
        throw new PackageError(
          `extensions.${namespace}.profile`,
          `unsupported profile ${String(profile)} for ${author.code.name}@${author.code.version}`,
        )
      if (!Object.hasOwn(request.inputs ?? {}, namespace))
        throw new PackageError(namespace, 'required interpreter input missing')
      interpretation = author.interpret(
        plugin,
        profile,
        request.inputs![namespace],
      )
      interpreter = { namespace, profile, code: { ...author.code } }
    } else {
      interpretation = {
        contributions: copilot.rules.map((rule) => ({
          localId: rule.path,
          placement: INSTRUCTIONS_PLACEMENT,
          label: rule.path,
          content: rule.content,
          sources: [selected.snapshot.reference(rule.path)],
        })),
      }
    }

    const localIds = new Set<string>()
    for (const authored of interpretation.contributions) {
      const id = `${selected.origin}/${authored.localId}`
      if (!authored.localId.trim() || localIds.has(authored.localId))
        throw new PackageError(
          authored.localId,
          'contribution identities must be nonempty and unique within a plugin',
        )
      localIds.add(authored.localId)
      if (contributionIds.has(id))
        throw new PackageError(
          id,
          'contribution identities collide across selected plugins',
        )
      contributionIds.add(id)
      for (const source of authored.sources)
        selected.snapshot.dereference(source)
      contributions.push({
        id,
        origin: selected.origin,
        placement: authored.placement,
        label: authored.label,
        content: authored.content,
        sha256: contentDigest(authored.content),
        sources: authored.sources,
        ...(authored.replaces === undefined
          ? {}
          : { replaces: authored.replaces }),
        ...(authored.detail === undefined ? {} : { detail: authored.detail }),
      })
    }

    const decisions = new Map(
      (interpretation.skills ?? []).map((decision) => [
        decision.name,
        decision,
      ]),
    )
    for (const decision of decisions.values())
      if (!plugin.skills.some((skill) => skill.name === decision.name))
        throw new PackageError(
          decision.name,
          'skill decision for an absent skill',
        )
    for (const skill of plugin.skills) {
      const decision = decisions.get(skill.name)
      if (decision?.visibility === 'omitted') {
        diagnostics.push({
          path: skill.file.path,
          message: `omitted by ${interpreter?.code.name ?? 'host'}: ${decision.reason ?? 'no reason given'}`,
        })
        continue
      }
      const content = decision?.content ?? skill.content
      skills.push({
        qualifiedName: `${name}:${skill.name}`,
        name: skill.name,
        origin: selected.origin,
        skill,
        content,
        sha256: contentDigest(content),
        visibility:
          decision?.visibility ??
          (skill.disableModelInvocation ? 'explicit' : 'model'),
        ...(decision?.reason === undefined ? {} : { reason: decision.reason }),
      })
    }
    diagnostics.push(...(interpretation.omissions ?? []))

    plugins.push({
      origin: selected.origin,
      name,
      version: plugin.manifest.version ?? null,
      packageDigest: selected.snapshot.digest,
      interpreter,
      copilot: copilot.components,
      diagnostics,
    })
  }

  const byName = new Map<string, string[]>()
  for (const skill of skills)
    byName.set(skill.name, [
      ...(byName.get(skill.name) ?? []),
      skill.qualifiedName,
    ])
  const aliases: Record<string, string> = {}
  const ambiguous: Record<string, readonly string[]> = {}
  for (const [bare, qualified] of byName) {
    if (qualified.length === 1 || request.bareSkillNames === 'first-selected')
      aliases[bare] = qualified[0]!
    else ambiguous[bare] = qualified
  }

  return freeze({ plugins, contributions, skills, aliases, ambiguous })
}
