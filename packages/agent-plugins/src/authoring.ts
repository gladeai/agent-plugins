// Authoring Agent Plugins from the inside out.
//
// A skill module owns its files and, when it is dynamic, the preparation that
// turns its own files and a typed input into what the host delivers. A
// containing plugin lists the skills it ships and, for the dynamic ones, says
// which input each receives. It never opens a skill to change it. Hosts call
// `prepareAgentPlugin` and receive a value with one non-generic shape whatever
// inputs went in.
//
// An instruction is the same idea for standing text: one file the module
// owns, in whatever format its author writes, read unchanged and optionally
// rewritten from a typed input. Copilot rules in an ordinary package are a
// separate thing, read by the package loader (`readCopilotComponents`).
import { parseFrontmatter } from './frontmatter.ts'
import { AGENT_PLUGINS_SCHEMA } from './manifest.ts'
import { loadPlugin, readSkillEntrypoint } from './plugin.ts'
import {
  contentDigest,
  PackageSnapshot,
  type PackageDigest,
  type PackageFileReference,
} from './snapshot.ts'
import { PackageError } from './validation.ts'

/** One file of a skill directory, relative to that directory. */
export interface AuthoredFile {
  readonly path: string
  readonly content: Uint8Array
}

/**
 * A skill directory's complete tree, including hidden files. Bind one with a
 * literal `import files from './skill?agent-files'` and the
 * `@gladeai/agent-plugins/rolldown` plugin; the build embeds the bytes.
 */
export type SkillFiles = readonly AuthoredFile[]

/** What a dynamic skill's preparation reads: its own retained files only. */
export interface SkillSource {
  readonly name: string
  /** `SKILL.md` as retained, including frontmatter. */
  readonly entrypoint: string
}

/** What a dynamic skill's preparation decides for one host call. */
export interface SkillPreparation {
  /**
   * Whether the skill is available this call. Its files are prepared either
   * way; the host decides whether to advertise it and whether its files stay
   * available to Read.
   */
  readonly available: boolean
  /** Replacement `SKILL.md`. Supporting files are always prepared unchanged. */
  readonly entrypoint?: string
  /** System instruction this skill contributes while the host uses this result. */
  readonly instruction?: string
}

const skillBrand: unique symbol = Symbol('AgentSkill')

/** A skill with no preparation: its files are prepared as they are. */
export interface StaticSkill {
  readonly [skillBrand]: 'static'
  readonly name: string
  readonly files: SkillFiles
}

/** A skill whose delivery depends on an input of type `Input`. */
export interface DynamicSkill<Input> {
  readonly [skillBrand]: 'dynamic'
  readonly name: string
  readonly files: SkillFiles
  /** Supply this skill's input. The result has no input type left in it. */
  with(input: Input): ConfiguredSkill
}

/** A dynamic skill paired with its input, ready to prepare. */
export interface ConfiguredSkill {
  readonly skill: DynamicSkill<never>
  readonly prepare: (source: SkillSource) => SkillPreparation
}

export type AgentSkill = StaticSkill | DynamicSkill<never>

/** What a dynamic instruction's preparation reads: its own retained text. */
export interface InstructionSource {
  readonly name: string
  /** The whole file as retained, decoded as UTF-8; nothing is parsed or stripped. */
  readonly text: string
}

const instructionBrand: unique symbol = Symbol('AgentInstruction')

/** An instruction contributed as authored. */
export interface StaticInstruction {
  readonly [instructionBrand]: 'static'
  readonly name: string
  readonly file: AuthoredFile
  /** Where the plugin ships the file. */
  readonly path: string
}

/** An instruction whose text depends on an input of type `Input`. */
export interface DynamicInstruction<Input> {
  readonly [instructionBrand]: 'dynamic'
  readonly name: string
  readonly file: AuthoredFile
  /** Where the plugin ships the file. */
  readonly path: string
  /** Supply this instruction's input. The result has no input type left in it. */
  with(input: Input): ConfiguredInstruction
}

/** A dynamic instruction paired with its input, ready to prepare. */
export interface ConfiguredInstruction {
  readonly instruction: DynamicInstruction<never>
  readonly prepare: (source: InstructionSource) => string | null
}

export type AgentInstruction = StaticInstruction | DynamicInstruction<never>

/**
 * Define an instruction from the one file it owns. The plugin ships the
 * file's bytes unchanged at `instructions/<name>/<file>`, and the
 * instruction's text is the whole file. A dynamic instruction's `prepare`
 * returns its text for this call, or null to contribute nothing.
 */
export function defineInstruction<Input>(definition: {
  name: string
  files: SkillFiles
  prepare(source: InstructionSource, input: Input): string | null
}): DynamicInstruction<Input>
export function defineInstruction(definition: {
  name: string
  files: SkillFiles
  prepare?: never
}): StaticInstruction
export function defineInstruction<Input>(definition: {
  name: string
  files: SkillFiles
  prepare?(source: InstructionSource, input: Input): string | null
}): StaticInstruction | DynamicInstruction<Input> {
  const { name } = definition
  if (definition.files.length !== 1)
    throw new PackageError(
      definition.files[0]?.path ?? `${SOURCES}${name}`,
      'an instruction is exactly one file',
    )
  const file = Object.freeze({ ...definition.files[0]! })
  if (
    typeof name !== 'string' ||
    name === '' ||
    name.includes('/') ||
    name === '.' ||
    name === '..'
  )
    throw new PackageError(
      file.path,
      `instruction name is not one path segment: ${JSON.stringify(name)}`,
    )
  const path = `${SOURCES}${name}/${file.path}`
  const prepare = definition.prepare
  if (!prepare)
    return Object.freeze({
      [instructionBrand]: 'static' as const,
      name,
      file,
      path,
    })
  const instruction: DynamicInstruction<Input> = Object.freeze({
    [instructionBrand]: 'dynamic' as const,
    name,
    file,
    path,
    with: (input: Input): ConfiguredInstruction =>
      Object.freeze({
        instruction,
        prepare: (source: InstructionSource) => prepare(source, input),
      }),
  })
  return instruction
}

/** What `configure` returns: one entry per dynamic skill or instruction. */
export type Configured = ConfiguredSkill | ConfiguredInstruction

/** Define a skill from its files, with a preparation if it is dynamic. */
export function defineSkill<Input>(definition: {
  files: SkillFiles
  prepare(source: SkillSource, input: Input): SkillPreparation
}): DynamicSkill<Input>
export function defineSkill(definition: {
  files: SkillFiles
  prepare?: never
}): StaticSkill
export function defineSkill<Input>(definition: {
  files: SkillFiles
  prepare?(source: SkillSource, input: Input): SkillPreparation
}): StaticSkill | DynamicSkill<Input> {
  const files = Object.freeze([...definition.files])
  const name = skillName(files)
  const prepare = definition.prepare
  if (!prepare)
    return Object.freeze({ [skillBrand]: 'static' as const, name, files })
  const skill: DynamicSkill<Input> = Object.freeze({
    [skillBrand]: 'dynamic' as const,
    name,
    files,
    with: (input: Input): ConfiguredSkill =>
      Object.freeze({
        skill,
        prepare: (source: SkillSource) => prepare(source, input),
      }),
  })
  return skill
}

/** Manifest fields the author writes; `$schema` is supplied. */
export interface AuthoredManifest {
  readonly name: string
  readonly version?: string
  readonly description?: string
}

const pluginBrand: unique symbol = Symbol('AgentPlugin')

/**
 * A plugin ready for a host to prepare. `snapshot` holds the bytes it
 * prepares from: the installed files, or retained bytes after
 * {@link AgentPlugin.withSnapshot}. Preparation code is always the installed
 * code.
 */
export interface AgentPlugin<Input> {
  readonly [pluginBrand]: (input: Input) => PreparedAgentPlugin
  readonly name: string
  readonly snapshot: PackageSnapshot
  /**
   * The same plugin preparing from retained bytes. Throws unless the bytes
   * are this plugin's manifest name and exactly its skill directories; never
   * falls back to the installed bytes.
   */
  withSnapshot(retained: PackageSnapshot): AgentPlugin<Input>
}

/**
 * One entry of the catalog a host actually selected, as guidance that depends
 * on the final catalog sees it.
 */
export interface SelectedCatalogEntry {
  /** As the host advertises it, which may differ from the skill's own. */
  readonly name: string
  /** As the host advertises it, which may differ from the skill's own. */
  readonly description: string
  /**
   * Manifest name of the plugin that supplied the skill. Separately prepared
   * plugins may share one; `path` is unique within a catalog.
   */
  readonly plugin: string
  /** Delivery path of its `SKILL.md`, as the host placed it. */
  readonly path: string
}

/**
 * Define a plugin whose dynamic skills receive inputs. `configure` is called
 * once per preparation and must configure every dynamic skill in `skills`
 * exactly once.
 */
export function defineAgentPlugin<Input>(definition: {
  manifest: AuthoredManifest
  skills?: readonly AgentSkill[]
  instructions?: readonly AgentInstruction[]
  configure(input: Input): readonly Configured[]
  /**
   * Guidance that depends on this preparation's input and on the catalog the
   * host selects afterwards. Runs during finalization, never before selection.
   */
  catalogGuidance?(
    input: Input,
    catalog: readonly SelectedCatalogEntry[],
  ): string | null
}): AgentPlugin<Input>
/** Define a plugin from the skills and instructions it ships. */
export function defineAgentPlugin(definition: {
  manifest: AuthoredManifest
  skills?: readonly AgentSkill[]
  instructions?: readonly AgentInstruction[]
  /** Guidance that depends on the catalog the host selects; null contributes nothing. */
  catalogGuidance?(catalog: readonly SelectedCatalogEntry[]): string | null
}): AgentPlugin<void>
export function defineAgentPlugin<Input>(definition: {
  manifest: AuthoredManifest
  skills?: readonly AgentSkill[]
  instructions?: readonly AgentInstruction[]
  configure?(input: Input): readonly Configured[]
  catalogGuidance?(...args: never[]): string | null
}): AgentPlugin<Input> {
  const skills = definition.skills ?? []
  const instructions = definition.instructions ?? []
  // Whether a contribution is dynamic is written under a symbol private to this
  // copy of the library. One defined by another copy carries no such mark, and
  // would otherwise pass for a static one with its preparation skipped.
  const marked = (mark: unknown) => mark === 'static' || mark === 'dynamic'
  for (const skill of skills)
    requireThisCopy(marked(skill[skillBrand]), `skills/${skill.name}`, 'skill')
  for (const instruction of instructions)
    requireThisCopy(
      marked(instruction[instructionBrand]),
      instruction.path ?? `${SOURCES}${instruction.name}`,
      'instruction',
    )
  const skillNames = uniqueNames(skills, (name) => `skills/${name}`, 'skills')
  const instructionNames = uniqueNames(
    instructions,
    (name) =>
      instructions.find((instruction) => instruction.name === name)!.path,
    'instructions',
  )
  const dynamicSkills = skills.filter(
    (skill) => skill[skillBrand] === 'dynamic',
  )
  const dynamicInstructions = instructions.filter(
    (instruction) => instruction[instructionBrand] === 'dynamic',
  )
  if (
    (dynamicSkills.length > 0 || dynamicInstructions.length > 0) &&
    !definition.configure
  )
    throw new PackageError(
      dynamicSkills[0]
        ? `skills/${dynamicSkills[0].name}`
        : dynamicInstructions[0]!.path,
      'dynamic contribution needs `configure` to receive its input',
    )
  const installed = assemble(definition.manifest, skills, instructions)
  const configure = definition.configure ?? (() => [])
  return bind(installed)

  function bind(snapshot: PackageSnapshot): AgentPlugin<Input> {
    const guidance = definition.catalogGuidance as
      | ((...args: unknown[]) => string | null)
      | undefined
    const prepare = (input: Input) => {
      const chosen = configured(configure(input))
      return prepareFrom(
        snapshot,
        skills,
        instructions,
        chosen,
        guidance &&
          (definition.configure
            ? (catalog) => guidance(input, catalog)
            : (catalog) => guidance(catalog)),
      )
    }
    return Object.freeze({
      [pluginBrand]: prepare,
      name: definition.manifest.name,
      snapshot,
      withSnapshot: (retained: PackageSnapshot) => {
        requireSameShape(
          retained,
          definition.manifest.name,
          [...skillNames.keys()],
          instructions,
        )
        return bind(retained)
      },
    })
  }

  function configured(list: readonly Configured[]) {
    const bySkill = new Map<string, ConfiguredSkill>()
    const byInstruction = new Map<string, ConfiguredInstruction>()
    for (const entry of list) {
      if ('skill' in entry) {
        const path = `skills/${entry.skill.name}`
        if (skillNames.get(entry.skill.name) !== entry.skill)
          throw new PackageError(
            path,
            'configured skill is not one of this plugin’s skills',
          )
        if (bySkill.has(entry.skill.name))
          throw new PackageError(path, 'skill is configured more than once')
        bySkill.set(entry.skill.name, entry)
      } else {
        const path = entry.instruction.path
        if (instructionNames.get(entry.instruction.name) !== entry.instruction)
          throw new PackageError(
            path,
            'configured instruction is not one of this plugin’s instructions',
          )
        if (byInstruction.has(entry.instruction.name))
          throw new PackageError(
            path,
            'instruction is configured more than once',
          )
        byInstruction.set(entry.instruction.name, entry)
      }
    }
    for (const skill of dynamicSkills)
      if (!bySkill.has(skill.name))
        throw new PackageError(
          `skills/${skill.name}`,
          'dynamic skill was not configured',
        )
    for (const instruction of dynamicInstructions)
      if (!byInstruction.has(instruction.name))
        throw new PackageError(
          instruction.path,
          'dynamic instruction was not configured',
        )
    return { skills: bySkill, instructions: byInstruction }
  }
}

const SOURCES = 'instructions/'

/**
 * Throws unless a definition carries the mark this copy of the library writes.
 * Authoring needs one installed copy: a plugin, its skills and its instructions
 * must all be defined through the same `@gladeai/agent-plugins`. A prepared
 * plugin is plain data and may cross between copies.
 */
function requireThisCopy(marked: boolean, path: string, what: string): void {
  if (!marked)
    throw new PackageError(
      path,
      `this ${what} was not defined by this copy of @gladeai/agent-plugins. Define a plugin and everything in it through one installed copy of the library`,
    )
}

function uniqueNames<T extends { readonly name: string }>(
  items: readonly T[],
  path: (name: string) => string,
  what: string,
) {
  const names = new Map<string, T>()
  for (const item of items) {
    if (names.has(item.name))
      throw new PackageError(
        path(item.name),
        `two ${what} in this plugin have the same name`,
      )
    names.set(item.name, item)
  }
  return names
}

/** A plugin after preparation; the same shape for every plugin and input. */
export interface PreparedAgentPlugin {
  readonly name: string
  /** Digest of the bytes the skills and instructions were prepared from. */
  readonly packageDigest: PackageDigest
  readonly skills: readonly PreparedAgentSkill[]
  /** Instruction files in definition order, then skill instructions in skill order. */
  readonly instructions: readonly PreparedInstruction[]
  /** Bound to this preparation's input; finalization supplies the selected catalog. */
  readonly catalogGuidance?: (
    catalog: readonly SelectedCatalogEntry[],
  ) => string | null
}

export interface PreparedAgentSkill {
  readonly name: string
  /** From the delivered `SKILL.md`. */
  readonly description: string
  readonly available: boolean
  /** The delivered `SKILL.md`'s `disable-model-invocation`. */
  readonly disableModelInvocation: boolean
  /** The whole tree, `SKILL.md` first; emitted even when unavailable. */
  readonly files: readonly PreparedAgentSkillFile[]
}

export interface PreparedAgentSkillFile {
  /** Relative to the skill directory; the host chooses the root. */
  readonly path: string
  /** A fresh copy of the prepared bytes on each read. */
  readonly content: Uint8Array
  readonly sha256: string
  /** Where these bytes came from; a prepared `SKILL.md` names its original. */
  readonly source: PackageFileReference
}

/**
 * Who authored an instruction. Within one plugin, each origin identifies at
 * most one instruction, so a host can key its own placement by it.
 */
export type InstructionOrigin =
  /** An instruction file; `source` names the rule's retained bytes. */
  | {
      readonly kind: 'instruction'
      readonly plugin: string
      readonly name: string
      readonly source: PackageFileReference
    }
  /** The instruction a dynamic skill's preparation returned. */
  | { readonly kind: 'skill'; readonly plugin: string; readonly name: string }
  /** The plugin's `catalogGuidance`, rendered over the selected catalog. */
  | { readonly kind: 'catalog'; readonly plugin: string }

export interface PreparedInstruction {
  readonly origin: InstructionOrigin
  readonly text: string
}

/**
 * Prepare a plugin for one host call. Configuration and skill preparation run
 * now. If the plugin has catalog guidance, the prepared result retains the
 * input by reference and supplies it when guidance runs during finalization.
 * Keep the input and anything its guidance reads stable through each
 * finalization that uses this result; the input is not cloned or frozen.
 */
export function prepareAgentPlugin<Input>(
  plugin: AgentPlugin<Input>,
  ...input: [Input] extends [void] ? [] : [input: Input]
): PreparedAgentPlugin {
  const prepare: unknown = plugin?.[pluginBrand]
  requireThisCopy(
    typeof prepare === 'function',
    String(plugin?.name ?? 'plugin'),
    'plugin',
  )
  return (prepare as AgentPlugin<Input>[typeof pluginBrand])(input[0] as Input)
}

function prepareFrom(
  snapshot: PackageSnapshot,
  skills: readonly AgentSkill[],
  authoredInstructions: readonly AgentInstruction[],
  configured: {
    skills: ReadonlyMap<string, ConfiguredSkill>
    instructions: ReadonlyMap<string, ConfiguredInstruction>
  },
  catalogGuidance:
    | ((catalog: readonly SelectedCatalogEntry[]) => string | null)
    | undefined,
): PreparedAgentPlugin {
  const pluginName = loadPlugin(snapshot).manifest.name
  const prepared: PreparedAgentSkill[] = []
  const instructions: PreparedInstruction[] = []
  for (const instruction of authoredInstructions) {
    const retained = snapshot.readText(instruction.path)
    const text =
      configured.instructions
        .get(instruction.name)
        ?.prepare({ name: instruction.name, text: retained }) ??
      (instruction[instructionBrand] === 'static' ? retained : null)
    if (text !== null)
      instructions.push(
        Object.freeze({
          origin: Object.freeze({
            kind: 'instruction' as const,
            plugin: pluginName,
            name: instruction.name,
            source: snapshot.reference(instruction.path),
          }),
          text,
        }),
      )
  }
  for (const skill of skills) {
    const root = `skills/${skill.name}/`
    const entrypointPath = `${root}SKILL.md`
    const retained = snapshot.readText(entrypointPath)
    const decision = configured.skills
      .get(skill.name)
      ?.prepare({ name: skill.name, entrypoint: retained }) ?? {
      available: true,
    }
    const entrypoint = decision.entrypoint ?? retained
    const { description, disableModelInvocation } = deliveredMetadata(
      skill.name,
      entrypoint,
    )
    const files: PreparedAgentSkillFile[] = []
    for (const file of snapshot.files) {
      if (!file.path.startsWith(root)) continue
      const content =
        file.path === entrypointPath && decision.entrypoint !== undefined
          ? new TextEncoder().encode(entrypoint)
          : snapshot.read(file.path)
      files.push(
        Object.freeze({
          path: file.path.slice(root.length),
          get content() {
            return content.slice()
          },
          sha256: contentDigest(content),
          source: snapshot.reference(file.path),
        }),
      )
    }
    files.sort((a, b) =>
      a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : 0,
    )
    prepared.push(
      Object.freeze({
        name: skill.name,
        description,
        available: decision.available,
        disableModelInvocation,
        files: Object.freeze(files),
      }),
    )
    if (decision.instruction !== undefined)
      instructions.push(
        Object.freeze({
          origin: Object.freeze({
            kind: 'skill' as const,
            plugin: pluginName,
            name: skill.name,
          }),
          text: decision.instruction,
        }),
      )
  }
  return Object.freeze({
    name: pluginName,
    packageDigest: snapshot.digest,
    skills: Object.freeze(prepared),
    instructions: Object.freeze(instructions),
    ...(catalogGuidance && { catalogGuidance }),
  })
}

function skillName(files: SkillFiles): string {
  const entrypoint = files.find((file) => file.path === 'SKILL.md')
  if (!entrypoint)
    throw new PackageError('SKILL.md', 'skill files have no SKILL.md')
  const { data } = parseFrontmatter(
    new TextDecoder().decode(entrypoint.content),
    'SKILL.md',
  )
  if (typeof data.name !== 'string' || data.name === '')
    throw new PackageError('SKILL.md.name', 'expected a skill name')
  return data.name
}

function deliveredMetadata(
  name: string,
  entrypoint: string,
): { description: string; disableModelInvocation: boolean } {
  const path = `skills/${name}/SKILL.md`
  const stated = readSkillEntrypoint(entrypoint, path)
  if (stated.name !== name)
    throw new PackageError(`${path}.name`, 'preparation renamed the skill')
  return {
    description: stated.description,
    disableModelInvocation: stated.disableModelInvocation,
  }
}

function assemble(
  manifest: AuthoredManifest,
  skills: readonly AgentSkill[],
  instructions: readonly AgentInstruction[],
): PackageSnapshot {
  const entries: [string, Uint8Array | string][] = [
    [
      'plugin.json',
      `${JSON.stringify({ $schema: AGENT_PLUGINS_SCHEMA, ...manifest }, null, 2)}\n`,
    ],
  ]
  for (const skill of skills)
    for (const file of skill.files)
      entries.push([`skills/${skill.name}/${file.path}`, file.content])
  for (const instruction of instructions)
    entries.push([instruction.path, instruction.file.content])
  const snapshot = new PackageSnapshot(entries)
  requireSameShape(
    snapshot,
    manifest.name,
    skills.map((skill) => skill.name),
    instructions,
  )
  return snapshot
}

function requireSameShape(
  snapshot: PackageSnapshot,
  name: string,
  skills: readonly string[],
  instructions: readonly AgentInstruction[],
): void {
  const loaded = loadPlugin(snapshot)
  if (loaded.manifest.name !== name)
    throw new PackageError(
      'plugin.json.name',
      `expected plugin ${name}, found ${loaded.manifest.name}`,
    )
  const invalid = loaded.diagnostics.find((d) => d.path.startsWith('skills/'))
  if (invalid) throw new PackageError(invalid.path, invalid.message)
  const found = new Set(
    snapshot.files
      .map((file) => /^skills\/([^/]+)\//.exec(file.path)?.[1])
      .filter((skill) => skill !== undefined),
  )
  const expected = new Set(skills)
  for (const skill of expected)
    if (!found.has(skill))
      throw new PackageError(`skills/${skill}`, 'skill is missing')
  for (const skill of found)
    if (!expected.has(skill))
      throw new PackageError(
        `skills/${skill}`,
        'no skill in this plugin owns these files',
      )
  // Every file under instructions/ belongs to exactly one instruction.
  const owned = new Set(instructions.map((instruction) => instruction.path))
  for (const path of owned)
    if (!snapshot.has(path))
      throw new PackageError(path, 'instruction is missing')
  for (const file of snapshot.files)
    if (file.path.startsWith(SOURCES) && !owned.has(file.path))
      throw new PackageError(
        file.path,
        'no instruction in this plugin owns this file',
      )
}
