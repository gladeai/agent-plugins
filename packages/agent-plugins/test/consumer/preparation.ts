import assert from 'node:assert/strict'
import {
  AGENT_PLUGINS_SCHEMA,
  PackageSnapshot,
  decodePackageSnapshot,
  encodePackageSnapshot,
  prepareAgentPlugins,
  preparedSkillFiles,
  type PluginInterpreter,
} from '@gladeai/agent-plugins'

// Authored content. A real host can supply these bytes from its own storage,
// or use capturePackageDirectory from @gladeai/agent-plugins/node.
const namespace = 'com.example.application'
const snapshot = new PackageSnapshot(
  Object.entries({
    'plugin.json': JSON.stringify({
      $schema: AGENT_PLUGINS_SCHEMA,
      name: 'example-application',
      extensions: { [namespace]: { profile: 'viewport/1' } },
    }),
    'guidance/compact.md': 'Use a single-column layout in a narrow viewport.',
    'guidance/wide.md': 'Use the available width while keeping text readable.',
    'skills/layout/SKILL.md':
      '---\nname: layout\ndescription: Apply layout guidance.\n---\nRead references/checklist.md before changing the layout.\n',
    'skills/layout/references/checklist.md':
      'Check overflow and keyboard access.\n',
  }),
)

// Installed author code: the host registers it explicitly. The content
// package does not execute a script or discover the viewport.
const interpreter: PluginInterpreter<{ viewportWidth: number }> = {
  namespace,
  profiles: ['viewport/1'],
  code: { name: 'example-application-interpreter', version: '1.0.0' },
  interpret(plugin, _profile, input) {
    if (
      !input ||
      !Number.isFinite(input.viewportWidth) ||
      input.viewportWidth <= 0
    )
      throw new Error('Expected a positive viewportWidth from the host')
    const path =
      input.viewportWidth < 600 ? 'guidance/compact.md' : 'guidance/wide.md'
    return {
      contributions: [
        {
          localId: 'viewport',
          placement: 'instructions',
          label: 'Viewport guidance',
          content: plugin.snapshot.readText(path),
          sources: [plugin.snapshot.reference(path)],
        },
      ],
      skills: [
        {
          name: 'layout',
          visibility: 'model',
          content:
            plugin.snapshot.readText('skills/layout/SKILL.md') +
            `\nObserved viewport: ${input.viewportWidth}px.\n`,
          reason: 'Include the host observation in the runtime entrypoint.',
        },
      ],
    }
  },
}

// Host adapter: choose the package, obtain observations, and bind them to
// the interpreter. In a connector, viewportWidth comes from that host's API.
const selected = {
  origin: 'bundled:example-application',
  snapshot,
  expectedDigest: snapshot.digest,
  requiredInterpretation: { namespace, profile: 'viewport/1' },
}
const prepared = prepareAgentPlugins({
  plugins: [selected],
  interpreters: [interpreter],
  inputs: { [namespace]: { viewportWidth: 390 } },
})

// The host now assembles instructions and exposes skills/files through its
// existing model/tool APIs. Preparation itself does not call a model.
const instruction = prepared.contributions[0]
const skill = prepared.skills[0]
assert.ok(instruction && skill)
assert.equal(instruction.content, snapshot.readText('guidance/compact.md'))
assert.equal(skill.qualifiedName, 'example-application:layout')
const reference = snapshot.reference('skills/layout/references/checklist.md')
assert.equal(
  new TextDecoder().decode(snapshot.dereference(reference)),
  'Check overflow and keyboard access.\n',
)
const files = preparedSkillFiles(prepared, snapshot, skill)
const entrypoint = files.find((file) => file.path === skill.skill.file.path)
const supportingFile = files.find((file) => file.path === reference.path)
assert.ok(entrypoint && supportingFile)
assert.equal(new TextDecoder().decode(entrypoint.content), skill.content)
assert.notEqual(skill.content, snapshot.readText(entrypoint.path))
assert.equal(entrypoint.sha256, skill.sha256)
assert.deepEqual(supportingFile.content, snapshot.dereference(reference))

// Retention belongs to the host. Reopening uses retained selected bytes,
// so a later edit to the source package cannot change this selection.
const maxBytes = 64 * 1024
const retained = encodePackageSnapshot(snapshot, maxBytes)
const restored = decodePackageSnapshot(retained, snapshot.digest, maxBytes)
assert.equal(restored.digest, snapshot.digest)
assert.throws(
  () =>
    prepareAgentPlugins({
      plugins: [selected],
      interpreters: [interpreter],
    }),
  /required interpreter input missing/,
)

console.log(
  JSON.stringify(
    {
      package: prepared.plugins[0],
      instruction,
      skill: { name: skill.qualifiedName, origin: skill.origin },
      supportingFile: reference,
      deliveredFiles: files.map(({ path, sha256, source }) => ({
        path,
        sha256,
        source,
      })),
      restoredDigest: restored.digest,
      missingInputRejected: true,
    },
    null,
    2,
  ),
)
