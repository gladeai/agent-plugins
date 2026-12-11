import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  loadPlugin,
  PackageSnapshot,
} from '../src/index.ts'

const manifest = { $schema: AGENT_PLUGINS_SCHEMA, name: 'example' }
const validSkill =
  '---\nname: example\ndescription: A useful example.\n---\nRead references/guide.md.\n'
function load(
  overrides: Record<string, unknown> = {},
  files: Array<[string, string]> = [],
) {
  return loadPlugin(
    new PackageSnapshot([
      ['plugin.json', JSON.stringify({ ...manifest, ...overrides })],
      ['skills/example/SKILL.md', validSkill],
      ...files,
    ]),
  )
}

test('unknown manifest fields are diagnosed and unknown extensions are left uninterpreted', () => {
  const result = load({ typo: true, extensions: { 'org.example.future': 42 } })
  assert.equal(result.skills.length, 1)
  assert.equal(result.diagnostics.length, 1)
  assert.equal(result.diagnostics[0]?.path, 'plugin.json.typo')
  assert.equal(result.manifest.extensions['org.example.future'], 42)
  assert.ok(!('typo' in result.manifest))
})

test('a malformed extensions field does not prevent core skill discovery', () => {
  for (const extensions of [null, [], 42, 'invalid']) {
    const result = load({ extensions })
    assert.equal(result.skills.length, 1)
    assert.equal(result.diagnostics[0]?.path, 'plugin.json.extensions')
  }
})

test('invalid core manifest fields reject the plugin', () => {
  for (const fields of [
    { $schema: 'future' },
    { name: '' },
    { name: 'UPPER' },
    { name: 'a--b' },
    { name: 'a..b' },
    { version: 1 },
    { author: { unexpected: 'field' } },
    { keywords: ['valid', false] },
  ])
    assert.throws(() => load(fields))
  assert.throws(() => loadPlugin(new PackageSnapshot([])), /absent/)
  assert.throws(
    () => loadPlugin(new PackageSnapshot([['plugin.json', '{']])),
    /invalid JSON/,
  )
  assert.equal(load({ version: 'not-semver' }).manifest.version, 'not-semver')
})

test('skill discovery skips invalid siblings and ignores nested skills', () => {
  const result = load({}, [
    ['skills/broken/SKILL.md', 'No frontmatter'],
    ['skills/nested/deeper/SKILL.md', 'No frontmatter'],
    ['skills/example/references/guide.md', 'Supporting guide'],
    ['org.example.future/anything', 'Unknown extension'],
  ])
  assert.equal(result.skills.length, 1)
  assert.equal(result.diagnostics.length, 1)
  assert.equal(result.diagnostics[0]?.path, 'skills/broken/SKILL.md')
  assert.equal(result.skills[0]?.content, validSkill)
})

test('a file at the skills location produces a component diagnostic', () => {
  const result = loadPlugin(
    new PackageSnapshot([
      ['plugin.json', JSON.stringify(manifest)],
      ['skills', 'wrong kind'],
    ]),
  )
  assert.deepEqual(result.skills, [])
  assert.equal(result.diagnostics[0]?.path, 'skills')
})
