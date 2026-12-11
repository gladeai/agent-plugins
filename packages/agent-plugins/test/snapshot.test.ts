import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PackageSnapshot } from '../src/index.ts'
import { capturePackageDirectory } from '../src/node.ts'

test('capture owns its bytes even when the input is a Buffer', () => {
  const bytes = Buffer.from([0, 255, 128, 1])
  const snapshot = new PackageSnapshot([['binary', bytes]])
  bytes.fill(7)
  const read = snapshot.read('binary')
  assert.deepEqual([...read], [0, 255, 128, 1])
  read.fill(8)
  assert.deepEqual([...snapshot.read('binary')], [0, 255, 128, 1])
  assert.throws(() => snapshot.readText('binary'), /UTF-8/)
})

test('snapshot identity is order independent and includes both paths and file contents', () => {
  const a = new PackageSnapshot([
    ['a', 'A'],
    ['b', 'B'],
  ])
  const reordered = new PackageSnapshot([
    ['b', 'B'],
    ['a', 'A'],
  ])
  const renamed = new PackageSnapshot([
    ['c', 'A'],
    ['b', 'B'],
  ])
  assert.equal(a.digest, reordered.digest)
  assert.notEqual(a.digest, renamed.digest)
  assert.ok(Object.isFrozen(a.files[0]))
  assert.ok(Object.isFrozen(a.files))
})

test('invalid package paths, duplicates and file-directory collisions are rejected', () => {
  for (const path of [
    '',
    '.',
    '..',
    '../escape',
    '/absolute',
    'a/../b',
    'a//b',
    'a\\b',
    'a/',
    'a\0b',
    'file:foo',
  ]) {
    assert.throws(
      () => new PackageSnapshot([[path, 'data']]),
      /package-relative/,
    )
  }
  assert.throws(
    () =>
      new PackageSnapshot([
        ['a', 'one'],
        ['a', 'two'],
      ]),
    /duplicate/,
  )
  assert.throws(
    () =>
      new PackageSnapshot([
        ['a', 'one'],
        ['a/b', 'two'],
      ]),
    /file and a directory/,
  )
})

test('disk capture accepts internal links and retains bytes after the source changes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-plugin-capture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'refs'))
  await writeFile(join(root, 'refs', 'guide.md'), 'Original')
  await symlink('refs/guide.md', join(root, 'guide.md'))
  await symlink('refs', join(root, 'linked-refs'))
  const snapshot = await capturePackageDirectory(root)
  assert.equal(snapshot.readText('guide.md'), 'Original')
  assert.equal(snapshot.readText('linked-refs/guide.md'), 'Original')
  await writeFile(join(root, 'refs', 'guide.md'), 'Replacement')
  assert.equal(await readFile(join(root, 'guide.md'), 'utf8'), 'Replacement')
  assert.equal(snapshot.readText('guide.md'), 'Original')
})

test('disk capture rejects links outside the package and directory cycles', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-plugin-containment-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const packageRoot = join(root, 'package')
  await mkdir(packageRoot)
  await writeFile(join(root, 'outside'), 'Outside')
  await symlink('../outside', join(packageRoot, 'escape'))
  await assert.rejects(capturePackageDirectory(packageRoot), /escapes/)
  await rm(join(packageRoot, 'escape'))
  await symlink('.', join(packageRoot, 'cycle'))
  await assert.rejects(capturePackageDirectory(packageRoot), /cycle/)
})

test('capture bounds logical alias expansion and counts aliased bytes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-plugin-aliases-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'leaf'))
  await writeFile(join(root, 'leaf', 'file'), 'four')
  await mkdir(join(root, 'branch'))
  await symlink('../leaf', join(root, 'branch', 'one'))
  await symlink('../leaf', join(root, 'branch', 'two'))
  await symlink('branch', join(root, 'alias'))
  await assert.rejects(
    capturePackageDirectory(root, { maxEntries: 6 }),
    /logical entry limit/,
  )
  await assert.rejects(
    capturePackageDirectory(root, { maxBytes: 8 }),
    /byte limit/,
  )
  const snapshot = await capturePackageDirectory(root, {
    maxEntries: 30,
    maxBytes: 40,
  })
  assert.equal(snapshot.readText('alias/two/file'), 'four')
  assert.equal(snapshot.readText('branch/one/file'), 'four')
})
