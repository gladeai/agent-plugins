// Collecting prepared plugins for one host call, letting the host's own
// policy choose what to advertise, and finalizing that choice.
//
// The host owns selection: which skills to advertise, in what order, and
// which others keep their files without being advertised. The library owns
// consistency: every selected skill is one it collected, every advertised
// entry is associated with the delivery path of that skill's own SKILL.md,
// and no two selected files claim the same final path. Whether a Read
// succeeds still depends on how the host materializes those files, its
// permissions and their lifetime.
import type {
  PreparedAgentPlugin,
  PreparedAgentSkill,
  PreparedInstruction,
  SelectedCatalogEntry,
} from './authoring.ts'
import type { PackageFileReference } from './snapshot.ts'
import { PackageError } from './validation.ts'

/** A prepared plugin and the host directory for each of its skills. */
export interface PlacedAgentPlugin {
  readonly plugin: PreparedAgentPlugin
  /** Normalized POSIX path, no trailing slash; all roots absolute or all relative. */
  readonly directory: (skill: string) => string
}

/** One collected skill. Its identity is the object: selection passes it back unchanged. */
export interface CollectedSkill {
  readonly name: string
  readonly description: string
  readonly available: boolean
  readonly disableModelInvocation: boolean
  /** The prepared plugin that supplied it, compared by identity. */
  readonly plugin: PreparedAgentPlugin
  /** Where its tree is placed. */
  readonly root: string
}

export interface AgentPluginCollection {
  /** Placed plugins, in placement order, including any without skills. */
  readonly plugins: readonly PreparedAgentPlugin[]
  /** Every placed plugin's skills, in placement order, same-named ones included. */
  readonly skills: readonly CollectedSkill[]
}

/**
 * A collected skill as the host advertises it. The host may list it under
 * its own name and description; the skill, its files and its path stay the
 * collected ones.
 */
export interface AdvertisedSkill {
  readonly skill: CollectedSkill
  /** The name the host's catalog lists, when it differs from the skill's own. */
  readonly name?: string
  readonly description?: string
}

/** The host's choice, expressed with collected skills themselves. */
export interface AgentPluginSelection {
  /** In catalog order. */
  readonly advertised: readonly (CollectedSkill | AdvertisedSkill)[]
  /** Skills whose files the host keeps available without advertising them. */
  readonly unadvertised: readonly CollectedSkill[]
}

/** `name` and `description` are as advertised; `skill` keeps the authored ones. */
export interface FinalizedCatalogEntry extends SelectedCatalogEntry {
  readonly skill: CollectedSkill
}

/**
 * An instruction and the prepared plugin that contributed it. Origins are
 * plugin-local: two separately prepared plugins may share a name, so `plugin`
 * (an object in `collection.plugins`) is what tells their instructions apart.
 */
export interface FinalizedInstruction extends PreparedInstruction {
  readonly plugin: PreparedAgentPlugin
}

/** One file of a collected skill, at its final delivery path. */
export interface ProjectedFile {
  /** Final delivery path: the skill's root joined with the package-relative path. */
  readonly path: string
  /** A fresh copy of the delivered bytes on each read. */
  readonly content: Uint8Array
  readonly sha256: string
  readonly source: PackageFileReference
  readonly skill: CollectedSkill
}

export interface FinalizedFile extends ProjectedFile {
  readonly advertised: boolean
}

export interface FinalizedAgentPlugins {
  readonly catalog: readonly FinalizedCatalogEntry[]
  /** Files of every selected skill, advertised or not; nothing else. */
  readonly files: readonly FinalizedFile[]
  /**
   * Every collected plugin's prepared instructions, in placement order, then
   * each plugin's catalog guidance over `catalog`. Each keeps its origin.
   */
  readonly instructions: readonly FinalizedInstruction[]
}

const collected = new WeakMap<
  CollectedSkill,
  { collection: AgentPluginCollection; prepared: PreparedAgentSkill }
>()

export function collectAgentPlugins(
  placed: readonly PlacedAgentPlugin[],
): AgentPluginCollection {
  const skills: CollectedSkill[] = []
  const pending: [CollectedSkill, PreparedAgentSkill][] = []
  const seen = new Set<PreparedAgentPlugin>()
  for (const { plugin, directory } of placed) {
    if (seen.has(plugin))
      throw new PackageError(plugin.name, 'plugin is placed more than once')
    seen.add(plugin)
    for (const skill of plugin.skills) {
      const entry: CollectedSkill = Object.freeze({
        name: skill.name,
        description: skill.description,
        available: skill.available,
        disableModelInvocation: skill.disableModelInvocation,
        plugin,
        root: requireNormalized(directory(skill.name), plugin.name, skill.name),
      })
      skills.push(entry)
      pending.push([entry, skill])
    }
  }
  const collection: AgentPluginCollection = Object.freeze({
    plugins: Object.freeze([...seen]),
    skills: Object.freeze(skills),
  })
  for (const [entry, prepared] of pending)
    collected.set(entry, { collection, prepared })
  return collection
}

/**
 * The files of `skills`, each at its final delivery path, checked as
 * finalization checks them: every skill was collected by `collection` and
 * appears once, roots are all absolute or all relative, no root is inside
 * another, and no two files claim one path. Use it to materialize files a
 * host must deliver before it can make its selection, such as when the
 * runtime discovers skills from directories. It runs no catalog guidance;
 * only {@link finalizeAgentPlugins} does, over the selected catalog.
 */
export function projectAgentPluginFiles(
  collection: AgentPluginCollection,
  skills: readonly CollectedSkill[],
): readonly ProjectedFile[] {
  const seen = new Set<CollectedSkill>()
  for (const skill of skills) {
    if (collected.get(skill)?.collection !== collection)
      throw new PackageError(
        skill.name,
        'selected skill was not collected by this collection',
      )
    if (seen.has(skill))
      throw new PackageError(
        `${skill.plugin.name}/${skill.name}`,
        'skill is selected more than once',
      )
    seen.add(skill)
  }

  const roots = skills.map((skill) => skill.root)
  if (new Set(roots.map((root) => root.startsWith('/'))).size > 1)
    throw new PackageError(
      roots[0]!,
      'skill roots mix absolute and relative paths',
    )

  const files: ProjectedFile[] = []
  const owners = new Map<string, CollectedSkill>()
  for (const skill of skills) {
    for (const file of collected.get(skill)!.prepared.files) {
      const path = `${skill.root}/${file.path}`
      const owner = owners.get(path)
      if (owner)
        throw new PackageError(
          path,
          `claimed by both ${owner.plugin.name}/${owner.name} and ${skill.plugin.name}/${skill.name}`,
        )
      owners.set(path, skill)
      const content = file.content.slice()
      files.push(
        Object.freeze({
          path,
          get content() {
            return content.slice()
          },
          sha256: file.sha256,
          source: file.source,
          skill,
        }),
      )
    }
  }
  for (const outer of skills)
    for (const inner of skills)
      if (outer !== inner && inner.root.startsWith(`${outer.root}/`))
        throw new PackageError(
          inner.root,
          `skill root is inside ${outer.plugin.name}/${outer.name} at ${outer.root}`,
        )
  return Object.freeze(files)
}

export function finalizeAgentPlugins(
  collection: AgentPluginCollection,
  selection: AgentPluginSelection,
): FinalizedAgentPlugins {
  const chosen = new Map<CollectedSkill, boolean>()
  const take = (skill: CollectedSkill, advertised: boolean) => {
    if (collected.get(skill)?.collection !== collection)
      throw new PackageError(
        skill.name,
        'selected skill was not collected by this collection',
      )
    if (chosen.has(skill))
      throw new PackageError(
        `${skill.plugin.name}/${skill.name}`,
        'skill is selected more than once',
      )
    chosen.set(skill, advertised)
  }

  const catalog: FinalizedCatalogEntry[] = []
  for (const choice of selection.advertised) {
    const { skill, name, description } =
      'skill' in choice ? choice : { skill: choice }
    take(skill, true)
    for (const [field, value] of [
      ['name', name],
      ['description', description],
    ] as const)
      if (value !== undefined && (typeof value !== 'string' || value === ''))
        throw new PackageError(
          `${skill.plugin.name}/${skill.name}`,
          `advertised ${field} must be a non-empty string`,
        )
    catalog.push(
      Object.freeze({
        skill,
        name: name ?? skill.name,
        description: description ?? skill.description,
        plugin: skill.plugin.name,
        path: `${skill.root}/SKILL.md`,
      }),
    )
  }
  for (const skill of selection.unadvertised) take(skill, false)

  const files: FinalizedFile[] = projectAgentPluginFiles(collection, [
    ...chosen.keys(),
  ]).map((file) =>
    Object.freeze({
      ...file,
      get content() {
        return file.content
      },
      advertised: chosen.get(file.skill)!,
    }),
  )

  const plugins = collection.plugins
  const instructions: FinalizedInstruction[] = plugins.flatMap((plugin) =>
    plugin.instructions.map(({ origin, text }) =>
      Object.freeze({ origin, text, plugin }),
    ),
  )
  // Every plugin's guidance sees the same selected catalog, so no callback can change it for the next.
  const view = Object.freeze(
    catalog.map(({ name, description, plugin, path }) =>
      Object.freeze({ name, description, plugin, path }),
    ),
  )
  for (const plugin of plugins) {
    const text = plugin.catalogGuidance?.(view)
    if (text)
      instructions.push(
        Object.freeze({
          origin: Object.freeze({
            kind: 'catalog' as const,
            plugin: plugin.name,
          }),
          text,
          plugin,
        }),
      )
  }

  return Object.freeze({
    catalog: Object.freeze(catalog),
    files: Object.freeze(files),
    instructions: Object.freeze(instructions),
  })
}

function requireNormalized(path: string, plugin: string, skill: string) {
  const segments = (path.startsWith('/') ? path.slice(1) : path).split('/')
  if (
    path === '' ||
    path.endsWith('/') ||
    path.includes('\\') ||
    segments.some((s) => s === '' || s === '.' || s === '..')
  )
    throw new PackageError(
      `${plugin}/${skill}`,
      `skill directory is not a normalized path: ${JSON.stringify(path)}`,
    )
  return path
}
