// Provenance: the draft `guidance-example/1` v0 profile, kept here as
// private test material and not part of the published package. It shows that
// the profile composes from public operations. The generic JSON validation
// helpers are package internals that a v0-owned copy would supply itself.
import {
  contentDigest,
  loadCopilotRules,
  PackageError,
  resolvePackagePath,
  type LoadedPlugin,
  type PackageDigest,
  type PackageFileReference,
  type PackageSnapshot,
  type PluginSkill,
} from '../../src/index.ts'
import { exactKeys, freeze, mapping, text } from '../../src/validation.ts'

export const GUIDANCE_PROFILE = 'guidance-example/1'
export type RootObservation =
  | { readonly kind: 'absent'; readonly repository: string }
  | {
      readonly kind: 'present'
      readonly repository: string
      readonly text: string
    }
/** Stable across package updates; origin is selected by the host. */
export interface ContributionIdentity {
  readonly origin: string
  readonly kind: 'rule' | 'repository'
  readonly location: string
}
export interface InstructionContribution {
  readonly identity: ContributionIdentity
  readonly content: string
  readonly sha256: string
}
export interface PreparedGuidance {
  readonly profile: typeof GUIDANCE_PROFILE
  readonly packageDigest: PackageDigest
  readonly origin: string
  readonly observation: RootObservation
  readonly rules: readonly InstructionContribution[]
  readonly repository: InstructionContribution | null
  readonly skills: readonly PluginSkill[]
}
export interface GuidancePackage {
  readonly profile: typeof GUIDANCE_PROFILE
  readonly packageDigest: PackageDigest
  prepare(observation: RootObservation): PreparedGuidance
  skillFile(name: string, relativePath: string): PackageFileReference
}

function readRepositoryPolicy(snapshot: PackageSnapshot, value: unknown) {
  const policy = mapping(value, 'repositoryInstructions')
  exactKeys(
    policy,
    ['source', 'template', 'maxLines', 'truncationMarker'],
    [],
    'repositoryInstructions',
  )
  if (policy.source !== 'workspace-root-agents')
    throw new PackageError(
      'repositoryInstructions.source',
      'unsupported observation source',
    )
  const templateReference = text(
    policy.template,
    'repositoryInstructions.template',
  )
  if (!templateReference.startsWith('./'))
    throw new PackageError(
      'repositoryInstructions.template',
      'path must begin with ./',
    )
  const templatePath = resolvePackagePath('.', templateReference)
  const template = snapshot.readText(templatePath)
  if (template.split('{{content}}').length !== 2)
    throw new PackageError(
      templatePath,
      'expected exactly one {{content}} marker',
    )
  const maxLines = policy.maxLines
  if (
    typeof maxLines !== 'number' ||
    !Number.isInteger(maxLines) ||
    maxLines <= 0
  )
    throw new PackageError(
      'repositoryInstructions.maxLines',
      'expected a positive integer',
    )
  const marker = text(
    policy.truncationMarker,
    'repositoryInstructions.truncationMarker',
  )
  if (!marker)
    throw new PackageError(
      'repositoryInstructions.truncationMarker',
      'expected nonempty text',
    )
  return { template, maxLines, marker }
}

/** Validate the required profile before the host changes its selected guidance. */
export function interpretV0Guidance(
  plugin: LoadedPlugin,
  origin: string,
): GuidancePackage {
  if (!origin.trim())
    throw new PackageError('origin', 'selected package origin must be nonempty')
  const snapshot = plugin.snapshot
  const extension = mapping(
    plugin.manifest.extensions['com.vercel.v0'],
    'extensions.com.vercel.v0',
  )
  exactKeys(
    extension,
    ['profile', 'repositoryInstructions'],
    [],
    'extensions.com.vercel.v0',
  )
  if (extension.profile !== GUIDANCE_PROFILE)
    throw new PackageError('profile', 'unsupported guidance profile')
  const copilot = plugin.manifest.extensions['com.github.copilot']
  if (copilot !== undefined)
    exactKeys(
      mapping(copilot, 'extensions.com.github.copilot'),
      [],
      [],
      'extensions.com.github.copilot',
    )
  const { template, maxLines, marker } = readRepositoryPolicy(
    snapshot,
    extension.repositoryInstructions,
  )
  // Portable loading can skip a broken skill. A host requiring this profile
  // must explicitly resolve that omission before adopting the contribution.
  const failedSkill = plugin.diagnostics.find(
    (d) => d.path === 'skills' || d.path.startsWith('skills/'),
  )
  if (failedSkill) throw new PackageError(failedSkill.path, failedSkill.message)
  const rules: readonly InstructionContribution[] = loadCopilotRules(
    plugin,
  ).map((rule) =>
    freeze({
      identity: { origin, kind: 'rule' as const, location: rule.path },
      content: rule.content,
      sha256: rule.sha256,
    }),
  )
  return Object.freeze({
    profile: GUIDANCE_PROFILE,
    packageDigest: snapshot.digest,
    prepare(observation: RootObservation): PreparedGuidance {
      if (
        !observation ||
        (observation.kind !== 'absent' && observation.kind !== 'present')
      )
        throw new PackageError(
          'observation',
          'expected confirmed absence or a successful read',
        )
      if (
        typeof observation.repository !== 'string' ||
        !observation.repository.trim()
      )
        throw new PackageError(
          'observation.repository',
          'expected the selected repository identity',
        )
      let repository: InstructionContribution | null = null
      let recorded: RootObservation
      if (observation.kind === 'present') {
        const input = text(observation.text, 'observation.text')
        recorded = {
          kind: 'present',
          repository: observation.repository,
          text: input,
        }
        const trimmed = input.trim()
        if (trimmed) {
          const lines = trimmed.split('\n')
          let body = trimmed
          if (lines.length > maxLines)
            body = lines.slice(0, maxLines).join('\n') + '\n\n' + marker
          const content = template.replace('{{content}}', () => body)
          repository = {
            identity: {
              origin,
              kind: 'repository',
              location: 'extensions.com.vercel.v0.repositoryInstructions',
            },
            content,
            sha256: contentDigest(content),
          }
        }
      } else recorded = { kind: 'absent', repository: observation.repository }
      return freeze({
        profile: GUIDANCE_PROFILE,
        packageDigest: snapshot.digest,
        origin,
        observation: recorded,
        rules,
        repository,
        skills: plugin.skills,
      })
    },
    skillFile(name: string, relativePath: string): PackageFileReference {
      const skill = plugin.skills.find((skill) => skill.name === name)
      if (!skill)
        throw new PackageError(name, 'skill is not in the selected package')
      return snapshot.reference(
        resolvePackagePath(skill.directory, relativePath),
      )
    },
  })
}
