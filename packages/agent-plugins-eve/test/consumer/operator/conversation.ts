// One conversation with a consumer agent served by `eve dev`: the session, each
// turn the operator sends the scripted model, and what can be read back about it.
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { eveCli, startDevServer, type DevServer } from './dev-server.ts'

const execFileAsync = promisify(execFile)
/** What a mount that sets `onPrepared` prints in these agents. */
const RECEIPT = '[agent-plugin] '

/** The scripted model's instructions for one turn: the tool calls to make, then the reply. */
export interface Plan {
  readonly calls: readonly { readonly name: string; readonly input: unknown }[]
  readonly reply: string
}

export interface Call {
  readonly kind: string
  readonly name: string
  readonly input: Record<string, unknown>
  outcome: string
  output?: Record<string, unknown>
  error?: { readonly message?: string }
}

export interface ModelRequest {
  readonly startedAt: number
  readonly systemInstructions: string | undefined
}

export interface Turn {
  readonly label: string
  readonly turnId: string
  readonly outcome: string
  readonly error:
    | { readonly code?: string; readonly message?: string }
    | undefined
  readonly reply: string
  readonly calls: readonly Call[]
  /** How many model requests the turn's event stream reported. */
  readonly modelRequestCount: number
  /** The model requests eve's local trace recorded, with the instructions each carried. */
  readonly requests: readonly ModelRequest[]
  /** What mounts that opted in reported during this turn. */
  readonly receipts: readonly Record<string, unknown>[]
  /** Everything the server printed during this turn. */
  readonly printed: readonly string[]
}

export interface Conversation {
  readonly server: DevServer
  turn(label: string, plan: Plan): Promise<Turn>
  close(): Promise<void>
}

interface StreamedEvent {
  readonly type: string
  readonly data: Record<string, any>
}

export async function openConversation(options: {
  agentRoot: string
  env: Record<string, string>
  evidence: string
}): Promise<Conversation> {
  const { agentRoot, env, evidence } = options
  await mkdir(join(evidence, 'turns'), { recursive: true })
  const server = await startDevServer({
    agentRoot,
    env,
    logPath: join(evidence, 'dev-server.log'),
  })
  // The client the agent's own eve installation ships.
  const { Client } = (await import(
    pathToFileURL(
      createRequire(join(agentRoot, 'package.json')).resolve('eve/client'),
    ).href
  )) as typeof import('eve/client')
  const { session } = await new Client({
    baseUrl: server.url,
  }).sessions.create()

  return {
    server,
    async turn(label, plan) {
      const mark = server.mark()
      const delivery = await session.send(
        JSON.stringify({ id: label, ...plan }),
      )
      const events: StreamedEvent[] = []
      for await (const event of delivery.stream({
        signal: AbortSignal.timeout(180_000),
      }))
        events.push(event as StreamedEvent)
      const started = events.find(
        (event) =>
          event.type === 'turn.started' &&
          event.data.cause?.deliveryId === delivery.deliveryId,
      )
      const settled = events.find(
        (event) =>
          event.type === 'turn.settled' &&
          event.data.turnId === started?.data.turnId,
      )
      if (!started || !settled)
        throw new Error(
          `${label}: the delivery settled without a turn of its own.`,
        )
      const replyParts = new Set<string>(settled.data.reply ?? [])
      const modelRequestCount = events.filter(
        (event) => event.type === 'model.requested',
      ).length
      const printed = server
        .printed(() => true)
        .filter(({ index }) => index >= mark)
        .map(({ text }) => text)
      const turn: Turn = {
        label,
        turnId: started.data.turnId,
        outcome: settled.data.outcome,
        error: settled.data.error,
        reply: events
          .filter(
            (event) =>
              event.type === 'content.completed' &&
              replyParts.has(event.data.partId),
          )
          .map((event) => String(event.data.value))
          .join('\n'),
        calls: callsOf(events),
        modelRequestCount,
        requests: await modelRequests({
          agentRoot,
          env,
          traceId: started.data.trace?.traceId,
          expected: modelRequestCount,
        }),
        receipts: printed
          .filter((text) => text.startsWith(RECEIPT))
          .map((text) => JSON.parse(text.slice(RECEIPT.length))),
        printed,
      }
      await writeFile(
        join(evidence, 'turns', `${label}.events.jsonl`),
        events.map((event) => JSON.stringify(event)).join('\n') + '\n',
      )
      await writeFile(
        join(evidence, 'turns', `${label}.json`),
        JSON.stringify(turn, null, 2) + '\n',
      )
      console.log(
        `${label}: ${turn.outcome}; ${modelRequestCount} model requests; ${turn.calls.length} calls`,
      )
      return turn
    },
    close: () => server.stop(),
  }
}

/** The turn's calls in the order the model requested them, each with how it ended. */
function callsOf(events: readonly StreamedEvent[]): Call[] {
  const calls = new Map<string, Call>()
  for (const { type, data } of events) {
    if (type === 'call.requested')
      calls.set(data.callId, {
        kind: data.capability.kind,
        name: data.capability.name,
        input: data.input,
        outcome: 'unsettled',
      })
    const call = type === 'call.settled' ? calls.get(data.callId) : undefined
    if (call) {
      call.outcome = data.outcome
      call.output = data.output
      call.error = data.error
    }
  }
  return [...calls.values()]
}

/**
 * The model requests of one turn, read from eve's local trace of it. Waits for the
 * trace to hold as many requests as the turn's stream reported.
 */
async function modelRequests(options: {
  agentRoot: string
  env: Record<string, string>
  traceId: string | undefined
  expected: number
}): Promise<ModelRequest[]> {
  const { agentRoot, env, traceId, expected } = options
  if (traceId === undefined || expected === 0) return []
  let requests: ModelRequest[] = []
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const { stdout } = await execFileAsync(
      process.execPath,
      [eveCli(agentRoot), 'traces', 'show', traceId, '--json'],
      { cwd: agentRoot, env, maxBuffer: 256 * 1024 * 1024 },
    ).catch(() => ({ stdout: '[]' }))
    const [trace] = JSON.parse(stdout) as [
      {
        spans?: { startTimeNs: string; attributes: Record<string, unknown> }[]
      }?,
    ]
    requests = (trace?.spans ?? [])
      .filter((span) => span.attributes['gen_ai.operation.name'] === 'chat')
      .map((span) => ({
        startedAt: Number(BigInt(span.startTimeNs) / 1_000_000n),
        systemInstructions: systemText(
          span.attributes['gen_ai.system_instructions'],
        ),
      }))
      .sort((left, right) => left.startedAt - right.startedAt)
    if (requests.length >= expected) break
    await new Promise((settle) => setTimeout(settle, 250))
  }
  return requests
}

function systemText(attribute: unknown): string | undefined {
  if (attribute === undefined) return undefined
  const parts = (
    typeof attribute === 'string' ? JSON.parse(attribute) : attribute
  ) as { content?: string }[]
  return parts.map((part) => part.content ?? '').join('\n')
}
