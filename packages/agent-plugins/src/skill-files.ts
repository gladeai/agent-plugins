import type { PreparedSelection, PreparedSkill } from './selection.ts'
import {
  contentDigest,
  type PackageFileReference,
  type PackageSnapshot,
} from './snapshot.ts'
import { PackageError } from './validation.ts'

/** One runtime file and its canonical source within the selected package. */
export interface PreparedSkillFile {
  /** Package-relative path; the host chooses the destination root. */
  readonly path: string
  /** Owned bytes. Mutating them cannot change the snapshot or another call. */
  readonly content: Uint8Array
  /** Hash of the delivered bytes, including any prepared entrypoint change. */
  readonly sha256: string
  /** Canonical source; a projected entrypoint can have different runtime bytes. */
  readonly source: PackageFileReference
}

/**
 * Enumerate one prepared skill's entrypoint and complete supporting subtree.
 * Pass the actual skill object from `prepared.skills` and its selected snapshot.
 * The entrypoint uses prepared content; every supporting file uses the retained
 * snapshot. Paths stay package-relative and sorted, including nested SKILL.md
 * files as supporting data, without discovering or executing more components.
 *
 * Rejects mismatched selection, snapshot, entrypoint or content hashes. Returns
 * fresh byte arrays; it never reads installed files or writes a delivery tree.
 * The host owns visibility, destination, permissions and lifetime. Resources
 * outside this skill's directory are not included or inferred from references.
 */
export function preparedSkillFiles(
  prepared: PreparedSelection,
  snapshot: PackageSnapshot,
  skill: PreparedSkill,
): readonly PreparedSkillFile[] {
  requireSelectedSkill(prepared, snapshot, skill)

  const prefix = `${skill.skill.directory}/`
  return Object.freeze(
    snapshot.files
      .filter((file) => file.path.startsWith(prefix))
      .map(({ path }) => {
        const content =
          path === skill.skill.file.path
            ? new TextEncoder().encode(skill.content)
            : snapshot.read(path)
        return Object.freeze({
          path,
          content,
          sha256: contentDigest(content),
          source: Object.freeze(snapshot.reference(path)),
        })
      }),
  )
}

function requireSelectedSkill(
  prepared: PreparedSelection,
  snapshot: PackageSnapshot,
  skill: PreparedSkill,
): void {
  if (!prepared.skills.includes(skill))
    throw new PackageError(
      skill.qualifiedName,
      'skill is not a member of this prepared selection',
    )
  const plugin = prepared.plugins.find((item) => item.origin === skill.origin)
  if (!plugin || plugin.packageDigest !== snapshot.digest)
    throw new PackageError(
      skill.qualifiedName,
      'selected package does not match the supplied snapshot',
    )
  const directory = `skills/${skill.name}`
  if (
    skill.qualifiedName !== `${plugin.name}:${skill.name}` ||
    skill.skill.name !== skill.name ||
    skill.skill.directory !== directory ||
    skill.skill.file.path !== `${directory}/SKILL.md`
  )
    throw new PackageError(
      skill.qualifiedName,
      'prepared skill identity and canonical entrypoint do not agree',
    )
  const original = snapshot.dereference(skill.skill.file)
  if (
    contentDigest(original) !== skill.skill.sha256 ||
    contentDigest(skill.skill.content) !== skill.skill.sha256 ||
    contentDigest(skill.content) !== skill.sha256
  )
    throw new PackageError(
      skill.qualifiedName,
      'prepared or canonical skill content does not match its hash',
    )
}
