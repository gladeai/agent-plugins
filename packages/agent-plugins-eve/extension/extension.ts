import {
  AGENT_PLUGIN_ARTIFACT_FORMAT,
  type AgentPluginArtifact,
  type AgentPluginArtifactModule,
} from '@gladeai/agent-plugins'
import { defineExtension, type MountedExtension } from 'eve/extension'
import type { HookContext } from 'eve/hooks'

import type { InputSchema, JsonValue } from './lib/input.js'

export type {
  InputSchema,
  InputSchemaIssue,
  InputSchemaResult,
  JsonValue,
} from './lib/input.js'

/**
 * Reads what the plugin's `prepare` needs from this host, as the turn starts.
 * It may read the session's sandbox or caller through `ctx`. Return the input;
 * the adapter validates it and calls `prepare`.
 */
export type ReadInput<Input> = ((
  ctx: HookContext<'turn.started'>,
) => NoInfer<Input> | Promise<NoInfer<Input>>) &
  ((
    ctx: HookContext<'turn.started'>,
  ) => AnyValueKeepingLiterals | Promise<AnyValueKeepingLiterals>)

/**
 * Accepts every value, so it refuses nothing. Its literal members only change
 * how TypeScript reads an inline result: `() => ({ runner: "vitest" })` keeps
 * `"vitest"` instead of widening it to `string` before the plugin's input type
 * is known. `{}` is there for a value typed `unknown`, which is assignable to
 * `{} | null | undefined` and to no union of narrower members.
 */
export type AnyValueKeepingLiterals =
  | ''
  | (string & {})
  | 0
  | (number & {})
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | void
  | object
  | {}
  | { readonly [key: string]: AnyValueKeepingLiterals }
  | readonly AnyValueKeepingLiterals[]

/**
 * What one mount prepared for one turn, as `onPrepared` receives it. It is a
 * frozen copy: editing it throws, and nothing done to it changes what the mount
 * publishes. Copy it to change it.
 */
export interface PreparedReceipt {
  readonly sessionId: string
  readonly turnId: string
  readonly plugin: AgentPluginArtifact
  /** The input the plugin prepared from. Absent when the plugin takes none. */
  readonly input?: JsonValue
  /** How many instructions the mount delivers this turn. */
  readonly instructions: number
  /** The skills the mount delivers this turn, by the names the plugin gives them. */
  readonly skills: readonly string[]
}

/**
 * How an agent mounts one Agent Plugin: the built plugin, and how this host
 * reads the plugin's input.
 *
 * A plugin that takes input needs both `readInput` and `inputSchema`, the
 * schema the plugin's package publishes for that input. Types hold `readInput`
 * to the plugin's input only while the mount is written against the plugin's
 * own declarations; the schema checks every input as the turn starts. A plugin
 * that takes no input accepts neither.
 *
 * Whether a plugin takes input is known to these types alone. A built artifact
 * does not say, and the adapter does not guess from how `prepare` is declared.
 * When the agent runs, a mount with both options has its input read, checked
 * and passed to `prepare`, and a mount with neither has `prepare` called
 * without an argument.
 */
export type AgentPluginMount<Input> = {
  readonly plugin: AgentPluginArtifactModule<Input>
  /**
   * Called each turn once this mount has prepared and checked what it will
   * deliver, immediately before it publishes that for the turn. Nothing is
   * reported unless this is set.
   *
   * If it throws or rejects, the turn fails and this mount publishes nothing
   * for it. The receipt is frozen, so editing it is one way to throw. A receipt
   * says what this mount was about to deliver. It does not say that the turn
   * ran or that the agent's other mounts prepared.
   */
  readonly onPrepared?: (receipt: PreparedReceipt) => void | Promise<void>
} & (TakesNoInput<Input> extends true
  ? { readonly readInput?: never; readonly inputSchema?: never }
  : {
      readonly readInput: ReadInput<Input>
      readonly inputSchema: InputSchema<NoInfer<Input>>
    })

/**
 * `void` input, as an artifact built from a plugin without `configure` declares
 * it. `any` and `never` are not `void`: a plugin whose input type is either,
 * such as one whose declarations did not resolve, needs both options.
 */
type TakesNoInput<Input> = 0 extends 1 & Input
  ? false
  : [Input] extends [never]
    ? false
    : [Input] extends [void]
      ? true
      : false

/**
 * A mount after eve has bound it. Its parts were related to one another by the
 * mount's types and by {@link mount}'s validation.
 */
export interface BoundMount {
  readonly plugin: AgentPluginArtifactModule<never>
  readonly input?: {
    readonly read: (ctx: HookContext<'turn.started'>) => unknown
    readonly schema: InputSchema<unknown>
  }
  readonly onPrepared?: (receipt: PreparedReceipt) => void | Promise<void>
}

const MOUNT_KEYS = ['plugin', 'readInput', 'inputSchema', 'onPrepared']

const mount = {
  '~standard': {
    version: 1 as const,
    vendor: 'agent-plugins-eve',
    types: undefined as
      | { input: Record<string, unknown>; output: BoundMount }
      | undefined,
    validate(
      value: unknown,
    ): { value: BoundMount } | { issues: { message: string }[] } {
      const issues: { message: string }[] = []
      const config = isObject(value) ? value : {}
      const unknown = Object.keys(config).filter(
        (key) => !MOUNT_KEYS.includes(key),
      )
      if (unknown.length > 0)
        issues.push({ message: `unknown option ${unknown.join(', ')}` })

      const { plugin, readInput, inputSchema, onPrepared } = config
      const artifact = isObject(plugin) ? plugin.artifact : undefined
      if (
        !isObject(plugin) ||
        typeof plugin.prepare !== 'function' ||
        !isObject(artifact)
      )
        issues.push({
          message:
            'plugin must be a built Agent Plugin: import * as plugin from "<package>/artifact"',
        })
      else if (artifact.format !== AGENT_PLUGIN_ARTIFACT_FORMAT)
        issues.push({
          message: `plugin.artifact.format is ${JSON.stringify(artifact.format)}; this adapter delivers ${AGENT_PLUGIN_ARTIFACT_FORMAT}`,
        })
      else if (
        typeof artifact.name !== 'string' ||
        typeof artifact.packageDigest !== 'string' ||
        (artifact.version !== null && typeof artifact.version !== 'string')
      )
        issues.push({
          message:
            'plugin.artifact must state its name, version and packageDigest',
        })

      if (readInput !== undefined && typeof readInput !== 'function')
        issues.push({
          message: "readInput must be a function of the turn's context",
        })
      const standard = isObject(inputSchema)
        ? inputSchema['~standard']
        : undefined
      if (
        inputSchema !== undefined &&
        !(
          isObject(standard) &&
          standard.version === 1 &&
          typeof standard.vendor === 'string' &&
          typeof standard.validate === 'function'
        )
      )
        issues.push({
          message:
            'inputSchema must be a Standard Schema of version 1, such as a Zod schema: an object whose "~standard" property has version 1, a vendor name and a validate function',
        })
      if ((readInput === undefined) !== (inputSchema === undefined))
        issues.push({
          message:
            readInput === undefined
              ? 'inputSchema needs readInput: a plugin that takes input needs both, and a plugin that takes none accepts neither'
              : "readInput needs inputSchema, the schema the plugin's package publishes for its input, so that every input is checked before the plugin prepares from it",
        })
      if (onPrepared !== undefined && typeof onPrepared !== 'function')
        issues.push({ message: 'onPrepared must be a function' })
      if (issues.length > 0) return { issues }
      return {
        value: {
          plugin: plugin as unknown as BoundMount['plugin'],
          ...(readInput !== undefined && {
            input: {
              read: readInput as NonNullable<BoundMount['input']>['read'],
              schema: inputSchema as InputSchema<unknown>,
            },
          }),
          ...(onPrepared !== undefined && {
            onPrepared: onPrepared as NonNullable<BoundMount['onPrepared']>,
          }),
        },
      }
    },
  },
}

/**
 * The mount factory an agent calls in `agent/extensions/<name>.ts`.
 *
 * Its call signature is generic so that `readInput` and `inputSchema` are
 * checked against the plugin being mounted. `defineExtension` alone types the
 * call from the config schema, which cannot relate one field to another.
 */
export interface AgentPluginExtension {
  <Input>(mount: AgentPluginMount<Input>): MountedExtension
  readonly config: BoundMount
  readonly schema: typeof mount
}

const extension: AgentPluginExtension = defineExtension({ config: mount })
export default extension

function isObject(value: unknown): value is Record<string, unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') && value !== null
  )
}
