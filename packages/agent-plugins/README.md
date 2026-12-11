# @gladeai/agent-plugins

Loads and prepares selected Agent Plugins with stable content identities, so
several hosts can use the same package and agree on what they loaded. Each host keeps its own
execution policy: precedence, prompt assembly, tool exposure, approval and
durable retention stay with the host.

The package reads only the content you give it. It never executes package
files, starts MCP servers or selects a package for you.

## Status and requirements

Licensed under the [MIT License](LICENSE). `@gladeai/agent-plugins` is structured
for public npm release (`publishConfig.access = "public"`), while the root
`@vercel/glade` package (an optional durable host testbed) remains private.

Requires Node 24 or later. Entry points use Node's `crypto`, `path` and
`Buffer`; filesystem acquisition is separated into `/node`, but the root entry
is not browser-compatible. Runtime dependencies are `yaml` and
`@standard-schema/spec`. Building an artifact with `/build` also needs
`esbuild`, an optional peer dependency that only authors install.

## Entry points

| Specifier                                           | Provides                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gladeai/agent-plugins`                            | `PackageSnapshot`, `contentDigest`, `resolvePackagePath`, `encodePackageSnapshot`, `decodePackageSnapshot`, `loadPlugin`, `loadCopilotRules`, `readCopilotComponents`, `prepareAgentPlugins`, `preparedSkillFiles`, `INSTRUCTIONS_PLACEMENT`, `AGENT_PLUGINS_SCHEMA`, `PackageError`, `defineOperation`, `isOperation`, `App`, `isAppProject`, `attempt`, `withAttempt`, `run`, `present`, `explained`, `stoppedAt`, `defineFeature` and their types |
| `@gladeai/agent-plugins/kit`                        | `connection`, `declarationOf`, `askFor`, `readNeed`, `isKitConnection`, `KIT_PROVIDER`, `standingOf`, `attemptRead`, `bindReads`, `KitNotSignedIn`, `KitUndeclared`, `KitDenied`, `kitAction`, `isKitAction`, `performAction`, `kitAccessOf`, `kitReadsOf`, `kitSendOf`, `KitError`, `isKitError`, `isBlocker`, `askToken` and their types                                                                                                           |
| `@gladeai/agent-plugins/work`                       | `defineObservation`, `isObservation`, `observeWith`, `defineAct`, `isAct`, `defineRequest`, `isRequest`, `defineWork`, `isWorkDefinition`, `constructWork`, `start`, `resume`, `admitAction` and their types                                                                                                                                                                                                                                         |
| `@gladeai/agent-plugins/node`                       | `capturePackageDirectory`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `@gladeai/agent-plugins` (authoring and collection) | `defineSkill`, `defineInstruction`, `defineAgentPlugin`, `prepareAgentPlugin`, `collectAgentPlugins`, `finalizeAgentPlugins` and their types; see [Authoring and collecting](#authoring-and-collecting)                                                                                                                                                                                                                                              |
| `@gladeai/agent-plugins/rolldown`                   | `agentPluginFiles()`, a Rolldown/tsdown plugin for `import files from './skill?agent-files'`; authors only, at build time                                                                                                                                                                                                                                                                                                                            |
| `@gladeai/agent-plugins/build`                      | `buildAgentPluginArtifact()`; authors only, at build time, with `esbuild` installed; see [Building an artifact](#building-an-artifact)                                                                                                                                                                                                                                                                                                               |
| `@gladeai/agent-plugins` (artifacts)                | `AGENT_PLUGIN_ARTIFACT_FORMAT`, `artifactDigest`, `readSkillEntrypoint` and the types `AgentPluginArtifact`, `AgentPluginArtifactModule`, `AgentPluginInput`, `ArtifactDigest`, `SkillEntrypoint`                                                                                                                                                                                                                                                    |
| `@gladeai/agent-plugins/client`                     | Types for `?agent-files` imports                                                                                                                                                                                                                                                                                                                                                                                                                     |

Filesystem capture follows internal aliases while rejecting paths that resolve
outside the selected directory. It limits the logical traversal to 10,000
entries and 64 MiB by default; `capturePackageDirectory` accepts explicit
`maxEntries` and `maxBytes` overrides. The `?agent-files` binding rejects a
symlink at its literal input and uses the same default limits. Its import
specifier and parent directories are trusted build inputs; this is not a
sandbox for a concurrently changing filesystem.

## Loading a plugin

```ts
import {
  loadCopilotRules,
  loadPlugin,
  resolvePackagePath,
} from '@gladeai/agent-plugins'
import { capturePackageDirectory } from '@gladeai/agent-plugins/node'

const snapshot = await capturePackageDirectory(pluginDirectory)
const plugin = loadPlugin(snapshot)
if (plugin.diagnostics.length) report(plugin.diagnostics)

const rules = loadCopilotRules(plugin)
for (const skill of plugin.skills) {
  const guide = snapshot.reference(
    resolvePackagePath(skill.directory, 'references/guide.md'),
  )
  const bytes = snapshot.dereference(guide)
}
```

`loadPlugin` follows the manifest and skill-discovery rules of
[Agent Plugins 1.0](https://agent-plugins.org/specification). Unknown manifest
fields and invalid skills become `plugin.diagnostics`; an invalid core manifest
throws `PackageError`. Extension values are left for their namespace owners.
`skill.content` is the complete `SKILL.md`, including frontmatter.
`allowedTools` preserves either the space-delimited string or the YAML list
form used by some hosts. `disableModelInvocation` preserves an authored hidden
skill. These declarations do not grant tools or override host policy.

`readSkillEntrypoint(text, path)` reads the same three facts (name,
description and `disable-model-invocation`) from the text of one `SKILL.md`,
for a host that holds a delivered file and no snapshot. Both readers accept
`disable-model-invocation` only as a YAML boolean and reject a repeated key, so
a restriction written another way (`yes`, a quoted or block string, an empty
value) is an error and is never read as absent. A dynamic skill's rewritten
`SKILL.md` is read the same way when the plugin is prepared.

`loadCopilotRules` supports one Copilot subset: unconditional rules at
`com.github.copilot/rules/*.instructions.md` with `applyTo: "**"`, returned in
package-path order. It throws `PackageError` for conditional rules, any other
file under `com.github.copilot/`, and any `com.github.copilot` manifest
registration, so unsupported behavior is never applied as if it were
unconditional. It requires no other extension. A host decides how invalid
skills or unsupported rules affect its selection.

## Preparing selected plugins

The complete [external preparation example](test/consumer/preparation.ts)
shows authored content, a registered interpreter, explicit host observations,
qualified skills and retained bytes. `pnpm qualify` type-checks it against the
installed package and runs its emitted JavaScript in a fresh consumer.

`prepareAgentPlugins` takes an ordered list of snapshots the host has already
selected. The host registers installed author interpreters and binds their
inputs; the operation returns ordered instruction contributions, qualified
skills, provenance and diagnostics. It does not acquire host observations.

```ts
const prepared = prepareAgentPlugins({
  plugins: [
    {
      origin: 'application-guidance',
      snapshot: applicationSnapshot,
      requiredInterpretation: {
        namespace: applicationInterpreter.namespace,
        profile: 'application/1',
      },
    },
    { origin: 'platform-guidance', snapshot: platformSnapshot },
  ],
  interpreters: [applicationInterpreter],
  inputs: { [applicationInterpreter.namespace]: applicationFacts },
})
```

An explicitly required interpreter, profile or input must be available; a
failure never turns that selected package into ordinary content. An ordinary
plugin needs no interpreter: its skills and unconditional Copilot rules are
available, while other Copilot components are reported without execution.
`readCopilotComponents` exposes that inspection independently; the stricter
`loadCopilotRules` contract remains available.

Contributions carry placement keys and optional replacement slots agreed by
their author and host. The host assembles its prompt and enforces slot and
instruction precedence. Skills keep qualified names such as
`application:ai-sdk`; duplicated bare names are ambiguous by default. A host
can explicitly choose `bareSkillNames: 'first-selected'` while preserving its
user, team and project precedence. Hidden skills stay hidden by default.

Prepared values are inspectable data. They are not a durable commitment: hosts
retain selected bytes, required code identities and prepared results as their
execution and continuation contracts require.

## Delivering prepared skill files

`preparedSkillFiles(prepared, snapshot, skill)` enumerates one skill from
`prepared.skills` with its selected snapshot. It returns package-relative paths,
owned byte arrays, runtime hashes and canonical source references. The entrypoint
uses `skill.content`, including an author's projection; supporting files come
unchanged from that same snapshot. Nested supporting `SKILL.md` files stay data.
No resources outside the skill's own directory are implicitly included.

Pass the actual skill object from the preparation result. A skill from another
preparation, a different snapshot (including a support-only update), or inconsistent
entrypoint/hash metadata throws `PackageError`. The returned arrays and metadata
are frozen; their byte buffers are independent mutable copies.

```ts
for (const skill of prepared.skills) {
  const snapshot = selectedSnapshots.get(skill.origin)
  if (!snapshot) throw new Error('Missing selected package')
  const files = preparedSkillFiles(prepared, snapshot, skill)
  // The host chooses whether and where to deliver this skill and its files.
}
```

This operation does not grant permissions, parse runtime metadata, choose catalog
aliases, or write files. Hosts enforce visibility and validate any permission
projection before SDK delivery. A derived delivery directory is separate from
canonical retained content: the same content digest can produce different runtime
files under different interpreter code or inputs.

## Identity

A `PackageSnapshot` owns a copy of every file's bytes. Its digest
(`agent-plugin-snapshot/1`) covers a sorted manifest of paths, byte lengths
and file hashes. A `PackageFileReference` pairs that digest with a
package-relative path, and only a snapshot with the same digest dereferences
it. Changing a supporting file therefore changes the package identity while the
skill's own `sha256` stays the same.

`resolvePackagePath(base, reference)` resolves a relative reference against a
package directory and rejects anything that would escape the package. Snapshot
construction rejects absolute, unnormalized or duplicate paths and paths that
are both a file and a directory.

`PackageSnapshot` accepts any iterable of `[packageRelativePath, bytes]`
entries, so a host can supply files from its own storage. The Node importer
captures a stable directory, including binary files. It accepts links whose
resolved targets stay inside the package and rejects escaping links, directory
cycles and unreadable entries; capture fails as a whole if any entry cannot be
acquired.

## Retaining bytes

A snapshot lives in memory. To keep a selected package beyond the process,
retain its encoded bytes:

```ts
const bytes = encodePackageSnapshot(snapshot, maxBytes)
// ...store bytes and snapshot.digest durably...
const restored = decodePackageSnapshot(bytes, selectedDigest, maxBytes)
```

`agent-plugin-bytes/1` is UTF-8 JSON carrying the package digest and each
file's path and canonical base64 bytes in manifest order. Both operations
enforce the host's byte limit. Decoding recomputes the digest and accepts the
bytes only if it equals the digest the host selected; non-canonical base64,
invalid or duplicate paths and unknown formats are rejected. Bytes retained by
earlier `agent-plugin-bytes/1` implementations decode unchanged. Storage,
authorization and lifetime policy belong to the host.

## Authoring and collecting

A skill owns its files and, when dynamic, a typed preparation of its own
`SKILL.md` and its availability. A plugin lists its skills and gives each
dynamic one its input with `.with(input)`:

```ts
const planScopes = defineSkill<{ planTools: boolean }>({
  files,
  prepare: (skill, { planTools }) => ({ available: planTools }),
})
const plugin = defineAgentPlugin({
  manifest: { name: 'agent-guidance' },
  skills: [planScopes],
  configure: (input: { tools: ReadonlySet<string> }) => [
    planScopes.with({ planTools: input.tools.has('ProposePlan') }),
  ],
})
const prepared = prepareAgentPlugin(plugin, { tools: new Set() }) // PreparedAgentPlugin
```

`files` is an array of `{ path, content }`. Authors usually bind it at build
time with the `/rolldown` plugin, so installed output embeds the bytes and
needs no builder or filesystem access; any array works.

Define a plugin and everything in it through one installed copy of this
package. Whether a skill or instruction is dynamic is recorded under a symbol
private to the copy that defined it. `defineAgentPlugin` throws `PackageError`
for a skill or instruction another copy defined, and `prepareAgentPlugin`
throws it for a plugin another copy defined. What `prepareAgentPlugin` returns
is plain data, and a host may collect and finalize it with any copy.

Two copies arise when packages that share definitions resolve this package
separately. Installing each with its own lockfile and joining them with a
`link:` dependency does that. So does one pnpm workspace whose packages install
different versions of the optional `esbuild` peer; with one version of it, they
share a copy. That is what pnpm 10.26.2 did when this was tried. Other package
managers were not tried. The checks above do not depend on which case applies.

A host collects prepared plugins, applies its own selection to the collected
entries, and finalizes:

```ts
const collection = collectAgentPlugins([
  { plugin: prepared, directory: (skill) => `/skills/${skill}` },
])
const finalized = finalizeAgentPlugins(collection, {
  advertised: collection.skills.filter((skill) => skill.available),
  unadvertised: collection.skills.filter((skill) => !skill.available),
})
```

An advertised entry can also be `{ skill, name?, description? }`: the host
lists that collected skill under its own chosen name or description, for
example `<plugin>:<name>` when two plugins ship the same name. The finalized
catalog and every `catalogGuidance` callback see the chosen name; the entry's
`skill` keeps the authored name, files and path. The library does not check
that chosen names are unique; that is the host's naming policy.

A host whose runtime discovers skills from directories must deliver files
before it can choose: `projectAgentPluginFiles(collection, skills)` returns
those skills' files at their final paths with the same checks finalization
applies, and runs no catalog guidance. Finalize once afterwards with the
runtime's actual selection.

Finalization throws for entries that this collection did not produce, for a
skill chosen twice, for two chosen files at one final path (even with equal
bytes), for a chosen skill root inside another, and for unnormalized
directories. It returns the catalog, the files of chosen skills only and the
instructions, including each plugin's `catalogGuidance` rendered over the
frozen selected catalog. It associates paths with bytes; whether a Read works
depends on how the host writes those files, its permissions and their lifetime.

An instruction is standing text the plugin owns: one file in whatever format
its author writes. The plugin ships its bytes unchanged at
`instructions/<name>/<file>`, and the instruction's text is the whole file;
nothing is parsed or stripped. It can rewrite its own text from a typed input,
or return null to contribute nothing for a call:

```ts
import files from './system.prompt.md?agent-files'
const core = defineInstruction<{ webTools: boolean }>({
  name: 'core',
  files,
  prepare: ({ text }, { webTools }) =>
    webTools ? text : withoutWebLines(text),
})
defineAgentPlugin({
  manifest,
  instructions: [core],
  configure: (input) => [core.with(input)],
})
```

Every prepared and finalized instruction carries an `origin`:
`{ kind: 'instruction', plugin, name, source }` for an instruction file,
`{ kind: 'skill', plugin, name }` for a skill's instruction and
`{ kind: 'catalog', plugin }` for catalog guidance. The host keys its own
placement, roles and ownership by origin. Origins are plugin-local: two
separately prepared plugins can share a name, so each finalized instruction
also carries `plugin`, the prepared plugin object that contributed it.

Copilot rules (`com.github.copilot/rules/*.instructions.md`) in an ordinary
package are read by the package loader, `readCopilotComponents` and
`prepareAgentPlugins`, as before. Authored instructions are not Copilot rules,
and a host that delivers instructions as rules writes them itself.

Not yet covered by authoring: Copilot rules, MCP and Copilot commands,
agents and hooks. Those files stay in the package, are reported by
`readCopilotComponents`, and are not executed.

## Building an artifact

An artifact is one self-contained ESM file that a host can import without
installing the plugin's source or this library:

```ts
import { buildAgentPluginArtifact } from '@gladeai/agent-plugins/build'

await buildAgentPluginArtifact({
  module: 'plugin.ts', // exports `testingGuidance`, an AgentPlugin
  exportName: 'testingGuidance',
  outfile: 'dist/artifact.mjs',
  declarations: { module: './plugin.js' },
})
```

The file exports `artifact` (format, name, version and package digest) and
`prepare(input)`, which is the shape `AgentPluginArtifactModule<Input>`
describes. It bundles the plugin, the authored files it binds with
`?agent-files`, and the `@gladeai/agent-plugins` instance resolved from the
plugin's own directory, and it imports only Node built-ins. Because the plugin
is prepared by the library instance that defined it, a host with another
version of this package can still use the result: `prepare` returns a plain
`PreparedAgentPlugin`.

The build fails if the plugin's module graph would bundle more than one copy of
this package, which happens when the producer imports a skill or instruction
from a package that resolves `@gladeai/agent-plugins` elsewhere. The error names
each copy.

With `declarations`, the builder also writes `dist/artifact.d.mts`. That file
types `prepare` by the input of the plugin export, which it reads from the
plugin's own emitted declarations at the given specifier (`dist/plugin.d.ts`
here). Emit those with TypeScript and ship them beside the artifact. A plugin
without `configure` takes no input: its `prepare` is typed `(input: void)` and
called as `prepare()`.

`artifactDigest(bytes)` identifies an artifact's exact bytes, code included;
`artifact.packageDigest` identifies only the content it prepares from.

## Not included

The v0 `guidance-example/1` repository-instructions profile belongs to the v0
plugin project and is not part of this package. A provenance copy and its tests
live in `test/v0-profile/` to show it composes from the public operations.

## Development

From this directory, after installing its dependencies:

- `pnpm build` emits ESM JavaScript and declarations into `dist/`.
- `pnpm check` type-checks source, tests, scripts and the consumer program.
- `pnpm test` runs the tests from source with Node.
- `pnpm lint` and `pnpm format:check` apply the repository's Oxlint and Oxfmt
  configuration.
- `pnpm qualify` builds and packs the archive, audits its inventory, metadata
  and imports, installs it into a fresh pnpm consumer outside the repository,
  and type-checks and runs the public reader and preparation examples in
  `test/consumer/` against the installed package. It confirms that this consumer
  gets `@standard-schema/spec` and `yaml` and no build tool, then adds `esbuild`, builds
  `test/consumer/producer/` with the installed builder and type-checks a host's
  use of the artifact against the declarations the builder wrote. It writes the
  archive and `artifacts/qualification.json`.

Glade, the testing example and the eve adapter install this package from the
archive in the repository's `vendor/agent-plugins/`. After a change here,
qualify the package and vendor that archive with `pnpm vendor:agent-plugins`
from the repository root. A version whose archive is already committed takes a
new version first; see
[Agent Plugin package versions](https://github.com/vercel-labs/glade/blob/4649189df93a7d95f0f7c331bcc067801b48185e/documentation/contributing/agent-plugins-versions.md).
