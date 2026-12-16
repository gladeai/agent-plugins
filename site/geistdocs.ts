import { defineConfig } from '@vercel/geistdocs/config'

export const title = 'glade-board — Cross-Machine Agent Delegation'
export const description =
  'Delegate a coding task to another machine, inspect the result, and bring the changes home without pushing a branch.'
const host = process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL
export const siteUrl = host ? new URL(host.includes('://') ? host : `https://${host}`).origin : undefined

export const config = defineConfig({
  title,
  siteId: 'glade-board',
  siteUrl,
  defaultLanguage: 'en',
  translations: { en: { displayName: 'English' } },
  language: { enabled: false },
  feedback: { enabled: false },
  ai: { enabled: false },
  github: {
    owner: 'gladeai',
    repo: 'agent-plugins',
    branch: 'main',
    editPath: 'site/content/docs/{path}',
  },
  content: [{ id: 'docs', label: 'Guides', dir: 'content/docs', route: '/docs' }],
  agent: {
    product: { name: 'glade-board', description, category: 'Developer tools' },
    instructions: [
      'Check project billing policy and worker availability before delegating.',
      'Inspect the verdict and actual changes before reviewing. Publish only on explicit request.',
    ],
    links: [
      { label: 'Getting started', href: '/docs/setup' },
      { label: 'Delegate and review', href: '/docs/workflows' },
      { label: 'Checkpoint handoff', href: '/docs/worktrees' },
      { label: 'Protocol reference', href: '/docs/protocol' },
    ],
  },
})
