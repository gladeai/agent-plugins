// An external host's view of the installed package. `scripts/qualify.ts`
// copies this file into a fresh consumer, type-checks it against the installed
// declarations, compiles it and runs the emitted JavaScript with Node. It
// imports only public package names.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec'
import * as agentPlugins from '@gladeai/agent-plugins'
import {
  AGENT_PLUGINS_SCHEMA,
  App,
  decodePackageSnapshot,
  defineAgentPlugin,
  defineFeature,
  defineOperation,
  encodePackageSnapshot,
  isAppProject,
  isOperation,
  loadCopilotRules,
  loadPlugin,
  PackageError,
  resolvePackagePath,
  type CopilotRule,
  type LoadedPlugin,
  type PackageDigest,
  type PackageFileReference,
} from '@gladeai/agent-plugins'
import * as agentPluginsKit from '@gladeai/agent-plugins/kit'
import {
  connection,
  declarationOf,
  isKitConnection,
  isKitError,
  kitAccessOf,
  kitAction,
  KitError,
} from '@gladeai/agent-plugins/kit'
import * as agentPluginsNode from '@gladeai/agent-plugins/node'
import { capturePackageDirectory } from '@gladeai/agent-plugins/node'
import { agentPluginFiles } from '@gladeai/agent-plugins/rolldown'
import * as agentPluginsWork from '@gladeai/agent-plugins/work'
import {
  constructWork,
  defineObservation,
  defineRequest,
  defineWork,
  isRequest,
  isWorkDefinition,
} from '@gladeai/agent-plugins/work'

// @ts-expect-error The v0 profile belongs to the v0 plugin project.
type _V0Profile = typeof import('@gladeai/agent-plugins/v0-profile')

function emptyObjectSchema(): StandardSchemaV1<
  Record<string, never>,
  Record<string, never>
> {
  return {
    '~standard': {
      version: 1,
      vendor: 'consumer-test',
      validate(value) {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
          return { issues: [{ message: 'expected an empty object' }] }
        return { value: value as Record<string, never> }
      },
    },
  }
}

function stringObjectSchema(): StandardSchemaV1<
  Record<string, unknown>,
  Record<string, string>
> &
  StandardJSONSchemaV1<Record<string, unknown>, Record<string, string>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'consumer-test',
      validate(value) {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
          return { issues: [{ message: 'expected an object' }] }
        return { value: value as Record<string, string> }
      },
      jsonSchema: {
        input: () => ({
          type: 'object',
          additionalProperties: { type: 'string' },
        }),
        output: () => ({
          type: 'object',
          additionalProperties: { type: 'string' },
        }),
      },
    },
  }
}

const root = await mkdtemp(join(tmpdir(), 'agent-plugins-consumer-plugin-'))
async function author(path: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}

try {
  assert.equal(agentPluginFiles().name, 'glade:agent-files')
  // A plugin the package has never seen, authored by this host.
  await author(
    'plugin.json',
    JSON.stringify({ $schema: AGENT_PLUGINS_SCHEMA, name: 'lantern-keeper' }),
  )
  await author(
    'skills/wick-trimming/SKILL.md',
    '---\nname: wick-trimming\ndescription: Trim a lamp wick for an even flame.\n---\nSee references/wick.md.\n',
  )
  await author('skills/wick-trimming/references/wick.md', 'Cut it square.\n')
  await author(
    'com.github.copilot/rules/safety.instructions.md',
    '---\napplyTo: "**"\n---\nExtinguish the flame before trimming.\n',
  )

  const snapshot = await capturePackageDirectory(root)
  const plugin: LoadedPlugin = loadPlugin(snapshot)
  assert.deepEqual(plugin.diagnostics, [])
  const skill = plugin.skills[0]
  assert.ok(skill)
  assert.equal(skill.name, 'wick-trimming')
  const rules: readonly CopilotRule[] = loadCopilotRules(plugin)
  assert.deepEqual(
    rules.map((rule) => rule.content),
    ['Extinguish the flame before trimming.\n'],
  )

  const digest: PackageDigest = snapshot.digest
  const guide: PackageFileReference = snapshot.reference(
    resolvePackagePath(skill.directory, 'references/wick.md'),
  )
  assert.equal(guide.packageDigest, digest)

  // Retained bytes rebuild the same package identity.
  const retained = encodePackageSnapshot(snapshot, 1 << 16)
  const restored = decodePackageSnapshot(retained, digest, 1 << 16)
  assert.equal(restored.digest, digest)
  assert.equal(
    new TextDecoder().decode(restored.dereference(guide)),
    'Cut it square.\n',
  )

  // Changing only a supporting file changes the package, not the skill.
  await author('skills/wick-trimming/references/wick.md', 'Cut it at a bias.\n')
  const updated = await capturePackageDirectory(root)
  assert.notEqual(updated.digest, digest)
  assert.equal(loadPlugin(updated).skills[0]?.sha256, skill.sha256)
  assert.throws(() => updated.dereference(guide), PackageError)

  // A conditional rule is reported, never applied unconditionally.
  await author(
    'com.github.copilot/rules/lamps.instructions.md',
    '---\napplyTo: "**/*.lamp"\n---\nOnly lamp files.\n',
  )
  const conditional = await capturePackageDirectory(root)
  assert.throws(
    () => loadCopilotRules(loadPlugin(conditional)),
    /only unconditional rules are supported/,
  )

  // Converged operations, Kit, work, and feature contracts.
  assert.equal(isAppProject(App.project), true)
  const notesConn = connection('notes', { access: ['getNote'] })
  assert.equal(isKitConnection(notesConn), true)
  assert.deepEqual(declarationOf(notesConn), {
    required: ['notes'],
    capabilities: [{ service: 'notes', capability: 'getNote' }],
  })
  const foreignError = Object.assign(new Error('denied'), {
    status: 403,
    body: { status: 'access_denied', message: 'nope' },
  })
  assert.equal(isKitError(foreignError), true)
  assert.equal(isKitError(KitError.from(401, { error: 'invalid_token' })), true)

  const schema = stringObjectSchema()
  const readOp = defineOperation({
    name: 'notes.read',
    description: 'Read a note.',
    input: schema,
    output: schema,
    approval: {
      title: 'Read note',
      progress: 'Reading note',
      question: 'Read note?',
      subject: () => 'note',
    },
    requires: { notes: notesConn, project: App.project },
    execute: async () => ({ text: 'ok' }),
    present: (out) => String(out.text ?? ''),
    presentUnfinished: (reason) => reason,
  })
  assert.equal(isOperation(readOp), true)

  const observeNote = defineObservation({
    name: 'notes.observe',
    input: emptyObjectSchema(),
    outcome: schema,
    requires: { notes: notesConn, project: App.project },
    execute: async () => ({ text: 'draft' }),
  })
  const setNoteAct = kitAction({
    name: 'notes.set',
    service: 'notes',
    capability: 'setNote',
    input: schema,
    observe: observeNote,
    attempt: schema,
    replay: 'never',
    answer: { notSent: { state: 'kept' }, answered: { state: 'accepted' } },
    review: () => ({ kind: 'ready' }),
    describe: () => ({
      change: 'Set note',
      submits: [],
      separately: 'Nothing else changes.',
    }),
    request: (approved) => ({
      service: 'notes',
      capability: 'setNote',
      input: approved,
    }),
    effect: () => ({ id: 'note-1' }),
  })
  const setRequest = defineRequest({
    name: 'notes.set-request',
    input: schema,
    result: schema,
  })
  assert.equal(isRequest(setRequest), true)
  const setWork = defineWork(setRequest, (work) => {
    const act = work.use(setNoteAct)
    return () => act({ text: 'hi' }).after(() => ({ done: 'yes' }))
  })
  assert.equal(isWorkDefinition(setWork), true)
  const plan = constructWork(setWork)
  assert.equal(kitAccessOf(plan).length, 2)

  const guidance = defineAgentPlugin({
    manifest: { name: 'notes-guidance' },
  })
  const feature = defineFeature(
    { name: 'notes', needs: { project: App.project } },
    (builder) => {
      const read = builder.use(readOp)
      const set = builder.use(setWork)
      builder.guidance(guidance, ({ offered }) => ({
        read: offered(read),
        set: offered(set),
      }))
      return { read, set }
    },
  )
  assert.equal(feature.name, 'notes')
  assert.equal(feature.capabilities.length, 2)
  assert.equal(feature.guidances.length, 1)

  // Only the documented entry points are reachable.
  for (const specifier of [
    '@gladeai/agent-plugins/v0-profile',
    '@gladeai/agent-plugins/dist/validation.js',
    '@gladeai/agent-plugins/src/index.ts',
  ])
    await assert.rejects(import(specifier), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    })

  console.log(
    JSON.stringify({
      root: Object.keys(agentPlugins).sort(),
      kit: Object.keys(agentPluginsKit).sort(),
      work: Object.keys(agentPluginsWork).sort(),
      node: Object.keys(agentPluginsNode).sort(),
    }),
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
