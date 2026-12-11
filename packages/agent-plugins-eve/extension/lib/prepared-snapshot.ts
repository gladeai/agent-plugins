import {
  PackageError,
  PackageSnapshot,
  readSkillEntrypoint,
  type AgentPluginArtifact,
  type PreparedAgentPlugin,
  type PreparedAgentSkill,
  type PreparedAgentSkillFile,
  type PreparedInstruction,
} from '@gladeai/agent-plugins'
import { defineInstructions } from 'eve/instructions'
import { defineSkill } from 'eve/skills'

import { durableJson, type JsonValue } from './input.js'

/**
 * Everything one mount delivers for one turn: which plugin revision prepared
 * it, from what input, and the instructions and skill files it selected.
 *
 * It is JSON, so eve can keep it with the session. A process that has
 * evaluated nothing yet rebuilds the same instructions, skills and file bytes
 * from it.
 */
export interface PreparedSnapshot {
  readonly format: 1
  /** The turn whose `turn.started` prepared this. */
  readonly turnId: string
  readonly plugin: AgentPluginArtifact
  /** The exact value the plugin prepared from. Absent when the plugin takes no input. */
  readonly input?: JsonValue
  readonly instructions: readonly {
    /** Which authored instruction or skill the text came from, as the plugin reports it. */
    readonly origin: JsonValue
    readonly text: string
  }[]
  readonly skills: readonly SnapshotSkill[]
}

interface SnapshotSkill {
  readonly name: string
  readonly description: string
  /** The text of `SKILL.md`. */
  readonly entrypoint: string
  /** The skill's other files, byte for byte. */
  readonly files: readonly { readonly path: string; readonly base64: string }[]
}

/**
 * Checks a prepared plugin against what this adapter can deliver through eve,
 * and returns it in the form the session keeps.
 *
 * The plugin was prepared by the library instance its artifact carries, which
 * may be another version than this adapter's, so nothing about its shape is
 * assumed. It throws on anything it would otherwise have to drop or weaken, so
 * a plugin that asks for more than eve provides fails the turn instead of
 * running without part of itself:
 *
 * - `catalogGuidance`, which needs a skill catalog this adapter does not bind;
 * - an available skill that excludes model invocation, which eve cannot enforce;
 * - any key this adapter does not know, on the plugin, an instruction, a skill or a file;
 * - a skill eve could not install: a name outside eve's grammar, a duplicate
 *   name, or files that are not one valid package tree with a UTF-8 `SKILL.md`;
 * - metadata that disagrees with the skill's own `SKILL.md`, a `SKILL.md`
 *   whose name, description or invocation policy cannot be read strictly, or a
 *   file without the digest of its bytes or whose bytes do not match it.
 *
 * One thing it cannot check: whether a skill's name still fits once eve has
 * prefixed it with the mount's. See {@link EVE_SKILL_NAME}.
 */
export function snapshotOf(input: {
  readonly artifact: AgentPluginArtifact
  /** Absent when the plugin takes no input; otherwise the value `prepare` received. */
  readonly input?: JsonValue
  readonly prepared: unknown
  readonly turnId: string
}): PreparedSnapshot {
  const { artifact } = input
  const fail = (problem: string): never => {
    throw new Error(`${describeArtifact(artifact)} ${problem}`)
  }

  const prepared: Unchecked<PreparedAgentPlugin> =
    record(input.prepared) ?? fail('prepared something other than an object.')
  onlyKeys(prepared, PLUGIN_KEYS, 'the plugin', fail)
  if (prepared.catalogGuidance !== undefined)
    fail(
      'prepared catalog-dependent guidance, which needs a host catalog binding.',
    )
  if (
    prepared.name !== artifact.name ||
    prepared.packageDigest !== artifact.packageDigest
  )
    fail(
      `prepared ${String(prepared.name)} (${String(prepared.packageDigest)}), not the mounted artifact (${artifact.packageDigest}).`,
    )

  return {
    format: 1,
    turnId: input.turnId,
    plugin: {
      format: artifact.format,
      name: artifact.name,
      version: artifact.version,
      packageDigest: artifact.packageDigest,
    },
    ...(input.input !== undefined && { input: input.input }),
    // `Array.from` visits a missing element as `undefined`, where `map` would
    // skip it and leave a hole that JSON stores as `null`.
    instructions: Array.from(
      list(prepared.instructions, 'instructions', fail),
      (value, index) => {
        const instruction: Unchecked<PreparedInstruction> =
          record(value) ??
          fail(`prepared instruction ${index} is not an object.`)
        onlyKeys(instruction, INSTRUCTION_KEYS, `instruction ${index}`, fail)
        const { text } = instruction
        if (typeof text !== 'string')
          return fail(`prepared instruction ${index} has no text.`)
        return {
          origin: stored(
            instruction.origin ?? null,
            `instruction ${index}'s origin`,
            fail,
          ),
          text,
        }
      },
    ),
    skills: deliveredSkills(list(prepared.skills, 'skills', fail), fail),
  }
}

/** A plugin revision as these errors name it: `Agent Plugin testing-guidance@0.1.0`. */
export function describeArtifact(artifact: AgentPluginArtifact): string {
  return `Agent Plugin ${artifact.name}@${artifact.version ?? 'unversioned'}`
}

/**
 * The eve instructions a snapshot delivers: its instruction texts in order, as
 * one. `null`, which contributes nothing, when it has none.
 */
export function instructionsOf(snapshot: PreparedSnapshot) {
  if (snapshot.instructions.length === 0) return null
  return defineInstructions({
    content: snapshot.instructions
      .map((instruction) => instruction.text)
      .join('\n\n'),
  })
}

/**
 * The eve skills a snapshot delivers, under the names the plugin gives them,
 * each with its supporting files' bytes. `null`, which contributes nothing,
 * when it has none.
 */
export function skillsOf(snapshot: PreparedSnapshot) {
  if (snapshot.skills.length === 0) return null
  const skills: Record<string, ReturnType<typeof defineSkill>> = Object.create(
    null,
  )
  for (const skill of snapshot.skills)
    skills[skill.name] = defineSkill({
      description: skill.description,
      content: skill.entrypoint,
      files: Object.fromEntries(
        skill.files.map((file) => [
          file.path,
          Buffer.from(file.base64, 'base64'),
        ]),
      ),
    })
  return skills
}

type Fail = (problem: string) => never
/** A value with a contract type's keys, none of which has been checked yet. */
type Unchecked<T> = { readonly [K in keyof T]?: unknown }

const PLUGIN_KEYS = [
  'name',
  'packageDigest',
  'instructions',
  'skills',
  'catalogGuidance',
] satisfies (keyof PreparedAgentPlugin)[]
const INSTRUCTION_KEYS = [
  'origin',
  'text',
] satisfies (keyof PreparedInstruction)[]
const SKILL_KEYS = [
  'name',
  'description',
  'available',
  'disableModelInvocation',
  'files',
] satisfies (keyof PreparedAgentSkill)[]
const FILE_KEYS = [
  'path',
  'content',
  'sha256',
  'source',
] satisfies (keyof PreparedAgentSkillFile)[]
const ENTRYPOINT = 'SKILL.md'
/**
 * The longest skill name any mount can deliver. eve names a mounted skill
 * `<mount>__<skill>` and allows 64 characters for the whole, so with the
 * shortest mount name, one character, 61 are left.
 *
 * A name that passes here can still be too long for the mount it is in. eve
 * checks the combined name when it evaluates the skill definition, which is
 * after this mount has published, and eve's public API does not tell an
 * extension its mount name. Keep `<mount>__<skill>` within 64 characters.
 */
const EVE_SKILL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}$/u

function deliveredSkills(
  prepared: readonly unknown[],
  fail: Fail,
): SnapshotSkill[] {
  const names = new Set<string>()
  const delivered: SnapshotSkill[] = []
  for (const [index, value] of prepared.entries()) {
    const skill: Unchecked<PreparedAgentSkill> =
      record(value) ?? fail(`prepared skill ${index} is not an object.`)
    onlyKeys(skill, SKILL_KEYS, `skill ${index}`, fail)
    const { name, description, available, disableModelInvocation } = skill
    if (typeof name !== 'string' || !EVE_SKILL_NAME.test(name))
      return fail(
        `prepared a skill named ${JSON.stringify(name)}, which eve cannot name under any mount: use ASCII letters, digits, underscores and dashes, up to 61 characters. eve names a mounted skill <mount>__<skill> and allows 64 characters for the whole.`,
      )
    if (names.has(name)) fail(`prepared two skills named ${name}.`)
    names.add(name)
    if (typeof description !== 'string' || description.trim() === '')
      return fail(`prepared skill ${name} without a description.`)
    if (
      typeof available !== 'boolean' ||
      typeof disableModelInvocation !== 'boolean'
    )
      return fail(
        `prepared skill ${name} without its availability or invocation policy.`,
      )

    const tree = skillTree(
      name,
      list(skill.files, `skill ${name}'s files`, fail),
      fail,
    )
    const entrypoint = statedEntrypoint(
      { name, description, disableModelInvocation },
      tree,
      fail,
    )
    if (!available) continue
    if (disableModelInvocation)
      fail(
        `prepared skill ${name} with model invocation excluded. eve lets the model load any listed or searchable skill, so this adapter cannot keep that restriction.`,
      )
    delivered.push({
      name,
      description,
      entrypoint,
      files: tree.files
        .filter((file) => file.path !== ENTRYPOINT)
        .map(({ path }) => ({
          path,
          base64: Buffer.from(tree.read(path)).toString('base64'),
        })),
    })
  }
  return delivered
}

/**
 * A prepared skill's files as one package tree. The contract's snapshot owns
 * the rules for that: normalized relative paths that stay inside the skill,
 * each path once, and no path that is both a file and a directory.
 */
function skillTree(
  skill: string,
  prepared: readonly unknown[],
  fail: Fail,
): PackageSnapshot {
  const entries: [string, Uint8Array][] = []
  const recorded = new Map<string, string>()
  for (const value of prepared) {
    const file: Unchecked<PreparedAgentSkillFile> =
      record(value) ??
      fail(`prepared a file of skill ${skill} that is not an object.`)
    onlyKeys(file, FILE_KEYS, `a file of skill ${skill}`, fail)
    const { path, content, sha256 } = file
    if (typeof path !== 'string')
      return fail(`prepared a file of skill ${skill} without a path.`)
    if (!(content instanceof Uint8Array))
      return fail(`prepared ${skill}/${path} without its bytes.`)
    // The contract gives every prepared file the digest of its bytes. A file
    // without one cannot be checked, so it is refused, not trusted.
    if (typeof sha256 !== 'string')
      return fail(`prepared ${skill}/${path} without the digest of its bytes.`)
    entries.push([path, content])
    recorded.set(path, sha256)
  }
  const tree = contract(
    () => new PackageSnapshot(entries),
    (problem) =>
      `prepared skill ${skill} with files eve cannot install: ${problem}.`,
    fail,
  )
  for (const file of tree.files)
    if (recorded.get(file.path) !== file.sha256)
      fail(
        `prepared ${skill}/${file.path} with bytes that do not match its recorded digest.`,
      )
  return tree
}

/**
 * The text of the skill's `SKILL.md`, once the name, description and
 * invocation policy the plugin reported are the ones that file states. The
 * file is what the model reads, and the contract's reader is what says what it
 * states: a restriction it cannot read is an error, never taken as absent.
 */
function statedEntrypoint(
  reported: {
    readonly name: string
    readonly description: string
    readonly disableModelInvocation: boolean
  },
  tree: PackageSnapshot,
  fail: Fail,
): string {
  const { name } = reported
  if (!tree.files.some((file) => file.path === ENTRYPOINT))
    return fail(`prepared skill ${name} without ${ENTRYPOINT}.`)
  const unreadable = (problem: string) =>
    `prepared skill ${name} with a ${ENTRYPOINT} this adapter cannot verify: ${problem}.`
  const entrypoint = contract(() => tree.readText(ENTRYPOINT), unreadable, fail)
  const stated = contract(
    () => readSkillEntrypoint(entrypoint, ENTRYPOINT),
    unreadable,
    fail,
  )
  for (const key of ['name', 'description'] as const)
    if (stated[key] !== reported[key])
      fail(
        `prepared skill ${name} with the ${key} ${JSON.stringify(reported[key])}, but its ${ENTRYPOINT} states ${JSON.stringify(stated[key])}.`,
      )
  if (stated.disableModelInvocation !== reported.disableModelInvocation)
    fail(
      `prepared skill ${name} with an invocation policy its ${ENTRYPOINT} does not state.`,
    )
  return entrypoint
}

/** Runs a contract operation, reporting what it rejects as this plugin's failure. */
function contract<T>(
  operation: () => T,
  describe: (problem: string) => string,
  fail: Fail,
): T {
  try {
    return operation()
  } catch (error) {
    if (!(error instanceof PackageError)) throw error
    return fail(describe(error.message))
  }
}

function stored(value: unknown, what: string, fail: Fail): JsonValue {
  try {
    return durableJson(value, what)
  } catch (error) {
    return fail(
      `prepared ${what} that cannot be recorded: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function list(value: unknown, what: string, fail: Fail): readonly unknown[] {
  return Array.isArray(value)
    ? value
    : fail(`prepared ${what} that are not a list.`)
}

function onlyKeys(
  value: object,
  known: readonly string[],
  what: string,
  fail: Fail,
): void {
  const unknown = Object.keys(value).filter((key) => !known.includes(key))
  if (unknown.length > 0)
    fail(
      `prepared ${unknown.map((key) => JSON.stringify(key)).join(', ')} on ${what}, which this adapter does not deliver.`,
    )
}
