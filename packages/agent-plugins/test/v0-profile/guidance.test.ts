import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { loadPlugin, PackageSnapshot } from '../../src/index.ts'
import { capturePackageDirectory } from '../../src/node.ts'
import { interpretV0Guidance, type RootObservation } from './profile.ts'

const snapshot = await capturePackageDirectory(
  fileURLToPath(new URL('./fixtures/v0-guidance', import.meta.url)),
)
const plugin = loadPlugin(snapshot)
const guidance = interpretV0Guidance(plugin, 'built-in-v0')
const expected = JSON.parse(
  await readFile(
    new URL('./fixtures/expected-contributions.json', import.meta.url),
    'utf8',
  ),
)
const rulePath = 'com.github.copilot/rules/coding-experiments.instructions.md'
const guidePath = 'skills/ai-sdk/references/migration-guide-7-0.mdx'
const templatePath = 'com.vercel.v0/repository-instructions.md'

function replace(files: Record<string, string>): PackageSnapshot {
  const entries = new Map(
    snapshot.files.map((file) => [file.path, snapshot.read(file.path)]),
  )
  for (const [path, content] of Object.entries(files))
    entries.set(path, new TextEncoder().encode(content))
  return new PackageSnapshot(entries)
}

function withManifest(
  change: (manifest: Record<string, any>) => void,
): PackageSnapshot {
  const manifest = JSON.parse(snapshot.readText('plugin.json'))
  change(manifest)
  return replace({ 'plugin.json': JSON.stringify(manifest) })
}

test('the package supplies the extracted rules, repository framing and full skill', () => {
  const prepared = guidance.prepare(expected.repositoryInstructions.observation)
  assert.equal(prepared.rules.length, 1)
  assert.equal(prepared.rules[0]?.content, expected.unconditionalRules[0].body)
  assert.equal(
    prepared.repository?.content,
    expected.repositoryInstructions.body,
  )
  assert.equal(
    prepared.skills[0]?.content,
    snapshot.readText('skills/ai-sdk/SKILL.md'),
  )
  assert.equal(prepared.skills[0]?.name, 'ai-sdk')
  assert.deepEqual(plugin.diagnostics, [])
  assert.equal(snapshot.files.length, 6)
  const ref = guidance.skillFile('ai-sdk', 'references/migration-guide-7-0.mdx')
  assert.equal(ref.path, guidePath)
  assert.deepEqual(snapshot.dereference(ref), snapshot.read(guidePath))
})

test('repository observations preserve omission, line limits, CRLF and literal substitution', () => {
  for (const observation of [
    { kind: 'absent', repository: 'repo' },
    { kind: 'present', repository: 'repo', text: ' \n\t ' },
  ] as const) {
    const result = guidance.prepare(observation)
    assert.equal(result.repository, null)
    assert.equal(result.rules.length, 1)
  }
  for (const count of [200, 201]) {
    const input = Array.from({ length: count }, (_, i) => `line ${i + 1}`).join(
      '\n',
    )
    const body = guidance.prepare({
      kind: 'present',
      repository: 'repo',
      text: input,
    }).repository!.content
    assert.ok(body.includes('line 200'))
    assert.ok(!body.includes('line 201'))
    assert.equal(body.includes('[Truncated root AGENTS.md'), count === 201)
  }
  const text = "Keep {{content}} and $& and $` and $' literal.\r\nSecond line."
  const result = guidance.prepare({
    kind: 'present',
    repository: 'repo',
    text: `  ${text}  `,
  })
  assert.ok(
    result.repository!.content.includes(
      `<root-agents-md>\n${text}\n</root-agents-md>`,
    ),
  )
})

test('a supporting-file update changes package identity without changing skill or rule identity', () => {
  const changed = replace({ [guidePath]: 'Updated guide' })
  const next = interpretV0Guidance(loadPlugin(changed), 'built-in-v0')
  const observation = { kind: 'absent', repository: 'repo' } as const
  const before = guidance.prepare(observation)
  const after = next.prepare(observation)
  assert.notEqual(before.packageDigest, after.packageDigest)
  assert.equal(before.skills[0]?.sha256, after.skills[0]?.sha256)
  assert.deepEqual(before.rules, after.rules)
  const oldReference = guidance.skillFile(
    'ai-sdk',
    'references/migration-guide-7-0.mdx',
  )
  assert.throws(
    () => changed.dereference(oldReference),
    /different package snapshot/,
  )
  assert.equal(
    new TextDecoder().decode(snapshot.dereference(oldReference)),
    snapshot.readText(guidePath),
  )
})

test('another unconditional rule is discovered without a registration change', () => {
  const next = interpretV0Guidance(
    loadPlugin(
      replace({
        'com.github.copilot/rules/another.instructions.md':
          '---\napplyTo: "**"\n---\nAnother rule.\n',
      }),
    ),
    'built-in-v0',
  )
  const rules = next.prepare({ kind: 'absent', repository: 'repo' }).rules
  assert.equal(rules.length, 2)
  assert.equal(rules[0]?.content, 'Another rule.\n')
  assert.equal(rules[1]?.identity.location, rulePath)
})

test('profile rejection leaves previously selected guidance usable', () => {
  const invalid = [
    withManifest((m) => {
      delete m.extensions['com.vercel.v0']
    }),
    withManifest((m) => {
      m.extensions['com.vercel.v0'].profile = 'future/2'
    }),
    withManifest((m) => {
      m.extensions['com.vercel.v0'].repositoryInstructions.template =
        './../outside.md'
    }),
    withManifest((m) => {
      m.extensions['com.github.copilot'] = null
    }),
    withManifest((m) => {
      m.extensions['com.github.copilot'] = { rules: ['./different'] }
    }),
    replace({ [rulePath]: '---\napplyTo: "*.ts"\n---\nConditional rule' }),
    replace({
      [rulePath]: '---\napplyTo: "**"\napplyTo: "**"\n---\nDuplicate key',
    }),
    replace({ [templatePath]: '{{content}} {{content}}' }),
    replace({ [templatePath]: 'No marker' }),
    replace({ 'skills/ai-sdk/SKILL.md': 'Missing frontmatter' }),
    replace({ 'com.github.copilot/agents/agent.md': 'Unsupported agent' }),
  ]
  for (const candidate of invalid) {
    assert.throws(() =>
      interpretV0Guidance(loadPlugin(candidate), 'built-in-v0'),
    )
    assert.equal(
      guidance.prepare({ kind: 'absent', repository: 'repo' }).rules.length,
      1,
    )
  }
})

test('prepared data is immutable and does not retain a mutable observation', () => {
  const observation = {
    kind: 'present',
    repository: 'repo',
    text: 'First',
  } as const
  const result = guidance.prepare(observation)
  assert.notEqual(result.observation, observation)
  assert.ok(Object.isFrozen(result.observation))
  assert.ok(Object.isFrozen(result.rules[0]?.identity))
  assert.throws(() => {
    ;(result.rules as unknown[]).push({})
  }, TypeError)
  assert.throws(() =>
    guidance.prepare({
      kind: 'error',
      repository: 'repo',
    } as unknown as RootObservation),
  )
  assert.throws(() => guidance.prepare({ kind: 'absent', repository: '' }))
  assert.throws(() => guidance.skillFile('missing', 'guide.md'))
  assert.throws(() => guidance.skillFile('ai-sdk', '../../../outside.md'))
})
