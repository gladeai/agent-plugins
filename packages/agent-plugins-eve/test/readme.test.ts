import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const read = (path: string) =>
  readFile(new URL(`../${path}`, import.meta.url), 'utf8')

const withoutGuideRegions = (source: string) =>
  source.replace(/^[ \t]*\/\/ #(?:end)?region\b[^\r\n]*\r?\n/gm, '')

test('the README shows the consumer agent’s files without guide annotations', async () => {
  const readme = await read('README.md')
  const shown = [
    ...readme.matchAll(/<!-- from (\S+) -->\n\n```ts\n([^]*?)```\n/g),
  ]
  assert.deepEqual(
    shown.map(([, path]) => path),
    [
      'test/consumer/workspace-agent/agent/extensions/web.ts',
      'test/consumer/notes-agent/agent/extensions/changelog.ts',
      'test/consumer/workspace-agent/agent/lib/mount-helpers.ts',
      'test/consumer/workspace-agent/agent/lib/workspace.ts',
    ],
  )
  // These files are compiled and run by scripts/qualify.ts, so what the README
  // shows is code that works with the packed packages. Only the guide's region
  // annotations are omitted; all other source must match.
  for (const [, path, code] of shown)
    assert.equal(code, withoutGuideRegions(await read(path!)), path)
})

test('the README’s tsconfig is the one the consumer agents use', async () => {
  const readme = await read('README.md')
  const [, shown] =
    /```json\n(\{\n  "compilerOptions"[^]*?)```\n/.exec(readme) ?? []
  assert.ok(shown, 'the README shows a tsconfig')
  for (const agent of ['workspace-agent', 'notes-agent', 'unsandboxed-agent'])
    assert.deepEqual(
      JSON.parse(await read(`test/consumer/${agent}/tsconfig.json`)),
      JSON.parse(shown),
      agent,
    )
})
