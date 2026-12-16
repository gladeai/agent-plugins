import { ArrowRight, ArrowUpRight } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { SetupCommand, ThreadInspector, Topology } from '@/components/delegation'
import { TerminalPair } from '@/components/terminal-pair'
import { pages } from '@/content/docs/meta.json'
import { description, title } from '@/geistdocs'
import { source } from '@/lib/source'

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, images: [{ url: '/og', width: 1200, height: 630 }] },
}

export default function Home() {
  return (
    <main className="mx-auto max-w-6xl px-5 md:px-8">
      <section className="grid items-center gap-8 py-14 lg:grid-cols-[1.2fr_0.95fr] lg:py-20">
        <div>
          <p className="font-mono text-xs tracking-wider text-gray-900 uppercase">
            glade-board · Cross-Machine Agent Delegation
          </p>
          <h1 className="mt-4 text-[clamp(2.4rem,5.5vw,4.1rem)] leading-[1.03] font-medium tracking-[-0.055em]">
            Delegate coding work across your machines without sharing credentials or pushing branches.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-gray-900 sm:text-lg sm:leading-8">
            <code className="font-mono text-[0.92em]">glade-board</code> connects coding agents across
            macOS and Windows over <a href="https://vercel.com/docs/board">▲ board</a>. Each machine keeps
            its own checkouts, host logins, and billing accounts; tasks move as typed threads, and edits come
            back as thin Git bundles you inspect before pushing anything.
          </p>
          <SetupCommand />
          <div className="mt-5 flex flex-wrap items-center gap-3 text-sm font-medium">
            <Link
              href="/docs/setup"
              className="flex items-center gap-2.5 rounded-lg bg-gray-1000 px-4 py-3 text-background-100 hover:opacity-85"
            >
              Get Started <ArrowRight size={16} />
            </Link>
            <Link
              href="/docs/architecture"
              className="rounded-lg border border-gray-alpha-400 bg-background-100 px-4 py-3 hover:bg-gray-100"
            >
              Architecture
            </Link>
          </div>
        </div>
        <TerminalPair />
      </section>

      <section className="showcase" aria-labelledby="topology">
        <p className="font-mono text-[11px] tracking-wider text-gray-900 uppercase">
          01 · Topology &amp; Boundaries
        </p>
        <h2 id="topology" className="mt-1">
          Shared threads in the middle, local checkouts and accounts at the edges
        </h2>
        <p className="max-w-2xl">
          Machines never open inbound ports to each other and never share API keys or local paths.
          One <a href="https://vercel.com/docs/board">▲ board</a> mediates single-machine runs,
          cross-machine delegation, and isolated worktree bundles while checkouts and host sign-ins
          stay local.
        </p>
        <Topology />
      </section>

      <section className="showcase" aria-labelledby="inspector">
        <p className="font-mono text-[11px] tracking-wider text-gray-900 uppercase">
          02 · Typed Thread Protocol
        </p>
        <h2 id="inspector" className="mt-1">
          Every handoff is a schema-checked frame on one thread
        </h2>
        <p className="max-w-2xl">
          One thread records the assignment, delivery state, verdict, and review decision as
          author-immutable JSON blocks. When a turn finishes, the worker posts a verdict and holds
          the task in <code className="font-mono text-[0.92em]">awaiting_review</code> until you
          inspect the diff and accept, reject, or continue it.
        </p>
        <ThreadInspector />
      </section>

      <section className="showcase" aria-labelledby="guides">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="guides">Documentation</h2>
          <span className="font-mono text-xs text-gray-900">{pages.length} guides · MIT</span>
        </div>
        <ol className="mt-6 divide-y divide-gray-alpha-300 border-y border-gray-alpha-300">
          {pages.map((slug, i) => {
            const page = source.getPage(slug === 'index' ? [] : [slug], 'en')!
            return (
              <li key={slug}>
                <Link
                  href={page.url}
                  className="group grid grid-cols-[auto_1fr_auto] items-baseline gap-4 py-5 md:gap-8"
                >
                  <span className="font-mono text-sm text-gray-900">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div>
                    <h3 className="text-lg font-medium tracking-tight group-hover:underline">
                      {page.data.title}
                    </h3>
                    <p className="mt-1 text-sm text-gray-900">{page.data.description}</p>
                  </div>
                  <ArrowUpRight
                    className="self-center text-gray-900 group-hover:text-gray-1000"
                    size={18}
                  />
                </Link>
              </li>
            )
          })}
        </ol>
      </section>
    </main>
  )
}
