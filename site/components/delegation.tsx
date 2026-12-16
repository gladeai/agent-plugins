'use client'

import { ArrowRight, Check, Copy, Files, GitBranch, Laptop, Monitor, Terminal } from 'lucide-react'
import { useState } from 'react'

const setup = 'npx -y @gladeai/agent-plugins-board@latest setup'

export function SetupCommand() {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(setup)
      setStatus('Copied')
    } catch {
      setStatus('Select the command to copy it manually.')
    }
  }
  return (
    <div className="relative mt-8 flex w-fit items-center gap-3 rounded-lg border border-gray-alpha-400 bg-background-100 py-1.5 pr-1.5 pl-4 shadow-xs">
      <Terminal className="hidden shrink-0 text-gray-900 md:block" size={16} />
      <code className="text-[13px] break-all select-all">{setup}</code>
      <button className="rounded-md p-2 hover:bg-gray-200" aria-label="Copy setup command" onClick={copy} onBlur={() => setStatus('')}>
        {status === 'Copied' ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span role="status" className="absolute right-0 bottom-full mb-1 bg-background-200 text-xs">{status}</span>
    </div>
  )
}

const scenarios = [
  {
    label: 'Single Machine',
    start: { icon: Laptop, location: 'Mac · coordinator', title: 'Delegate', detail: 'CLI or MCP caller' },
    hub: 'Local SQLite', message: 'Assignment → verdict',
    end: { icon: Terminal, location: 'Same Mac · worker', title: 'Run a turn', detail: 'Local target + checkout' },
    note: 'Both processes run on one machine. The worker claims a task, then leaves its verdict for the caller to review.',
  },
  {
    label: 'Cross-Machine',
    start: { icon: Laptop, location: 'Mac · coordinator', title: 'Send a brief', detail: 'Project + target + machine ID' },
    hub: 'Hosted team', message: 'Thread + fenced lease',
    end: { icon: Monitor, location: 'Windows · worker', title: 'Run a turn', detail: 'Local sign-in + checkout' },
    note: 'Mac ↔ Windows works in either direction. The machines share a task thread, not a filesystem or a model sign-in.',
  },
  {
    label: 'Worktree Handoff',
    start: { icon: GitBranch, location: 'Windows · worker', title: 'Snapshot edits', detail: 'Detached Git worktree' },
    hub: 'Verdict attachment', message: 'base..snap · thin Git bundle',
    end: { icon: Files, location: 'Mac · reviewer', title: 'fetch → publish --pr', detail: 'Inspect locally before pushing' },
    note: 'fetch imports a local ref without switching branches. Only an explicit publish --pr pushes to origin and asks GitHub to open a pull request.',
  },
]

function Machine({ icon: Icon, location, title, detail }: typeof scenarios[number]['start']) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-gray-alpha-500 bg-background-200 p-5 text-center">
      <div className="mb-2 flex items-center gap-2 font-mono text-xs text-gray-900"><Icon size={16} />{location}</div>
      <strong className="font-medium tracking-tight">{title}</strong>
      <span className="text-xs text-gray-900">{detail}</span>
    </div>
  )
}

function Connector() {
  return (
    <div aria-hidden="true" className="relative flex h-9 items-center justify-center lg:h-auto">
      <div className="absolute h-full border-l border-dashed border-gray-600 lg:h-px lg:w-full lg:border-t lg:border-l-0" />
      <ArrowRight className="relative rotate-90 rounded-full bg-background-100 text-teal-900 lg:rotate-0" size={20} />
    </div>
  )
}

export function Topology() {
  const [selected, select] = useState(1)
  const scenario = scenarios[selected]
  return (
    <div className="panel">
      <div role="group" aria-label="Topology" className="flex flex-wrap gap-1 border-b border-gray-alpha-300 p-2">
        {scenarios.map(({ label }, i) => (
          <button key={label} aria-pressed={selected === i} onClick={() => select(i)}
            className="grow rounded-md px-3 py-2 text-sm font-medium text-gray-900 hover:bg-gray-100 aria-pressed:bg-gray-200 aria-pressed:text-gray-1000 md:grow-0">
            {label}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        <div className="grid-paper grid items-center p-5 lg:grid-cols-[1fr_7%_1fr_7%_1fr] lg:px-10 lg:py-14">
          <Machine {...scenario.start} />
          <Connector />
          <div className="flex flex-col items-center gap-2 rounded-xl bg-gray-1000 px-2 py-5 text-background-100 shadow-md">
            <span className="mb-2 font-mono text-xs opacity-80">{scenario.hub}</span>
            <a href="https://vercel.com/docs/board" className="font-medium">▲ board</a>
            <span className="font-mono text-xs">{scenario.message}</span>
          </div>
          <Connector />
          <Machine {...scenario.end} />
        </div>
        <p className="border-t border-gray-alpha-300 px-5 py-4 text-sm leading-relaxed text-gray-900">{scenario.note}</p>
      </div>
    </div>
  )
}

const frames = [
  {
    kind: 'assignment', actor: 'Coordinator', state: 'ready',
    data: {
      assignmentId: 'assign-42',
      project: { name: 'example/app', workspaceMode: 'worktree' },
      target: { profile: 'personal-codex', constraints: { machine: 'win:studio' } },
      brief: { summary: 'Fix path handling on Windows.' },
      reviewPolicy: 'independent_review',
    },
    note: 'The coordinator pins the Windows machine. Its local project mapping determines where the worker finds the code.',
  },
  {
    kind: 'delivery', actor: 'Worker', state: 'claimed',
    data: {
      assignmentId: 'assign-42', attemptId: 'attempt-1', transportState: 'started',
      attested: { machine: 'win:studio', host: 'codex', capabilities: { steering: false } },
    },
    note: 'The worker records started before dispatch. If the connection drops now, a replacement must reconcile the attempt rather than send the same prompt again.',
  },
  {
    kind: 'verdict', actor: 'Worker', state: 'awaiting_review',
    data: {
      assignmentId: 'assign-42', attemptId: 'attempt-1', contributionId: 'change-1',
      outcome: 'completed_turn', hasWrittenReply: true,
      checkpoint: { attachmentId: 'bundle-1', baseOid: 'bf201ac…', commitOid: 'a84812e…', files: ['src/paths.ts'] },
    },
    note: 'Message msg-3 carries the checkpoint. The turn ended, but the task is on hold. Fetch the bundle and inspect the diff before reviewing.',
  },
  {
    kind: 'review', actor: 'Coordinator', state: 'completed',
    data: {
      assignmentId: 'assign-42', contributionId: 'change-1', verdictMessageId: 'msg-3',
      decision: 'accepted', notes: 'Verified the diff and tested both path separators.',
    },
    note: 'Acceptance settles this task. It does not publish the checkpoint. A needs_followup decision would instead start another round on this thread.',
  },
]

export function ThreadInspector() {
  const [selected, select] = useState(2)
  const frame = frames[selected]
  return (
    <div className="panel grid md:grid-cols-[minmax(200px,30%)_1fr]">
      <div className="grid grid-cols-2 gap-1 border-b border-gray-alpha-300 p-2 md:flex md:flex-col md:border-r md:border-b-0 md:p-4" role="group" aria-label="Example thread messages">
        {frames.map(({ kind, actor }, i) => (
          <button key={kind} aria-pressed={selected === i} onClick={() => select(i)}
            className="flex items-center gap-3 rounded-lg p-3 text-left text-sm hover:bg-gray-100 aria-pressed:bg-teal-100 aria-pressed:text-teal-900">
            <span className="hidden font-mono text-xs md:inline">0{i + 1}</span>
            <span><span className="block font-medium capitalize">{kind}</span><span className="text-xs text-gray-900">{actor}</span></span>
          </button>
        ))}
      </div>
      <div aria-live="polite" className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-alpha-300 px-5 py-4 font-mono text-xs">
          <span>glade.{frame.kind}@1 <span className="text-gray-900">/ excerpt</span></span>
          <span className="rounded-full bg-teal-100 px-2 py-1 text-teal-900">{frame.state}</span>
        </div>
        <pre className="min-h-80 bg-background-200 p-5 text-[13px] leading-5 break-words whitespace-pre-wrap">
          <code>{JSON.stringify(frame.data, null, 2).split(/("\w+":)/).map((part, i) =>
            i % 2 ? <span key={i} className="text-teal-900">{part}</span> : part
          )}</code>
        </pre>
        <p className="border-t border-gray-alpha-300 px-5 py-4 text-sm leading-relaxed text-gray-900">{frame.note}</p>
      </div>
    </div>
  )
}
