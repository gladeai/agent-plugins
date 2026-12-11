import type { Requirements } from '../operation.ts'
import type { AnyObservation, WorkPlan } from '../work.ts'
import { isKitAction, type AnyKitAction } from './action.ts'
import {
  isKitConnection,
  type KitConnection,
  type KitServiceAccess,
} from './connection.ts'

/**
 * What declared work uses of Kit, read from the declarations themselves.
 *
 * A request can need what its work's declared steps require: each
 * observation's own connections, and for each Kit action the connections of
 * the observation it names and the one capability it sends. Nothing is
 * added for another request of the same package.
 *
 * This is for telling the person what will be asked of Kit, and for asking
 * where a service stands. It binds nothing. A host binds each observation
 * to that observation's own connections, so a capability listed here for
 * one step is not thereby available to another.
 */

/** The Kit connections one observation requires. */
export function kitReadsOf(
  observation: AnyObservation,
): readonly KitConnection[] {
  return Object.values(observation.requires as Requirements).filter(
    isKitConnection,
  )
}

/**
 * The capability an action sends, as access the person is asked for. It is
 * not a connection, so nothing that binds reads can be handed it. It is
 * named to the person as the action's observation names that service.
 */
export function kitSendOf(action: AnyKitAction): KitServiceAccess {
  const { service, capability } = action
  const read = kitReadsOf(action.observe).find(
    (connection) => connection.service === service,
  )

  return {
    service,
    label: read?.label ?? service,
    purpose: read?.purpose,
    access: [{ service, capability }],
  }
}

/**
 * Everything these declarations use of Kit: for a constructed work, what
 * its request can need, and for an observation offered by itself, what that
 * observation requires. A connection several steps share is listed once.
 */
export function kitAccessOf(
  ...declared: readonly (WorkPlan | AnyObservation)[]
): readonly KitServiceAccess[] {
  const access = new Set<KitServiceAccess>()
  const sends = new Set<AnyKitAction>()

  const reads = (observation: AnyObservation): void => {
    for (const connection of kitReadsOf(observation)) access.add(connection)
  }

  for (const each of declared) {
    if (!('steps' in each)) {
      reads(each)
      continue
    }

    for (const planned of each.steps) {
      if (planned.kind === 'observation') reads(planned.step)
      if (planned.kind !== 'act') continue

      reads(planned.step.observe)
      if (isKitAction(planned.step)) sends.add(planned.step)
    }
  }

  return [...access, ...[...sends].map(kitSendOf)]
}
