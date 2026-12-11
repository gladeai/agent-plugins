// Runs a consumer agent in a real `eve dev` server, with a scripted stand-in for
// the model, and checks what eve did with the mounted plugins. Everything here
// comes from the packages the consumer installed.
//
//   node operator/qualify.ts workspace [--cold]
//   node operator/qualify.ts notes
//   node operator/qualify.ts unsandboxed
//
// `--cold` sets EVE_DEFINITIONS_COLD=1, eve's development switch: before each
// turn step eve forgets the definition values it holds in memory for the session,
// so every instruction and skill is rebuilt from what the session saved.
//
// No provider request is made. Evidence is written to evidence/<scenario>/. Exit
// code 0 means every check passed.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openConversation, type Plan, type Turn } from './conversation.ts'
import { unavailableDefault } from './unavailable-default.ts'

const consumer = join(import.meta.dirname, '..')
const GUIDE = 'references/test-guide.md'
const scenarios = { workspace, notes, unsandboxed }
const scenario = process.argv[2] as keyof typeof scenarios
const cold = process.argv.includes('--cold')
if (!Object.hasOwn(scenarios, scenario)) {
  console.error(`Pass one of: ${Object.keys(scenarios).join(', ')}.`)
  process.exit(2)
}

interface Check {
  readonly id: string
  readonly statement: string
  readonly pass: boolean
  readonly detail: string
}
const checks: Check[] = []
const observations: Record<string, unknown> = {}
function check(
  id: string,
  statement: string,
  pass: unknown,
  detail = '',
): void {
  checks.push({ id, statement, pass: Boolean(pass), detail: String(detail) })
}

const name = cold ? `${scenario}-cold` : scenario
const evidence = join(consumer, 'evidence', name)
const runtime = join(consumer, '.runtime', name)
for (const directory of [evidence, runtime])
  await rm(directory, { recursive: true, force: true })
await mkdir(join(runtime, 'home'), { recursive: true })
await mkdir(join(runtime, 'sandboxes'), { recursive: true })
/** The environment every eve process gets: nothing inherited, no credentials. */
const env: Record<string, string> = {
  ...(await unavailableDefault(runtime)),
  HOME: join(runtime, 'home'),
  TMPDIR: process.env.TMPDIR ?? '/tmp',
  NODE_OPTIONS: `--max-old-space-size=2048 --import=${pathToFileURL(join(import.meta.dirname, 'record-resolutions.ts')).href}`,
  EVE_QUALIFICATION_RESOLUTIONS: join(evidence, 'contract-resolutions.jsonl'),
  EVE_TELEMETRY_DISABLED: '1',
  EVE_LOG_LEVEL: 'debug',
  EVE_QUALIFICATION_SANDBOX_ROOT: join(runtime, 'sandboxes'),
  ...(cold && { EVE_DEFINITIONS_COLD: '1' }),
}

const startedAt = new Date()
let failure: unknown
try {
  await scenarios[scenario]()
  await contractResolutions()
} catch (error) {
  failure = error
  console.error(error)
}
const failed = checks.filter(({ pass }) => !pass)
const passed = failure === undefined && failed.length === 0
const report = {
  scenario,
  cold,
  passed,
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  node: process.version,
  serverEnvironmentNames: Object.keys(env).sort(),
  failure:
    failure === undefined
      ? undefined
      : String((failure as Error)?.stack ?? failure),
  checks,
  observations,
}
await writeFile(
  join(evidence, 'report.json'),
  JSON.stringify(report, null, 2) + '\n',
)
await writeFile(
  join(evidence, 'SUMMARY.md'),
  [
    `# ${name}: ${passed ? 'passed' : 'FAILED'}`,
    '',
    `${checks.length - failed.length} of ${checks.length} checks passed.${failure === undefined ? '' : ` The run stopped: ${String(failure)}`}`,
    '',
    '| Check | Result | Detail |',
    '| --- | --- | --- |',
    ...checks.map(
      ({ id, statement, pass, detail }) =>
        `| \`${id}\` ${statement} | ${pass ? 'pass' : 'FAIL'} | ${detail.replaceAll('|', '\\|').replaceAll('\n', ' ')} |`,
    ),
    '',
  ].join('\n'),
)
console.log(
  passed
    ? `Passed: all ${checks.length} checks.`
    : `Failed: ${failed.map(({ id }) => id).join(', ') || String(failure)}`,
)
process.exit(passed ? 0 : 1)

// --- What the installed plugins prepare ------------------------------------

interface InstalledPlugin {
  readonly label: string
  readonly version: string | null
  prepare(input?: unknown): {
    readonly instructions: readonly { readonly text: string }[]
    readonly skills: readonly {
      readonly name: string
      readonly files: readonly { path: string; content: Uint8Array }[]
    }[]
  }
}

/** A module the agent installed, loaded the way the agent's own code resolves it. */
async function installed<T>(agentRoot: string, specifier: string): Promise<T> {
  const resolved = createRequire(join(agentRoot, 'package.json')).resolve(
    specifier,
  )
  return (await import(pathToFileURL(resolved).href)) as T
}

async function installedPlugin(
  agentRoot: string,
  packageName: string,
): Promise<InstalledPlugin> {
  const { artifact, prepare } = await installed<{
    artifact: { name: string; version: string | null }
    prepare: InstalledPlugin['prepare']
  }>(agentRoot, `${packageName}/artifact`)
  return {
    label: `${artifact.name}@${artifact.version}`,
    version: artifact.version,
    prepare,
  }
}

/** What a plugin delivers for one input: the instruction eve should carry and the guide it should install. */
function expectedFrom(plugin: InstalledPlugin, input?: unknown) {
  const prepared =
    input === undefined ? plugin.prepare() : plugin.prepare(input)
  const guide = prepared.skills[0]?.files.find((file) => file.path === GUIDE)
  const entrypoint = prepared.skills[0]?.files.find(
    (file) => file.path === 'SKILL.md',
  )
  return {
    label: plugin.label,
    input,
    instruction: prepared.instructions
      .map(({ text }) => text)
      .join('\n\n')
      .trim(),
    guideText: guide && new TextDecoder().decode(guide.content),
    guideSha256: guide && sha256(guide.content),
    /** The skill's `SKILL.md` as the plugin prepared it. */
    entrypointSha256: entrypoint && sha256(entrypoint.content),
    entrypointName:
      entrypoint &&
      /^name: (.+)$/m.exec(new TextDecoder().decode(entrypoint.content))?.[1],
  }
}
type Expected = ReturnType<typeof expectedFrom>

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

// --- Checks shared by the scenarios ----------------------------------------

/**
 * The adapter keeps `@gladeai/agent-plugins` as an installed dependency, so eve
 * leaves that import in what it compiles. Every such import the run's eve
 * processes resolved must have reached the contract this consumer installed.
 */
async function contractResolutions(): Promise<void> {
  const agentRoot = join(consumer, `${scenario}-agent`)
  const adapter = await realpath(
    join(agentRoot, 'node_modules/@gladeai/agent-plugins-eve'),
  )
  // pnpm installs a package's dependencies beside it.
  const contract = await realpath(join(adapter, '../agent-plugins'))
  const recorded = (
    await readFile(env.EVE_QUALIFICATION_RESOLUTIONS!, 'utf8').catch(() => '')
  )
    .split('\n')
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as { specifier: string; from?: string; to: string },
    )
  const reached = new Set<string>()
  const importers = new Set<string>()
  for (const { from, to } of recorded) {
    reached.add(await realpath(fileURLToPath(to)))
    if (from?.startsWith('file:'))
      importers.add(
        relative(consumer, fileURLToPath(from)).replace(
          /[0-9a-f]{40}\.mjs$/,
          '<hash>.mjs',
        ),
      )
  }
  const root = await realpath(consumer)
  check(
    'contract.resolved',
    'Every import of @gladeai/agent-plugins that the run resolved reached the contract package installed in this consumer.',
    recorded.length > 0 &&
      [...reached].every((file) => file.startsWith(`${contract}${sep}`)) &&
      contract.startsWith(`${root}${sep}`),
    `${recorded.length} resolutions, to ${[...reached].map((file) => relative(root, file)).join(', ')}`,
  )
  observations.contractResolutions = {
    count: recorded.length,
    contract: relative(root, contract),
    version: (
      JSON.parse(await readFile(join(contract, 'package.json'), 'utf8')) as {
        version: string
      }
    ).version,
    files: [...reached].map((file) => relative(contract, file)).sort(),
    importers: [...importers].sort(),
  }
}

function carriedEveryRequest(
  turn: Turn,
  instruction: string,
): [boolean, string] {
  const carrying = turn.requests.filter((request) =>
    request.systemInstructions?.includes(instruction),
  ).length
  return [
    turn.requests.length === turn.modelRequestCount &&
      turn.requests.length > 0 &&
      carrying === turn.requests.length,
    `${carrying} of ${turn.requests.length} traced requests (the stream reported ${turn.modelRequestCount})`,
  ]
}

function failedBeforeAnyModelRequest(
  turn: Turn,
  what: string,
  message: RegExp,
): void {
  check(
    `${turn.label}.failed`,
    `${what} fails the turn as a hook failure that says why.`,
    turn.outcome === 'failed' &&
      turn.error?.code === 'HOOK_FAILED' &&
      message.test(turn.error.message ?? ''),
    `${turn.outcome}: ${turn.error?.code} ${turn.error?.message}`,
  )
  check(
    `${turn.label}.no-model-request`,
    'The failed turn made no model request.',
    turn.modelRequestCount === 0,
    `${turn.modelRequestCount} model requests`,
  )
}

// --- Scenarios --------------------------------------------------------------

/**
 * One conversation with the agent that mounts two versions of the testing plugin:
 * `web` is testing-guidance 0.1.0, reads web/package.json through the plugin's
 * helper and reports what it prepares; `api` is 0.2.0, whose input has another
 * shape, and returns a host file untyped. Between turns the operator changes
 * the sandbox's workspace.
 */
async function workspace(): Promise<void> {
  const agentRoot = join(consumer, 'workspace-agent')
  const web = await installedPlugin(agentRoot, 'testing-guidance')
  const api = await installedPlugin(agentRoot, 'testing-guidance-next')
  const { testingInput } = await installed<{
    testingInput(dependencies: readonly string[], testing: unknown): unknown
  }>(agentRoot, 'testing-guidance/input')
  const expected = (dependencies: readonly string[], apiInput: unknown) => ({
    web: expectedFrom(
      web,
      testingInput(dependencies, { state: 'unavailable' }),
    ),
    api: expectedFrom(api, apiInput),
  })
  const apiFile = (runners: readonly string[]) => ({
    runners,
    testing: { state: 'unknown' },
  })
  const readBothGuides: Plan = {
    calls: ['web', 'api'].flatMap((mount) => [
      { name: 'eve__skill', input: { name: `${mount}__add-a-test` } },
      {
        name: 'read_file',
        input: {
          filePath: `$HOME/.agents/skills/${mount}__add-a-test/${GUIDE}`,
        },
      },
    ]),
    reply: 'Read both testing guides.',
  }
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

  const conversation = await openConversation({ agentRoot, env, evidence })
  try {
    const sandbox = async () => {
      const sessions = join(runtime, 'sandboxes/sessions')
      const [session, ...others] = (await readdir(sessions)).filter(
        (entry) => !entry.includes('.staging-'),
      )
      if (!session || others.length > 0)
        throw new Error(`Expected one sandbox session under ${sessions}.`)
      return {
        workspace: (path: string) => join(sessions, session, 'workspace', path),
        guide: (skill: string) =>
          join(sessions, session, 'home/.agents/skills', skill, GUIDE),
        entrypoint: (skill: string) =>
          join(sessions, session, 'home/.agents/skills', skill, 'SKILL.md'),
      }
    }

    /** A turn in which both mounts prepared and the model loaded both skills and read both guides. */
    const delivered = async (turn: Turn, want: Record<string, Expected>) => {
      check(
        `${turn.label}.completed`,
        'The turn completed.',
        turn.outcome === 'completed',
        turn.outcome === 'completed'
          ? turn.reply
          : `${turn.outcome}: ${turn.error?.message}`,
      )
      const [receipt, ...extra] = turn.receipts
      check(
        `${turn.label}.receipt`,
        'Only the web mount, which set onPrepared, reported: once, for this turn, with the input the plugin prepared from.',
        receipt !== undefined &&
          extra.length === 0 &&
          receipt.mount === 'web' &&
          receipt.turnId === turn.turnId &&
          (receipt.plugin as { version?: string }).version === web.version &&
          JSON.stringify(receipt.input) === JSON.stringify(want.web?.input) &&
          JSON.stringify(receipt.skills) === '["add-a-test"]',
        JSON.stringify(turn.receipts),
      )
      for (const [mount, wanted] of Object.entries(want)) {
        check(
          `${turn.label}.${mount}.instruction`,
          `Every model request carried what ${wanted.label} prepares from the ${mount} mount's input.`,
          ...carriedEveryRequest(turn, wanted.instruction),
        )
        const skill = `${mount}__add-a-test`
        const loaded = turn.calls.find(
          (call) => call.kind === 'skill' && call.name === skill,
        )
        const read = turn.calls.find(
          (call) =>
            call.name === 'read_file' &&
            String(call.input.filePath).includes(`/${skill}/`),
        )
        check(
          `${turn.label}.${mount}.skill`,
          `The model's request to load ${skill} completed.`,
          loaded?.outcome === 'completed',
          loaded?.outcome ?? 'not called',
        )
        check(
          `${turn.label}.${mount}.guide-read`,
          `read_file returned ${wanted.label}'s guide from ${skill}.`,
          read?.outcome === 'completed' &&
            withoutLineNumbers(read.output?.content) ===
              wanted.guideText?.trimEnd(),
          read?.outcome ?? 'not called',
        )
        const onDisk = await readFile((await sandbox()).guide(skill)).then(
          sha256,
          () => 'absent',
        )
        check(
          `${turn.label}.${mount}.guide-installed`,
          `The guide in the sandbox for ${skill} is ${wanted.label}'s when the turn ends.`,
          onDisk === wanted.guideSha256,
          `sha256 ${onDisk}`,
        )
        // eve writes this file from the text the adapter gives it. For this
        // skill it came out as the bytes the plugin prepared, under the
        // skill's own name: only the directory carries the mount's name.
        const installedEntrypoint = await readFile(
          (await sandbox()).entrypoint(skill),
        ).catch(() => undefined)
        const installedName =
          installedEntrypoint &&
          /^name: (.+)$/m.exec(
            new TextDecoder().decode(installedEntrypoint),
          )?.[1]
        check(
          `${turn.label}.${mount}.entrypoint-installed`,
          `For this skill, the SKILL.md eve wrote under ${skill} has the bytes ${wanted.label} prepared, and names the skill ${wanted.entrypointName}.`,
          installedEntrypoint !== undefined &&
            sha256(installedEntrypoint) === wanted.entrypointSha256 &&
            installedName === wanted.entrypointName &&
            installedName !== skill,
          `sha256 ${installedEntrypoint && sha256(installedEntrypoint)}; name: ${installedName}`,
        )
      }
    }

    // Turn 1. Each mount prepares from what the workspace holds.
    await delivered(
      await conversation.turn('turn-1', readBothGuides),
      expected(['vitest'], apiFile(['jest'])),
    )

    // Turn 2. The web package gained Jest between turns; the web mount adopts it.
    await writeFile(
      (await sandbox()).workspace('web/package.json'),
      json({
        private: true,
        devDependencies: { vitest: '4.1.0', jest: '1.0.0' },
      }),
    )
    await delivered(
      await conversation.turn('turn-2', readBothGuides),
      expected(['vitest', 'jest'], apiFile(['jest'])),
    )

    // Turn 3. The host file now holds the input of the earlier version of the plugin.
    // The host returns it untyped, so only the 0.2.0 schema can refuse it.
    await writeFile(
      (await sandbox()).workspace('api/testing.json'),
      json({ runner: 'jest', testing: { state: 'unknown' } }),
    )
    const refused = await conversation.turn('turn-3', readBothGuides)
    failedBeforeAnyModelRequest(
      refused,
      'Input in the earlier version’s shape',
      /readInput returned input that Agent Plugin testing-guidance@0\.2\.0 does not accept: runners: /,
    )
    observations.receiptsInTheRefusedTurn = refused.receipts

    // Turn 4. The file is corrected, and the same conversation continues.
    await writeFile(
      (await sandbox()).workspace('api/testing.json'),
      json(apiFile(['vitest', 'jest'])),
    )
    await delivered(
      await conversation.turn('turn-4', readBothGuides),
      expected(['vitest', 'jest'], apiFile(['vitest', 'jest'])),
    )

    const versions = { web: web.label, api: api.label }
    check(
      'versions',
      'The two mounts are different versions of one plugin.',
      web.version === '0.1.0' && api.version === '0.2.0',
      JSON.stringify(versions),
    )
    observations.versions = versions
  } finally {
    await conversation.close()
  }
}

/**
 * Records how the session came to have no usable sandbox, and returns whether
 * it did. Neither of these agents declares one. That does not mean eve offers
 * none: eve 1.1.0 falls back to its default provider, which needs the
 * `just-bash` package. This project does not install it. The operator makes
 * Docker unavailable and refuses pnpm's attempted install, so the implicit
 * default is tried and fails to start on both macOS and Linux.
 */
function defaultSandboxFailedToStart(
  agentRoot: string,
  printed: (match: (text: string) => boolean) => { text: string }[],
): boolean {
  const declared = existsSync(join(agentRoot, 'agent/sandbox'))
  const [failure] = printed(
    (text) =>
      text.includes('failed to initialize sandbox template') &&
      text.includes('just-bash') &&
      text.includes('pnpm (exit 73)'),
  )
  const [refusal] = printed((text) =>
    text.includes('qualification: pnpm installation disabled'),
  )
  observations.sandbox = {
    declaredByTheAgent: declared,
    eveDefaultProvider: failure?.text ?? 'no failure was printed',
    installationRefusal: refusal?.text ?? 'no refusal was printed',
  }
  return !declared && failure !== undefined && refusal !== undefined
}

/**
 * The agent that declares no sandbox and mounts the plugin that takes no input.
 * The mount delivers one instruction, which needs no sandbox.
 */
async function notes(): Promise<void> {
  const agentRoot = join(consumer, 'notes-agent')
  const changelog = expectedFrom(
    await installedPlugin(agentRoot, 'changelog-guidance'),
  )
  const conversation = await openConversation({ agentRoot, env, evidence })
  try {
    for (const label of ['turn-1', 'turn-2']) {
      const turn = await conversation.turn(label, {
        calls: [],
        reply: 'Noted.',
      })
      check(
        `${label}.completed`,
        'The turn completed.',
        turn.outcome === 'completed',
        turn.outcome === 'completed'
          ? turn.reply
          : `${turn.outcome}: ${turn.error?.message}`,
      )
      check(
        `${label}.instruction`,
        `Every model request carried what ${changelog.label} prepares without input.`,
        ...carriedEveryRequest(turn, changelog.instruction),
      )
      check(
        `${label}.silent`,
        'The mount set no onPrepared, and nothing was reported.',
        turn.printed.every((text) => !text.includes('[agent-plugin]')),
        `${turn.printed.length} lines printed`,
      )
    }
    check(
      'no-usable-sandbox',
      'This agent declares no sandbox, and the default provider eve falls back to failed to start.',
      defaultSandboxFailedToStart(agentRoot, conversation.server.printed),
    )
  } finally {
    await conversation.close()
  }
}

/**
 * The agent that declares no sandbox and mounts a plugin whose skill has a
 * supporting file. The mount's `readInput` reads nothing from a sandbox, so the
 * adapter is what asks for one. eve tries its default provider, which fails to
 * start, and the hook fails the turn before any model request. Without the
 * adapter's request, eve would have skipped the file without an error.
 */
async function unsandboxed(): Promise<void> {
  const agentRoot = join(consumer, 'unsandboxed-agent')
  const conversation = await openConversation({ agentRoot, env, evidence })
  try {
    failedBeforeAnyModelRequest(
      await conversation.turn('turn-1', { calls: [], reply: 'Noted.' }),
      'A selected skill with a supporting file, in a session where acquiring a sandbox fails,',
      /Agent Plugin testing-guidance@0\.1\.0 selected the skill add-a-test, whose supporting files eve installs in the session's sandbox, and this session has no usable sandbox: /,
    )
    check(
      'no-usable-sandbox',
      'This agent declares no sandbox, and the default provider eve falls back to failed to start.',
      defaultSandboxFailedToStart(agentRoot, conversation.server.printed),
    )
  } finally {
    await conversation.close()
  }
}

/** read_file returns numbered lines (`12: text`); this is the text they number. */
function withoutLineNumbers(content: unknown): string | undefined {
  return typeof content === 'string'
    ? content.replace(/^\d+: /gmu, '').trimEnd()
    : undefined
}
