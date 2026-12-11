import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { agentPluginFiles } from '../src/rolldown.ts'
import { readCaptureBytes } from '../src/capture-bytes.ts'

test('literal agent-files inputs cannot be symlink roots', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-files-root-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'outside'), 'private')
  await mkdir(join(root, 'input'))
  await symlink('../outside', join(root, 'input', 'rule.md'))
  await symlink('input', join(root, 'linked-directory'))
  const plugin = agentPluginFiles()
  const context = { addWatchFile() {} }
  for (const target of [
    join(root, 'input', 'rule.md'),
    join(root, 'linked-directory'),
  ])
    await assert.rejects(
      plugin.load.call(context, `${target}?agent-files`),
      /must not be a symlink/,
    )
  await writeFile(join(root, 'input', 'safe.md'), 'safe')
  assert.match(
    (await plugin.load.call(
      context,
      `${join(root, 'input', 'safe.md')}?agent-files`,
    ))!,
    /safe/,
  )
})

test('explicit sibling imports work through a symlinked ancestor', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-files-sibling-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'actual'))
  await mkdir(join(root, 'actual', 'author'))
  await mkdir(join(root, 'actual', 'sibling'))
  await writeFile(join(root, 'actual', 'sibling', 'rule.md'), 'sibling')
  await symlink('actual', join(root, 'alias'))
  const plugin = agentPluginFiles()
  const id = plugin.resolveId(
    '../sibling/rule.md?agent-files',
    join(root, 'alias', 'author', 'plugin.ts'),
  )!
  const result = await plugin.load.call({ addWatchFile() {} }, id)
  assert.match(result!, /sibling/)
  await assert.rejects(
    readCaptureBytes(
      join(root, 'actual', 'sibling', 'rule.md'),
      'rule.md',
      3,
      true,
    ),
    /byte limit/,
  )
})
