import type { Requirement } from './operation.ts'

/**
 * The app a call is for, as a step may require a part of it.
 *
 * A step names the one part it uses, and a host that cannot supply that part
 * does not offer a request whose steps need it. Only the linked project is
 * declared so far. Which app is the host's to say: a call is bound to one
 * app, and a package neither chooses it nor sees how it was resolved.
 */

/** The provider a host must have for anything a step requires of the call's app. */
export const APP_PROVIDER = 'app'

/** The app a call acts on, as the readable identities its host resolved itself. */
export interface AppTarget {
  readonly teamId: string
  readonly projectId: string
}

/** What a step that requires `App.project` receives: the project the call's app is linked to. */
export interface AppProject {
  readonly target: AppTarget
}

/** One part of the call's app. `capability` names the part. */
export interface AppRequirement<Handle> extends Requirement<Handle> {
  readonly provider: typeof APP_PROVIDER
  readonly capability: 'project'
}

const project: AppRequirement<AppProject> = {
  provider: APP_PROVIDER,
  capability: 'project',
}

/** The parts of the call's app a step can require. */
export const App: {
  /** Which project the app is linked to. It grants no read of that project: a Kit connection does. */
  readonly project: AppRequirement<AppProject>
} = Object.freeze({ project: Object.freeze(project) })

export function isAppProject(
  requirement: Requirement<unknown>,
): requirement is AppRequirement<AppProject> {
  const { capability } = requirement as Partial<AppRequirement<AppProject>>

  return requirement.provider === APP_PROVIDER && capability === 'project'
}
