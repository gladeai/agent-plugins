import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { AgentPlugin } from './authoring.ts'
import {
  isOperation,
  requireUnreserved,
  type AnyOperation,
  type Requirement,
  type Requirements,
} from './operation.ts'
import {
  constructWork,
  isRequest,
  isWorkDefinition,
  type WorkDefinition,
  type WorkRequest,
} from './work.ts'

/**
 * A work entry a feature can declare with `feature.use(...)`: a `WorkDefinition`
 * created by `defineWork` or a `WorkRequest` created by `defineRequest`.
 */
export type AnyWorkRequest =
  | WorkDefinition
  // oxlint-disable-next-line typescript/no-explicit-any
  | WorkRequest<StandardSchemaV1<any, any>, StandardSchemaV1<any, any>>

/** A static reference to a capability declared inside `defineFeature`. */
export interface FeatureCapabilityRef<Entry = unknown> {
  readonly entry: Entry
  readonly requirements: Requirements
}

/** Whether a declared capability is offered to the model and under what tool name. */
export interface OfferedCapability {
  readonly available: boolean
  readonly toolName?: string | undefined
}

/** A guidance plugin paired with its configuration callback inside a feature. */
export interface FeatureGuidanceBinding<Config = unknown> {
  readonly plugin: AgentPlugin<never> | { readonly configure?: unknown }
  configure(context: {
    offered(ref: FeatureCapabilityRef<unknown>): OfferedCapability
  }): Config
}

/** Static builder handed to the `defineFeature` callback. */
export interface FeatureBuilder {
  use<Entry extends AnyOperation | AnyWorkRequest>(
    entry: Entry,
  ): FeatureCapabilityRef<Entry>
  guidance<Config = unknown>(
    plugin: AgentPlugin<never> | { readonly configure?: unknown },
    configure: (context: {
      offered(ref: FeatureCapabilityRef<unknown>): OfferedCapability
    }) => Config,
  ): void
}

/** A statically declared feature: its name, boundary needs, capabilities, guidance, and public exports. */
export interface AgentFeature<
  Needs extends Requirements = Requirements,
  Exports = Record<string, unknown>,
> {
  readonly name: string
  readonly needs: Needs
  readonly exports: Exports
  readonly capabilities: readonly FeatureCapabilityRef<
    AnyOperation | AnyWorkRequest
  >[]
  readonly guidances: readonly FeatureGuidanceBinding[]
}

const CLOSED =
  'A feature declares its capabilities and guidance only inside defineFeature.'

/**
 * Declare a portable feature statically: its boundary `needs` (such as
 * `{ app: App }`), the operations/work it uses (`feature.use`), and how its
 * guidance reflects what the host actually offers (`feature.guidance`).
 *
 * Constructing a feature performs no service calls, acquires no credentials,
 * and registers no runtime tools.
 */
export function defineFeature<
  const Needs extends Requirements = Record<never, never>,
  Exports = Record<string, unknown>,
>(
  descriptor: { readonly name: string; readonly needs?: Needs | undefined },
  define: (feature: FeatureBuilder) => Exports,
): AgentFeature<Needs, Exports> {
  if (typeof descriptor.name !== 'string' || !descriptor.name.trim()) {
    throw new TypeError('A feature requires a non-empty name.')
  }

  const needs = (descriptor.needs ?? {}) as Needs
  requireUnreserved({ name: descriptor.name, requires: needs }, 'feature')

  const capabilities: FeatureCapabilityRef<AnyOperation | AnyWorkRequest>[] = []
  const guidances: FeatureGuidanceBinding[] = []
  let defining = true

  const builder: FeatureBuilder = {
    use<Entry extends AnyOperation | AnyWorkRequest>(
      entry: Entry,
    ): FeatureCapabilityRef<Entry> {
      if (!defining) throw new TypeError(CLOSED)

      const requirements = requirementsOf(entry)
      const ref: FeatureCapabilityRef<Entry> = Object.freeze({
        entry,
        requirements,
      })
      capabilities.push(ref)

      return ref
    },

    guidance<Config = unknown>(
      plugin: AgentPlugin<never> | { readonly configure?: unknown },
      configure: (context: {
        offered(ref: FeatureCapabilityRef<unknown>): OfferedCapability
      }) => Config,
    ): void {
      if (!defining) throw new TypeError(CLOSED)
      if (typeof configure !== 'function') {
        throw new TypeError(
          'feature.guidance requires a configuration function.',
        )
      }

      guidances.push(Object.freeze({ plugin, configure }))
    },
  }

  let exports: Exports
  try {
    exports = define(builder)
  } finally {
    defining = false
  }

  return Object.freeze({
    name: descriptor.name,
    needs: Object.freeze({ ...needs }),
    exports,
    capabilities: Object.freeze([...capabilities]),
    guidances: Object.freeze([...guidances]),
  })
}

function requirementsOf(entry: AnyOperation | AnyWorkRequest): Requirements {
  if (isOperation(entry)) {
    return Object.freeze({ ...entry.requires })
  }

  if (isWorkDefinition(entry)) {
    const plan = constructWork(entry)
    const collected: Record<string, Requirement<unknown>> = {}

    const addAll = (stepName: string, source: Requirements) => {
      for (const [key, requirement] of Object.entries(source)) {
        const existing = collected[key]
        if (existing === undefined) {
          collected[key] = requirement
          continue
        }
        if (existing === requirement) continue

        let candidate = `${stepName}.${key}`
        let index = 1
        while (candidate in collected && collected[candidate] !== requirement) {
          index += 1
          candidate = `${stepName}.${key}#${index}`
        }
        collected[candidate] = requirement
      }
    }

    for (const planned of plan.steps) {
      if (planned.kind === 'observation') {
        addAll(planned.name, planned.step.requires)
      } else if (planned.kind === 'act') {
        addAll(planned.name, planned.step.observe.requires)
      }
    }

    return Object.freeze(collected)
  }

  if (isRequest(entry)) {
    return Object.freeze({})
  }

  throw new TypeError(
    'feature.use expects an operation, work definition, or work request.',
  )
}
