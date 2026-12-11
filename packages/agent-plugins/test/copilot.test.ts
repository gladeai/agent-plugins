import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_PLUGINS_SCHEMA,
  loadCopilotRules,
  loadPlugin,
  PackageSnapshot,
} from '../src/index.ts'

function packageWith(files: Record<string, string>) {
  return loadPlugin(
    new PackageSnapshot(
      Object.entries({
        'plugin.json': JSON.stringify({
          $schema: AGENT_PLUGINS_SCHEMA,
          name: 'independent-guidance',
        }),
        ...files,
      }),
    ),
  )
}

test('discovers multiple unconditional rules without a v0 extension or filename registration', () => {
  const plugin = packageWith({
    'com.github.copilot/rules/z-checks.instructions.md':
      '---\napplyTo: "**"\n---\nRun the relevant checks.\n',
    'com.github.copilot/rules/a-review.instructions.md':
      '---\napplyTo: "**"\n---\nRead the implementation before changing it.\n',
  })
  assert.deepEqual(
    loadCopilotRules(plugin).map(({ path, content }) => ({
      path,
      content: content.trim(),
    })),
    [
      {
        path: 'com.github.copilot/rules/a-review.instructions.md',
        content: 'Read the implementation before changing it.',
      },
      {
        path: 'com.github.copilot/rules/z-checks.instructions.md',
        content: 'Run the relevant checks.',
      },
    ],
  )
})

test('reports unsupported rule behavior instead of treating it as unconditional', () => {
  assert.throws(
    () =>
      loadCopilotRules(
        packageWith({
          'com.github.copilot/rules/ts.instructions.md':
            '---\napplyTo: "**/*.ts"\n---\nTypeScript only.\n',
        }),
      ),
    /only unconditional rules/,
  )
})

test('leaves other namespaces independent and accepts a package with no rules', () => {
  assert.deepEqual(
    loadCopilotRules(
      packageWith({
        'com.example.client/policy.md': 'Another client owns this.',
      }),
    ),
    [],
  )
})
