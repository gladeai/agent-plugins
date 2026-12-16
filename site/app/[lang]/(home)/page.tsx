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
      <section className="grid items-center gap-8 py-14 lg:grid-cols-[1.15fr_1fr] lg:py-20">
        <div>
          <h1 className="text-[clamp(2.5rem,6vw,4.5rem)] leading-[1.02] font-medium tracking-[-0.065em]">
            Cross-Machine <br />Agent Delegation
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-relaxed tracking-tight text-gray-900">
            Send a coding task from your Mac to a Windows worker. Inspect the diff and bring it back
            through <a href="https://vercel.com/docs/board">▲ board</a> without pushing a branch.
          </p>
          <SetupCommand />
          <div className="mt-5 flex flex-wrap gap-3 text-sm font-medium">
            <Link href="/docs/setup" className="flex items-center gap-3 rounded-lg bg-gray-1000 px-4 py-3 text-background-100 hover:opacity-85">
              Get Started <ArrowRight size={16} />
            </Link>
            <Link href="/docs/architecture" className="rounded-lg border border-gray-alpha-400 bg-background-100 px-4 py-3 hover:bg-gray-100">
              Architecture
            </Link>
          </div>
        </div>
        <TerminalPair />
      </section>

      <section className="showcase" aria-labelledby="topology">
        <h2 id="topology">System topology</h2>
        <p>See what crosses the network and what stays on each machine.</p>
        <Topology />
      </section>
      <section className="showcase" aria-labelledby="inspector">
        <h2 id="inspector">Protocol &amp; thread inspector</h2>
        <p>Select a message to trace one example task from assignment to independent review.</p>
        <ThreadInspector />
      </section>
      <section className="showcase" aria-labelledby="guides">
        <h2 id="guides">Guide index</h2>
        <ol className="mt-6 divide-y divide-gray-alpha-300">
          {pages.map((slug, i) => {
            const page = source.getPage(slug === 'index' ? [] : [slug], 'en')!
            return (
              <li key={slug}>
                <Link href={page.url} className="group grid grid-cols-[auto_1fr_auto] items-baseline gap-4 py-5 md:gap-8">
                  <span className="font-mono text-sm text-gray-900">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h3 className="text-lg font-medium tracking-tight group-hover:underline">{page.data.title}</h3>
                    <p className="mt-1 text-sm text-gray-900">{page.data.description}</p>
                  </div>
                  <ArrowUpRight className="self-center text-gray-900 group-hover:text-gray-1000" size={18} />
                </Link>
              </li>
            )
          })}
        </ol>
      </section>
    </main>
  )
}
