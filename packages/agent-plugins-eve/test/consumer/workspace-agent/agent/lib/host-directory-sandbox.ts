import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  cp,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable, Writable } from 'node:stream'

import {
  defineSandboxProvider,
  SANDBOX_AGENT_ENV,
  SandboxSessionGoneError,
  type SandboxConnection,
} from 'eve/sandbox/provider'

/**
 * A sandbox that is a directory on this machine: `workspace/` is the
 * workspace root and `home/` is `$HOME`, where eve installs skill files.
 * Commands are real processes.
 *
 * Each start is a new instance with its own id, as a container would be, so eve can tell a
 * replacement sandbox from the one it wrote skill files into.
 *
 * It isolates files, not processes. File reads and writes are refused outside
 * the sandbox directory; a command can still reach anything this user can.
 * This agent therefore gives the model no shell. Use Docker or Vercel Sandbox for an
 * agent that runs arbitrary commands.
 */
export const HostDirectorySandbox = defineSandboxProvider({
  name: 'host-directory',
  environment(options: { readonly root: string }) {
    const templates = join(options.root, 'templates')
    const sessions = join(options.root, 'sessions')
    const sessionDirectory = (sessionId: string) =>
      join(
        sessions,
        createHash('sha256').update(sessionId).digest('hex').slice(0, 16),
      )

    return {
      async prepare(ctx) {
        const template = ctx.templateKey({ layout: 1 })
        const directory = join(templates, template)
        if (!(await exists(directory))) {
          await claim(directory, async (staging) => {
            await createLayout(staging)
            await ctx.populate(connect(staging))
          })
        }
        return { template }
      },
      async start(ctx, _open: undefined, artifact) {
        const directory = sessionDirectory(ctx.session.id)
        if (!(await exists(directory))) {
          await claim(directory, async (staging) => {
            await cp(join(templates, artifact.template), staging, {
              recursive: true,
            })
          })
        }
        return {
          connection: connect(directory),
          state: { directory, instance: randomUUID() },
        }
      },
      async resume(_ctx, _artifact, state) {
        if (!(await exists(state.directory))) {
          throw new SandboxSessionGoneError(
            `Sandbox directory ${state.directory} is gone.`,
          )
        }
        return connect(state.directory)
      },
      async onSessionEnd(ctx, state) {
        await rm(state?.directory ?? sessionDirectory(ctx.session.id), {
          force: true,
          recursive: true,
        })
      },
    }
  },
})

/**
 * Builds `directory` in a staging sibling and renames it into place, so the
 * directory exists only once it is complete and concurrent builders agree on
 * one winner.
 */
async function claim(
  directory: string,
  build: (staging: string) => Promise<void>,
): Promise<void> {
  const staging = `${directory}.staging-${randomUUID()}`
  await mkdir(dirname(directory), { recursive: true })
  try {
    await build(staging)
    await rename(staging, directory)
  } catch (error) {
    await rm(staging, { force: true, recursive: true })
    if (!(await exists(directory))) throw error
  }
}

async function createLayout(directory: string): Promise<void> {
  await mkdir(join(directory, 'workspace'), { recursive: true })
  await mkdir(join(directory, 'home'), { recursive: true })
}

function connect(directory: string): SandboxConnection {
  const home = join(directory, 'home')
  const inside = (path: string): string => {
    const resolved = resolve(path)
    if (resolved !== directory && !resolved.startsWith(`${directory}${sep}`)) {
      throw new Error(`${path} is outside this sandbox (${directory}).`)
    }
    return resolved
  }

  return {
    workspaceRoot: join(directory, 'workspace'),
    async spawn({ command, env, signal, stdin, workingDirectory }) {
      const child = spawn('bash', ['-lc', command], {
        cwd: inside(workingDirectory),
        detached: true,
        env: {
          PATH: process.env.PATH,
          ...SANDBOX_AGENT_ENV,
          ...env,
          HOME: home,
        },
        stdio: [stdin === true ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      })
      const exited = new Promise<{ exitCode: number }>((settle, fail) => {
        child.once('error', fail)
        child.once('exit', (code) => settle({ exitCode: code ?? 1 }))
      })
      const kill = async (): Promise<void> => {
        if (child.pid === undefined || child.exitCode !== null) return
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }
      signal?.addEventListener('abort', () => void kill(), { once: true })
      return {
        pid: child.pid,
        ...(child.stdin === null ? {} : { stdin: Writable.toWeb(child.stdin) }),
        stdout: Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>,
        stderr: Readable.toWeb(child.stderr!) as ReadableStream<Uint8Array>,
        wait: () => exited,
        kill,
      }
    },
    async readFile({ path }) {
      try {
        return await readFile(inside(path))
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
    async writeFiles({ files }) {
      for (const file of files) {
        const path = inside(file.path)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, file.content)
      }
    },
    async removePath({ force, path, recursive }) {
      await rm(inside(path), {
        force: force === true,
        recursive: recursive === true,
      })
    },
    async stop() {},
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
