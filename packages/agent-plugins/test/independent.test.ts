import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  contentDigest,
  loadCopilotRules,
  loadPlugin,
  PackageSnapshot,
  resolvePackagePath,
} from '../src/index.ts'
import { capturePackageDirectory } from '../src/node.ts'

// An independently authored plugin with no v0 extension. Nothing in the
// package knows its names; it is loaded by content alone.
const fixture = new URL('./fixtures/harbor-almanac/', import.meta.url)
const snapshot = await capturePackageDirectory(fixture.pathname)
const notesPath = 'skills/tide-tables/references/harbor-notes.md'

function replace(path: string, content: string): PackageSnapshot {
  const entries = new Map(
    snapshot.files.map((file) => [file.path, snapshot.read(file.path)]),
  )
  entries.set(path, new TextEncoder().encode(content))
  return new PackageSnapshot(entries)
}

test('an unfamiliar skill, rule and binary reference load by content alone', async () => {
  const plugin = loadPlugin(snapshot)
  assert.deepEqual(plugin.diagnostics, [])
  assert.equal(plugin.manifest.name, 'harbor-almanac')
  assert.deepEqual(plugin.manifest.extensions, {})

  const [skill, ...others] = plugin.skills
  assert.equal(others.length, 0)
  assert.equal(skill?.name, 'tide-tables')
  assert.equal(skill.directory, 'skills/tide-tables')
  assert.equal(skill.content, snapshot.readText('skills/tide-tables/SKILL.md'))
  assert.equal(skill.sha256, contentDigest(skill.content))
  assert.deepEqual(skill.file, {
    packageDigest: snapshot.digest,
    path: 'skills/tide-tables/SKILL.md',
  })

  const chart = snapshot.reference(
    resolvePackagePath(skill.directory, 'references/chart.bin'),
  )
  assert.deepEqual(
    snapshot.dereference(chart),
    new Uint8Array(
      await readFile(
        new URL('skills/tide-tables/references/chart.bin', fixture),
      ),
    ),
  )

  assert.deepEqual(
    loadCopilotRules(plugin).map(({ path, content }) => ({ path, content })),
    [
      {
        path: 'com.github.copilot/rules/units.instructions.md',
        content:
          'Give every height in metres and every time in local harbor time.\n',
      },
    ],
  )
})

test('a skills-only package loads without any extension or rule directory', () => {
  const plugin = loadPlugin(
    new PackageSnapshot([
      [
        'plugin.json',
        JSON.stringify({ $schema: AGENT_PLUGINS_SCHEMA, name: 'skills-only' }),
      ],
      [
        'skills/knots/SKILL.md',
        '---\nname: knots\ndescription: Choose a knot for a load.\n---\nUse a bowline.\n',
      ],
    ]),
  )
  assert.deepEqual(plugin.diagnostics, [])
  assert.deepEqual(plugin.manifest.extensions, {})
  assert.deepEqual(
    plugin.skills.map((skill) => skill.name),
    ['knots'],
  )
  assert.deepEqual(loadCopilotRules(plugin), [])
})

test('a reference-only update changes package identity but not skill or rule identity', () => {
  const changed = replace(notesPath, '# Harbor notes\n\nSlack water moved.\n')
  const before = loadPlugin(snapshot)
  const after = loadPlugin(changed)

  assert.notEqual(changed.digest, snapshot.digest)
  assert.deepEqual(
    changed.files.filter(
      (file, index) =>
        JSON.stringify(file) !== JSON.stringify(snapshot.files[index]),
    ),
    [changed.files.find((file) => file.path === notesPath)],
  )
  assert.equal(after.skills[0]?.sha256, before.skills[0]?.sha256)
  assert.equal(after.skills[0]?.content, before.skills[0]?.content)
  assert.deepEqual(loadCopilotRules(after), loadCopilotRules(before))
  assert.notDeepEqual(after.skills[0]?.file, before.skills[0]?.file)

  const oldReference = snapshot.reference(notesPath)
  assert.throws(
    () => changed.dereference(oldReference),
    /different package snapshot/,
  )
  assert.match(
    new TextDecoder().decode(snapshot.dereference(oldReference)),
    /twenty minutes/,
  )
})

test('relative references resolve inside the package or are rejected', () => {
  assert.equal(
    resolvePackagePath('skills/tide-tables', './references/../SKILL.md'),
    'skills/tide-tables/SKILL.md',
  )
  assert.equal(
    resolvePackagePath('.', 'skills/tide-tables/SKILL.md'),
    'skills/tide-tables/SKILL.md',
  )
  for (const reference of [
    '',
    '../../../outside.md',
    '/etc/passwd',
    'references\\chart.bin',
    'c:/chart.bin',
    'file:chart.bin',
    'chart\0.bin',
    'references/',
  ])
    assert.throws(
      () => resolvePackagePath('skills/tide-tables', reference),
      (error: Error) => error.name === 'PackageError',
      JSON.stringify(reference),
    )
})
