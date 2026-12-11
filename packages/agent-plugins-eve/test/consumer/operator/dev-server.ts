// One `eve dev --no-ui` process for a consumer agent, run from the eve the agent
// installed, with everything it prints kept as evidence.
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'

const READY = /^\[DEV\] ready at (\S+?)\/?$/u
const STOP_GRACE_MS = 10_000

export interface PrintedLine {
  readonly index: number
  readonly text: string
}

export interface DevServer {
  readonly url: string
  /** How many lines the server has printed so far. */
  mark(): number
  /** The lines printed so far that `match` accepts. */
  printed(match: (text: string) => boolean): PrintedLine[]
  stop(): Promise<void>
}

/** The installed eve's command line, as `node <this> <arguments>`. */
export const eveCli = (agentRoot: string): string =>
  join(agentRoot, 'node_modules/eve/bin/eve.js')

/**
 * Starts the server with exactly `env` (nothing inherited) and resolves once it
 * accepts requests. `logPath` receives everything it prints.
 */
export async function startDevServer(options: {
  agentRoot: string
  env: Record<string, string>
  logPath: string
}): Promise<DevServer> {
  const port = await freePort()
  const child = spawn(
    process.execPath,
    [
      eveCli(options.agentRoot),
      'dev',
      '--no-ui',
      '--no-default-extensions',
      '--port',
      String(port),
    ],
    {
      cwd: options.agentRoot,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const log = createWriteStream(options.logPath)
  const lines: PrintedLine[] = []
  let ready: ((url: string) => void) | undefined
  const exited = new Promise<string>((settle) =>
    child.once('exit', (code, signal) => settle(String(code ?? signal))),
  )
  for (const stream of [child.stdout, child.stderr]) {
    let partial = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => {
      log.write(chunk)
      const parts = (partial + chunk).split('\n')
      partial = parts.pop() ?? ''
      for (const text of parts) {
        lines.push({ index: lines.length, text })
        const url = READY.exec(text)?.[1]
        if (url) ready?.(url)
      }
    })
  }

  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGINT')
      const graceful = await Promise.race([
        exited.then(() => true),
        new Promise<boolean>((settle) =>
          setTimeout(() => settle(false), STOP_GRACE_MS),
        ),
      ])
      if (!graceful) {
        child.kill('SIGKILL')
        await exited
      }
    }
    log.end()
    if (await accepts(port))
      throw new Error(
        `Port ${port} still accepts connections after eve dev stopped.`,
      )
  }

  try {
    const url = await new Promise<string>((settle, fail) => {
      ready = settle
      const timer = setTimeout(
        () =>
          fail(
            new Error(
              `eve dev was not ready after 180 s. See ${options.logPath}.`,
            ),
          ),
        180_000,
      )
      void exited.then((status) => {
        clearTimeout(timer)
        fail(
          new Error(
            `eve dev exited (${status}) before it was ready. See ${options.logPath}.`,
          ),
        )
      })
    })
    return {
      url,
      mark: () => lines.length,
      printed: (match) => lines.filter(({ text }) => match(text)),
      stop,
    }
  } catch (error) {
    await stop().catch(() => {})
    throw error
  }
}

function freePort(): Promise<number> {
  return new Promise((settle, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === 'object' && address
          ? settle(address.port)
          : fail(new Error('No free port.')),
      )
    })
  })
}

function accepts(port: number): Promise<boolean> {
  return new Promise((settle) => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      settle(true)
    })
    socket.once('error', () => settle(false))
  })
}
