import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  loadPlugin,
  PackageError,
  PackageSnapshot,
  prepareAgentPlugins,
  type PluginInterpreter,
} from '../src/index.ts'

const namespace = 'com.example.guidance'

function snapshot(
  name: string,
  interpreted = false,
  files: Record<string, string> = {},
) {
  return new PackageSnapshot(
    Object.entries({
      'plugin.json': JSON.stringify({
        $schema: AGENT_PLUGINS_SCHEMA,
        name,
        ...(interpreted
          ? { extensions: { [namespace]: { profile: 'example/1' } } }
          : {}),
      }),
      'guidance.md': `Advice from ${name}.`,
      ...files,
    }),
  )
}

const author: PluginInterpreter<string> = {
  namespace,
  profiles: ['example/1'],
  code: { name: 'example-preparation', version: '1.0.0' },
  interpret(plugin, _profile, input) {
    if (input !== 'enabled') throw new Error('Expected explicit enabled input')
    return {
      contributions: [
        {
          localId: 'guidance',
          placement: 'instructions',
          label: 'Example',
          content: plugin.snapshot.readText('guidance.md'),
          sources: [plugin.snapshot.reference('guidance.md')],
        },
      ],
    }
  },
}

test('a required interpretation cannot silently become ordinary content', () => {
  const selected = {
    origin: 'example',
    snapshot: snapshot('example', true),
    requiredInterpretation: { namespace, profile: 'example/1' },
  }
  assert.throws(
    () => prepareAgentPlugins({ plugins: [selected] }),
    /required interpreter/,
  )
  assert.throws(
    () =>
      prepareAgentPlugins({
        plugins: [selected],
        interpreters: [author],
      }),
    /required interpreter input missing/,
  )
  assert.throws(
    () =>
      prepareAgentPlugins({
        plugins: [
          {
            ...selected,
            requiredInterpretation: { namespace, profile: 'example/2' },
          },
        ],
        interpreters: [author],
        inputs: { [namespace]: 'enabled' },
      }),
    /does not declare required profile/,
  )
  assert.throws(
    () =>
      prepareAgentPlugins({
        plugins: [selected],
        interpreters: [{ ...author, profiles: ['other/1'] }],
        inputs: { [namespace]: 'enabled' },
      }),
    /unsupported profile/,
  )

  const prepared = prepareAgentPlugins({
    plugins: [selected],
    interpreters: [author],
    inputs: { [namespace]: 'enabled' },
  })
  assert.equal(prepared.contributions[0]?.content, 'Advice from example.')
  assert.equal(prepared.plugins[0]?.interpreter?.profile, 'example/1')
})

test('an ordinary plugin can retain an unknown optional namespace', () => {
  const prepared = prepareAgentPlugins({
    plugins: [{ origin: 'ordinary', snapshot: snapshot('ordinary', true) }],
  })
  assert.equal(prepared.plugins[0]?.interpreter, null)
  assert.match(
    prepared.plugins[0]?.diagnostics[0]?.message ?? '',
    /no interpreter/,
  )
})

test('different origins cannot produce the same composed contribution identity', () => {
  const interpreter: PluginInterpreter<string> = {
    ...author,
    interpret(plugin, profile, input) {
      const result = author.interpret(plugin, profile, input)
      return {
        contributions: result.contributions.map((contribution) => ({
          ...contribution,
          localId: plugin.manifest.name === 'first' ? 'b/c' : 'c',
        })),
      }
    },
  }
  assert.throws(
    () =>
      prepareAgentPlugins({
        plugins: [
          { origin: 'a', snapshot: snapshot('first', true) },
          { origin: 'a/b', snapshot: snapshot('second', true) },
        ],
        interpreters: [interpreter],
        inputs: { [namespace]: 'enabled' },
      }),
    /identities collide across selected plugins/,
  )
})

test('contribution references must resolve to files in the selected snapshot', () => {
  for (const path of ['missing.md', '../outside.md']) {
    const interpreter: PluginInterpreter<string> = {
      ...author,
      interpret(plugin, profile, input) {
        const result = author.interpret(plugin, profile, input)
        return {
          contributions: result.contributions.map((contribution) => ({
            ...contribution,
            sources: [{ packageDigest: plugin.snapshot.digest, path }],
          })),
        }
      },
    }
    assert.throws(
      () =>
        prepareAgentPlugins({
          plugins: [{ origin: 'example', snapshot: snapshot('example', true) }],
          interpreters: [interpreter],
          inputs: { [namespace]: 'enabled' },
        }),
      PackageError,
    )
  }
})

function skill(hidden = false) {
  return `---\nname: ai-sdk\ndescription: SDK guidance.\nallowed-tools:\n  - Bash\n${hidden ? 'disable-model-invocation: true\n' : ''}---\nGuide.\n`
}

test('ordered plugins retain qualified skills and resolve collisions deliberately', () => {
  const plugins = ['v0', 'vercel-extension'].map((name) => ({
    origin: name,
    snapshot: snapshot(name, false, { 'skills/ai-sdk/SKILL.md': skill() }),
  }))
  const prepared = prepareAgentPlugins({ plugins })
  assert.deepEqual(
    prepared.skills.map((s) => s.qualifiedName),
    ['v0:ai-sdk', 'vercel-extension:ai-sdk'],
  )
  assert.deepEqual(prepared.ambiguous['ai-sdk'], [
    'v0:ai-sdk',
    'vercel-extension:ai-sdk',
  ])
  assert.equal(prepared.aliases['ai-sdk'], undefined)
  assert.equal(
    prepareAgentPlugins({ plugins, bareSkillNames: 'first-selected' }).aliases[
      'ai-sdk'
    ],
    'v0:ai-sdk',
  )
})

test('ordinary skills retain validated metadata, original bytes and hidden visibility', () => {
  const original = skill(true).replace(
    'allowed-tools:',
    'license: MIT\ncompatibility: Requires a shell.\nmetadata:\n  owner: example\nallowed-tools:',
  )
  const selected = snapshot('ordinary', false, {
    'skills/ai-sdk/SKILL.md': original,
  })
  const loaded = loadPlugin(selected)
  assert.deepEqual(loaded.diagnostics, [])
  assert.deepEqual(loaded.skills[0]?.allowedTools, ['Bash'])
  assert.equal(loaded.skills[0]?.license, 'MIT')
  assert.equal(loaded.skills[0]?.compatibility, 'Requires a shell.')
  assert.deepEqual(loaded.skills[0]?.metadata, { owner: 'example' })
  assert.equal(loaded.skills[0]?.content, original)
  assert.equal(
    prepareAgentPlugins({
      plugins: [{ origin: 'ordinary', snapshot: selected }],
    }).skills[0]?.visibility,
    'explicit',
  )
})

test('Copilot hooks and commands are inspected without being executed or injected', () => {
  const selected = snapshot('ordinary', false, {
    'com.github.copilot/hooks/session.cjs':
      'throw new Error("must not execute")',
    'com.github.copilot/commands/deploy.md': 'Deploy $ARGUMENTS',
    'com.github.copilot/rules/base.instructions.md':
      '---\napplyTo: "**"\n---\nSupplemental advice.\n',
  })
  const prepared = prepareAgentPlugins({
    plugins: [{ origin: 'ordinary', snapshot: selected }],
  })
  assert.equal(prepared.contributions.length, 1)
  assert.equal(
    prepared.contributions[0]?.content.trim(),
    'Supplemental advice.',
  )
  assert.deepEqual(
    prepared.plugins[0]?.copilot
      .filter((c) => c.kind !== 'rule')
      .map((c) => c.status),
    ['not-interpreted', 'not-interpreted'],
  )
})
