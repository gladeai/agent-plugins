# @gladeai/agent-plugins-eve

Mounts a built
[Agent Plugin](https://github.com/vercel-labs/glade/blob/4649189df93a7d95f0f7c331bcc067801b48185e/packages/agent-plugins/README.md)
in an [eve](https://eve.dev) agent. Each turn, the mount reads the input the
plugin needs from this host, has the plugin prepare from it, and delivers the
prepared instructions and skills through eve's own instruction and skill
definitions.

It is an ordinary eve extension. The plugin is a package the agent installs; its
input helper and schema come from that same package.

## Status and requirements

Private and unlicensed pending owner review. This repository distributes it as
a packed archive and has not published it; install it from the archive, as
below. Qualified with eve 1.1.0 from the registry, on Node
24 with TypeScript 5.9.3 and pnpm 10.

The Glade repository is private too. This page's links into it open for a
GitHub account that can read `vercel-labs/glade`.

It depends on `@gladeai/agent-plugins` for the plugin contract and on nothing
else. Neither a build tool nor a Glade runtime is installed with it.

eve is a peer dependency, which the agent provides. The range is exactly
`1.1.0`, the one version this has run against. A project on another eve gets a
peer warning from its package manager. Run `scripts/qualify.ts` against that
version before widening the range; see [Development](#development).

## Install

These packages are distributed as archives, so an agent installs them from
files. Put them in the project, name them in `package.json`, and tell the
package manager where `@gladeai/agent-plugins` is, because the adapter and each
plugin package ask for it by version:

```jsonc
// package.json
{
  "dependencies": {
    "@gladeai/agent-plugins-eve": "file:./vendor/gladeai-agent-plugins-eve-0.1.0-alpha.4.tgz",
    "testing-guidance": "file:./vendor/testing-guidance-0.1.0.tgz",
    "ai": "7.0.172",
    "eve": "1.1.0",
  },
}
```

```yaml
# pnpm-workspace.yaml
overrides:
  '@gladeai/agent-plugins': file:./vendor/gladeai-agent-plugins-0.1.0-f593fc2c1f5b.tgz
```

`eve` and its `ai` peer are what any eve project installs; these are the
versions this was qualified with. The override is pnpm 10's. `testing-guidance`
is the
[testing example](https://github.com/vercel-labs/glade/blob/4649189df93a7d95f0f7c331bcc067801b48185e/examples/testing-plugin/README.md#installable-package),
built with its `pnpm build:package`. To build all of these archives from this
checkout, see [Development](#development).

## Mount a plugin

Create `agent/extensions/<name>.ts`. The file name is the mount's name in the
agent. This is `agent/extensions/web.ts` from the agent this package is
qualified with, whole:

<!-- from test/consumer/workspace-agent/agent/extensions/web.ts -->

```ts
import agentPlugin from '@gladeai/agent-plugins-eve'
import * as testingPlugin from 'testing-guidance/artifact'
import { testingInput, testingInputSchema } from 'testing-guidance/input'

import { declaredDependencies } from '../lib/workspace.js'

// Testing guidance for the web package, from testing-guidance 0.1.0. This agent
// supplies no test tool. The mount opts in to a report of what it prepares.
export default agentPlugin({
  plugin: testingPlugin,
  inputSchema: testingInputSchema,
  async readInput(ctx) {
    const dependencies = await declaredDependencies(
      await ctx.getSandbox(),
      'web/package.json',
    )
    return testingInput(dependencies, { state: 'unavailable' })
  },
  onPrepared(receipt) {
    console.info(
      `[agent-plugin] ${JSON.stringify({ mount: 'web', ...receipt })}`,
    )
  },
})
```

`testingInput` and `testingInputSchema` come from the plugin's package.
`declaredDependencies` does not: it is this agent's own code, shown whole under
[The example's workspace reader](#the-examples-workspace-reader).

| Option        | What it is                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin`      | The plugin's built artifact module: `import * as plugin from '<package>/artifact'`.                                                            |
| `readInput`   | Reads what the plugin needs from this host as a turn starts. It receives eve's `turn.started` hook context and may be asynchronous.            |
| `inputSchema` | The schema the plugin's package publishes for its input. Any [Standard Schema](https://standardschema.dev) of version 1, such as a Zod schema. |
| `onPrepared`  | Optional. Called with a report of what the mount prepared. See [Reports](#reports).                                                            |

A plugin that takes input needs both `readInput` and `inputSchema`. A plugin
that takes none accepts neither:

<!-- from test/consumer/notes-agent/agent/extensions/changelog.ts -->

```ts
import agentPlugin from '@gladeai/agent-plugins-eve'
import * as changelogPlugin from 'changelog-guidance/artifact'

// This plugin takes no input, so the mount reads none. It delivers one instruction,
// which needs no sandbox, and this agent declares none.
export default agentPlugin({ plugin: changelogPlugin })
```

The first mount's `readInput` keeps two jobs apart. The host observes and
declares what is true of itself: `declaredDependencies` reads which packages
`web/package.json` declares, and `{ state: 'unavailable' }` says that this
agent supplies no test tool. A host that supplies one names it, and a host that
cannot tell says `unknown`. The plugin's `testingInput` interprets those
observations into the input its plugin takes. Which test runner the
dependencies mean is decided there, in the plugin's package.

The host also decides what a broken workspace means. A `readInput` that throws
fails the turn before the model is asked anything, so a host that throws on a
malformed `package.json` leaves its agent unable to repair that file. The
example's reader reports such a file as unknown dependencies and throws only
when the sandbox itself cannot be read.

## What a turn does

When a turn starts, each mount does this, in order. Any step that fails fails
the turn before a model request is made, and the mount publishes nothing new.

1. Calls `readInput`.
2. Validates the result with `inputSchema`. The schema must validate
   synchronously; see [Input](#input). What it returns is the input from here
   on, so a schema that strips undeclared fields or applies defaults does so
   now.
3. Requires that input to be JSON exactly as it is, then copies and freezes it.
4. Calls the plugin's synchronous `prepare` with that value.
5. Checks what the plugin prepared against what eve can deliver. One thing is
   beyond this check: whether a skill's name still fits once eve has prefixed
   it with the mount's. See [Limits](#limits).
6. Asks for the session's sandbox if a selected skill has supporting files.
7. Calls `onPrepared`, if the mount set it.
8. Publishes the result for the turn.

The instructions and skills the mount contributes to the turn come from what
step 8 published. A change to the workspace during a turn is picked up by the
next turn's `readInput`.

### Input

The value the plugin prepares from is the value the session keeps: the same
frozen object, stored as JSON. Nothing is adjusted after the plugin has seen it.
So step 3 refuses anything JSON would store differently, before step 4:
`undefined` (including a field explicitly set to it), `NaN`, an infinity,
negative zero, a missing array element, a symbol or hidden key, a value that
contains itself, and anything that is not a plain object, plain array, string,
finite number, boolean or `null`. An instance of a class is not a plain object,
and an instance of an `Array` subclass is not a plain array. Each refusal names
where in the input the problem is. A plugin that tries to change its input fails
the turn.

The schema must answer synchronously. A schema whose `validate` returns a
promise, such as a Zod schema with an asynchronous refinement, is refused when
the turn starts, before the plugin prepares. The promise is not awaited. If it
later rejects, the adapter discards that rejection, so the refusal does not
leave an unhandled rejection that would end the agent's process. Glade's host
validates a plugin's input synchronously too, so a schema a plugin publishes
behaves the same in both. The `InputSchema` type cannot say this: it follows
Standard Schema, where `validate` is typed to return a result or a promise of
one, and every Zod schema declares that type. An ordinary Zod schema, like the
testing example's, returns its result directly.

The adapter can only discard the promise it is handed. Zod 4.3.6 is a known
case beyond that: when an asynchronous check in a schema throws, Zod's
`validate` abandons a rejected promise of its own before it returns, and that
ends the process whatever the caller does. A check that answers `false` does
not. Keep a plugin's input schema synchronous.

### Types

The mount's types relate its options to the plugin being mounted, using the
declarations the plugin package ships. They refuse a `readInput` that returns
another shape, a helper or schema from another version of the plugin whose
input differs, a schema that does not say what it validates, an input-taking
plugin without both options, and a plugin without input given either.

Types cannot check a value the host does not type. A `readInput` that returns
`any`, such as parsed JSON, compiles. The schema is required for that case: it
refuses the value when the turn starts.

Whether a plugin takes input is something only the types know. A built artifact
does not say, and the adapter does not guess from how `prepare` is declared.
When the agent runs, a mount with both options has its input read, checked and
passed to `prepare`; a mount with neither has `prepare` called without an
argument. So a mount written without type checking can give a plugin that
takes none an input it ignores, or leave out both options for a plugin that
needs one, which then prepares from nothing.

### Naming the types

The package's root exports the mount factory and nothing else. The types a
host's own helpers need are exported from `@gladeai/agent-plugins-eve/types`.
This is `agent/lib/mount-helpers.ts` from the agent this package is qualified
with:

<!-- from test/consumer/workspace-agent/agent/lib/mount-helpers.ts -->

```ts
import type {
  AgentPluginMount,
  InputSchema,
  JsonValue,
  PreparedReceipt,
  ReadInput,
} from '@gladeai/agent-plugins-eve/types'
import * as testingPlugin from 'testing-guidance/artifact'
import {
  testingInput,
  testingInputSchema,
  type TestingInput,
} from 'testing-guidance/input'

// A reader and an observer written once and shared between mounts.
export const readTesting: ReadInput<TestingInput> = async (ctx) =>
  testingInput([ctx.session.id], { state: 'unknown' })

export function report(receipt: PreparedReceipt): void {
  const input: JsonValue | undefined = receipt.input
  console.info(receipt.turnId, receipt.plugin.name, input, receipt.skills)
}

// The plugin's schema, named by the type the mount expects of it.
export const schema: InputSchema<TestingInput> = testingInputSchema

// A mount's options, ready for `agentPlugin(options)` in a mount file.
export const options: AgentPluginMount<TestingInput> = {
  plugin: testingPlugin,
  inputSchema: schema,
  readInput: readTesting,
  onPrepared: report,
}
```

| Type                                    | What it is                                                           |
| --------------------------------------- | -------------------------------------------------------------------- |
| `AgentPluginMount<Input>`               | The options `agentPlugin` takes for a plugin whose input is `Input`. |
| `ReadInput<Input>`                      | A `readInput` function.                                              |
| `InputSchema<Output>`                   | A Standard Schema whose `validate` reports `Output`.                 |
| `InputSchemaResult`, `InputSchemaIssue` | What such a schema's `validate` returns.                             |
| `PreparedReceipt`                       | What `onPrepared` receives.                                          |
| `JsonValue`                             | The input as the session keeps it.                                   |

A plugin whose input type is `any` or `never` is treated as taking input, and
needs both options. That is what a plugin's type becomes when its declarations
do not resolve, and it must not pass for a plugin that takes none.

### Type-checking a mount

The types need nothing beyond the `tsconfig.json` that `eve init` writes:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "esnext",
    "moduleResolution": "bundler",
    "types": ["node"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["agent/**/*.ts", "evals/**/*.ts"]
}
```

With it, `tsc` exits 0 on the mounts that should compile and reports an error
for each one that should not. Both sets are in
`test/consumer/workspace-agent/types/`, checked against the installed packages.

Keep `skipLibCheck` on, as that configuration has it. With it off, `tsc` also
checks the declaration files of the agent's dependencies, and exits non-zero
whatever the mounts say. With this configuration and only that option changed,
the one error is in `@ai-sdk/provider` 4.0.38, which `ai` depends on. Under
stricter options, `ai` 7.0.172, `@ai-sdk/provider-utils` and eve 1.1.0 report
errors too. The qualification also runs such a stricter configuration and
requires that none of its errors is in a mount or in these packages'
declarations. That is a count of filtered errors, not a clean compile.

### Reports

Nothing is logged or reported unless a mount sets `onPrepared`. It receives the
session and turn, the plugin's identity, the input, how many instructions the
mount delivers and which skills:

```ts
onPrepared(receipt) {
  console.info(`[agent-plugin] ${JSON.stringify(receipt)}`)
}
```

The input is in the report, so decide where it may be written. `onPrepared`
runs before the mount publishes. If it throws or rejects, the turn fails and the
mount publishes nothing for it. The report is a frozen copy: editing it throws,
and nothing done to it changes what the mount publishes. Copy it to change it.
A report says what this mount was about to deliver. It does not say that the
turn ran, or that the agent's other mounts prepared.

## What is delivered, and what is refused

Each prepared instruction becomes part of the agent's instructions. Each
available skill becomes an eve skill that the model loads as
`<mount>__<skill>`.

The adapter gives eve what the plugin prepared: the skill's description, the
text of its `SKILL.md`, and each supporting file as bytes. eve writes the files
into the sandbox, in a directory named `<mount>__<skill>`.

- **Supporting files** are installed with the bytes the plugin prepared. The
  qualification compares their hashes after each turn that completes.
- **`SKILL.md`** is written by eve from the text. For the testing example's
  skill, the installed file had the prepared bytes, which for that skill are
  the authored ones. That is what eve 1.1.0 did with this skill, not something
  the adapter promises for every skill.
- **Names.** Only the directory and the name the model uses carry the mount's
  prefix. The `name` inside `SKILL.md` stays the one the author wrote:
  `web__add-a-test/SKILL.md` says `name: add-a-test`.

A plugin that prepares something eve cannot deliver fails the turn. Nothing is
dropped to make the rest fit:

- **Catalog-dependent guidance.** It needs a skill catalog this adapter does not
  bind.
- **A skill that excludes model invocation.** eve lets the model load any listed
  or searchable skill, so the restriction could not be kept. The adapter reads
  each `SKILL.md` itself, with the contract's strict reader, and compares it
  with what the plugin reported. A `disable-model-invocation` it cannot read as
  a YAML boolean is an error; it is never taken as absent. An artifact built
  with an older, more lenient library is held to the same rule.
- **Anything the adapter does not know.** An unrecognized field on the prepared
  plugin, an instruction, a skill or a file.
- **A skill eve could not install.** A name outside eve's grammar or longer
  than 61 characters, a repeated name, files that are not one valid tree inside
  the skill, a missing or non-UTF-8 `SKILL.md`, a file without the digest of
  its bytes or whose bytes do not match it, or metadata that disagrees with the
  skill's own `SKILL.md`.

A skill the plugin marks unavailable is not delivered and is not an error.

### Supporting files need a sandbox

eve installs a skill's supporting files in the session's sandbox, and skips
them without an error when the agent has none. A mount whose selected skills
have supporting files therefore asks for the sandbox itself, with the same
`ctx.getSandbox()` any hook has, and fails the turn if eve cannot supply one. A
mount that delivers only instructions, or skills that are only a `SKILL.md`,
never asks, so it works in a session whose sandbox is absent or cannot start.

An agent that declares no sandbox is not thereby without one. In eve 1.1.0 it
falls back to a default provider, which needs the `just-bash` package. Where
that package is installed, the mount gets a sandbox and the turn continues.
Where it is not, acquiring the sandbox fails, and a mount with supporting files
fails the turn as a hook failure, with eve's reason attached, before any model
request. The qualification runs the second case.

## Limits

These are the behavior of this version, observed with eve 1.1.0.

- **A plugin version is part of the agent's build.** The mount imports the
  artifact, so a new plugin version is adopted when the agent is rebuilt with
  it, not during a running turn.
- **Each mount publishes on its own.** If one mount's preparation fails a turn,
  another mount that had already prepared stays published for that turn. There
  is no transaction across mounts and nothing is rolled back. eve makes no model
  request in such a turn, and the next turn prepares every mount again.
- **The turn stamp records preparation.** A mount refuses to contribute from a
  snapshot prepared for any other turn than the session's latest. A matching
  stamp means the mount prepared that turn, not that the turn succeeded.
- **A sandbox that is present at the start can fail later.** The check in step 6
  is made once, as the turn starts. Installing files remains eve's.
- **A skill name must fit with its mount's.** eve names a mounted skill
  `<mount>__<skill>` and allows 64 characters for the whole. The adapter refuses
  a skill name longer than 61 characters, which fits no mount. It cannot check
  the rest: eve's public API does not tell an extension its mount name. eve
  checks the combined name when it evaluates the mount's skills, which is after
  the mount has published for the turn. So a 50-character skill name under a
  16-character mount name passes the adapter and is then refused by eve. Keep
  mount names short.
- **Whether a plugin takes input is checked by types only.** See
  [Types](#types). The artifact format does not say, so nothing checks it when
  the agent runs.
- **Not qualified:** a process restart, a deployment, a real sandbox provider
  and a real model.

## The example's workspace reader

`declaredDependencies`, which the first mount above calls, is that agent's own
code in `agent/lib/workspace.ts`. It reads a `package.json` through the sandbox
eve gives the hook. A missing, oversized or malformed manifest returns
`undefined` and logs why, and the plugin's `testingInput` reads `undefined` as
an unknown runner. A sandbox that cannot be read throws, which fails the turn.
This is that file, whole:

<!-- from test/consumer/workspace-agent/agent/lib/workspace.ts -->

```ts
/** The part of an eve sandbox this reads. */
export interface ManifestReader {
  readFile(options: {
    path: string
  }): PromiseLike<ReadableStream<Uint8Array> | null>
}

const MANIFEST_LIMIT_BYTES = 1024 * 1024

/**
 * The dependency names a workspace package declares, or `undefined` when the
 * workspace does not say.
 *
 * A missing, oversized or malformed manifest is a state of the workspace, not
 * a failure of the host: the agent may be there to repair it. Those cases
 * return `undefined` and log why. A sandbox that cannot be read at all is a
 * host failure, and that error is left to propagate.
 */
export async function declaredDependencies(
  workspace: ManifestReader,
  manifestPath = 'package.json',
): Promise<readonly string[] | undefined> {
  const unknown = (reason: string): undefined => {
    console.warn(
      `[workspace] ${JSON.stringify({ dependencies: 'unknown', manifest: manifestPath, reason })}`,
    )
    return undefined
  }

  const source = await readBounded(workspace, manifestPath)
  if (source === null) return unknown('there is no manifest')
  if (source === 'too-large') {
    return unknown(`the manifest is larger than ${MANIFEST_LIMIT_BYTES} bytes`)
  }

  let manifest: unknown
  try {
    manifest = JSON.parse(source.text)
  } catch {
    return unknown('the manifest is not valid JSON')
  }
  if (!isRecord(manifest)) return unknown('the manifest is not a JSON object')

  const names: string[] = []
  for (const group of ['dependencies', 'devDependencies']) {
    const declared = manifest[group]
    if (declared === undefined) continue
    if (!isRecord(declared)) return unknown(`${group} is not a JSON object`)
    names.push(...Object.keys(declared))
  }
  return names
}

/** Reads at most the limit, so an unexpectedly large file is never held in memory whole. */
async function readBounded(
  workspace: ManifestReader,
  path: string,
): Promise<{ readonly text: string } | 'too-large' | null> {
  const stream = await workspace.readFile({ path })
  if (stream === null) return null
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MANIFEST_LIMIT_BYTES) {
      await reader.cancel()
      return 'too-large'
    }
    chunks.push(value)
  }
  return { text: Buffer.concat(chunks).toString('utf8') }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
```

## Development

This package installs on its own, apart from the Glade workspace; see
`pnpm-workspace.yaml`. From this directory:

- `pnpm install`, then `pnpm build` runs `eve extension build` into `dist/`.
- `pnpm check` type-checks the extension, tests and scripts. `pnpm test` runs
  the tests against the built `dist/`, so build first. One test holds the code
  blocks above to the consumer files they are copied from. Another holds this
  package's versions, the install example above and the vendored contract
  archive to each other; see
  [Agent Plugin package versions](https://github.com/vercel-labs/glade/blob/4649189df93a7d95f0f7c331bcc067801b48185e/documentation/contributing/agent-plugins-versions.md).
- `pnpm lint` and `pnpm format:check` apply the repository's Oxlint and Oxfmt
  configuration.
- `node scripts/pack-archives.ts <new directory>` builds and packs this
  adapter, the contract and three real plugin packages, and audits each
  archive. It requires the contract archive Glade vendors to have the contents
  of a fresh pack of `packages/agent-plugins`, and records the hash of every
  source file each archive was built from. It needs `examples/testing-plugin`
  installed.
- `node scripts/qualify.ts <archives> <new directory>` installs those archives
  and eve from the registry into a clean consumer outside this repository. It
  checks that each installed file has its archive's hash, the dependency
  closure and the import graph. It type-checks the mounts that must and must
  not compile against the installed declarations, with the `eve init`
  configuration and again with a stricter one. Then it runs three agents with a
  scripted model in `eve dev`, four runs in all, and exits non-zero if any run
  fails. No provider request is made.
- `node scripts/source-receipt.ts <archives>` reports whether the source files
  still have the hashes recorded when those archives were built.
