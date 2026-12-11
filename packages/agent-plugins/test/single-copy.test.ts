// Authoring across two installed copies of this library. The copies are made
// from the built dist/, so run `pnpm build` first, as build.test.ts needs too.
import assert from 'node:assert/strict'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type * as Library from '../src/index.ts'
import type * as Build from '../src/build.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
let root: string
let shared: typeof Library
let builder: typeof Library
let build: typeof Build

const text = (content: string) => new TextEncoder().encode(content)
const skillFiles = [
  {
    path: 'SKILL.md',
    content: text(
      '---\nname: review\ndescription: Review a change.\n---\nReview it.\n',
    ),
  },
]
const instructionFiles = [
  { path: 'reviewing.md', content: text('Review every change.\n') },
]

before(async () => {
  // Two packages, each with its own installed copy, as two separate installs
  // leave them: <root>/shared and <root>/builder, which depends on shared.
  root = await mkdtemp(join(tmpdir(), 'agent-plugins-copies-'))
  // Each copy finds its dependencies beside it, as an installed package does.
  const installedHere = createRequire(join(packageRoot, 'package.json'))
  const dependency = (name: string) =>
    name === '@noble/hashes'
      ? dirname(installedHere.resolve('@noble/hashes/sha2.js'))
      : dirname(installedHere.resolve(`${name}/package.json`))
  for (const name of ['shared', 'builder']) {
    const installed = join(root, name, 'node_modules/@gladeai/agent-plugins')
    await mkdir(installed, { recursive: true })
    await cp(join(packageRoot, 'dist'), join(installed, 'dist'), {
      recursive: true,
    })
    await cp(join(packageRoot, 'package.json'), join(installed, 'package.json'))
    for (const dep of ['yaml', 'esbuild', '@noble/hashes']) {
      const target = join(installed, '../..', dep)
      await mkdir(dirname(target), { recursive: true })
      await symlink(dependency(dep), target)
    }
  }
  await symlink(join(root, 'shared'), join(root, 'builder/node_modules/shared'))
  await writeFile(
    join(root, 'shared/package.json'),
    JSON.stringify({ name: 'shared', type: 'module', exports: './skill.js' }),
  )
  await writeFile(
    join(root, 'shared/skill.js'),
    `import { defineSkill } from '@gladeai/agent-plugins'
     const content = new TextEncoder().encode('---\\nname: review\\ndescription: Review a change.\\n---\\nReview it.\\n')
     export const review = defineSkill({
       files: [{ path: 'SKILL.md', content }],
       prepare: (_source, input) => ({ available: input.reviewer }),
     })\n`,
  )
  await writeFile(
    join(root, 'builder/package.json'),
    JSON.stringify({ type: 'module' }),
  )
  await writeFile(
    join(root, 'builder/plugin.js'),
    `import { defineAgentPlugin } from '@gladeai/agent-plugins'
     import { review } from 'shared'
     export const reviewGuidance = defineAgentPlugin({
       manifest: { name: 'review-guidance' },
       skills: [review],
     })\n`,
  )
  const copy = (name: string, entry: string) =>
    import(
      pathToFileURL(
        join(root, name, 'node_modules/@gladeai/agent-plugins/dist', entry),
      ).href
    )
  shared = await copy('shared', 'index.js')
  builder = await copy('builder', 'index.js')
  build = await copy('builder', 'build.js')
})
after(async () => {
  await rm(root, { recursive: true, force: true })
})

const anotherCopy = (path: string) => (error: unknown) =>
  error instanceof builder.PackageError &&
  error.path === path &&
  /was not defined by this copy of @gladeai\/agent-plugins/.test(error.message)

test('a plugin refuses skills and instructions that another copy defined', () => {
  assert.notEqual(shared.defineSkill, builder.defineSkill)
  const dynamicSkill = shared.defineSkill({
    files: skillFiles,
    prepare: (_source, input: { reviewer: boolean }) => ({
      available: input.reviewer,
    }),
  })
  // Without the refusal this plugin is defined without `configure`, and the
  // skill is delivered as available whatever its preparation would decide.
  assert.throws(
    () =>
      builder.defineAgentPlugin({
        manifest: { name: 'review-guidance' },
        skills: [dynamicSkill as never],
      }),
    anotherCopy('skills/review'),
  )
  assert.throws(
    () =>
      builder.defineAgentPlugin({
        manifest: { name: 'review-guidance' },
        skills: [shared.defineSkill({ files: skillFiles }) as never],
      }),
    anotherCopy('skills/review'),
  )
  for (const instruction of [
    shared.defineInstruction({ name: 'reviewing', files: instructionFiles }),
    shared.defineInstruction({
      name: 'reviewing',
      files: instructionFiles,
      prepare: ({ text }, input: { reviewer: boolean }) =>
        input.reviewer ? text : null,
    }),
  ])
    assert.throws(
      () =>
        builder.defineAgentPlugin({
          manifest: { name: 'review-guidance' },
          instructions: [instruction as never],
        }),
      anotherCopy('instructions/reviewing/reviewing.md'),
    )
})

test('a plugin is prepared by the copy that defined it', () => {
  const plugin = shared.defineAgentPlugin({
    manifest: { name: 'review-guidance' },
  })
  assert.throws(
    () => (builder.prepareAgentPlugin as (plugin: unknown) => unknown)(plugin),
    anotherCopy('review-guidance'),
  )
  assert.equal(shared.prepareAgentPlugin(plugin).name, 'review-guidance')
})

test('a prepared plugin may cross between copies', () => {
  const plugin = shared.defineAgentPlugin({
    manifest: { name: 'review-guidance' },
    skills: [shared.defineSkill({ files: skillFiles })],
  })
  const collection = builder.collectAgentPlugins([
    {
      plugin: shared.prepareAgentPlugin(plugin),
      directory: (skill) => `skills/${skill}`,
    },
  ])
  assert.deepEqual(
    builder
      .finalizeAgentPlugins(collection, {
        advertised: collection.skills,
        unadvertised: [],
      })
      .files.map((file) => file.path),
    ['skills/review/SKILL.md'],
  )
})

test('the builder refuses a producer that would bundle two copies', async () => {
  const outfile = join(root, 'builder/out/artifact.mjs')
  await assert.rejects(
    build.buildAgentPluginArtifact({
      module: join(root, 'builder/plugin.js'),
      exportName: 'reviewGuidance',
      outfile,
    }),
    (error: Error) =>
      error.message.startsWith(
        'Agent Plugin artifact would bundle more than one copy of @gladeai/agent-plugins: ',
      ) &&
      error.message.includes(
        join('builder', 'node_modules/@gladeai/agent-plugins'),
      ) &&
      error.message.includes(
        join('shared', 'node_modules/@gladeai/agent-plugins'),
      ),
  )
  await assert.rejects(readFile(outfile), { code: 'ENOENT' })
})
