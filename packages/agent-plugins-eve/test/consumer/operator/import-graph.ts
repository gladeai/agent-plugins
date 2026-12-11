// Records what the installed packages actually import, by loading every module a
// mount uses and noting each module Node resolves along the way. Prints the graph
// as JSON: one entry per package reached, with the files loaded from it.
//
//   node operator/import-graph.ts <agent directory>
import { readFile, realpath } from 'node:fs/promises'
import { createRequire, registerHooks } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const consumer = await realpath(join(import.meta.dirname, '..'))
const agentRoot = await realpath(resolve(process.argv[2] ?? '.'))
const fromAgent = createRequire(join(agentRoot, 'package.json'))

const resolved = new Set<string>()
registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context)
    resolved.add(result.url)
    return result
  },
})

// The mount factory and every module of the extension eve loads for a mount, then
// each producer module the agent's mounts import.
const adapter = dirname(fromAgent.resolve('@gladeai/agent-plugins-eve'))
const manifest = JSON.parse(
  await readFile(join(agentRoot, 'package.json'), 'utf8'),
) as { dependencies: Record<string, string> }
const entries = [
  join(adapter, 'index.mjs'),
  join(adapter, 'extension/hooks/prepare.mjs'),
  join(adapter, 'extension/instructions/plugin.mjs'),
  join(adapter, 'extension/skills/plugin.mjs'),
]
for (const name of Object.keys(manifest.dependencies))
  for (const subpath of ['artifact', 'input'])
    try {
      entries.push(fromAgent.resolve(`${name}/${subpath}`))
    } catch {
      // Not a plugin package, or a plugin without an input module.
    }
const failures: Record<string, string> = {}
for (const entry of entries) {
  resolved.add(pathToFileURL(entry).href)
  // Linking resolves every static import before anything runs, so the graph is
  // complete even for a module that only eve's runtime can evaluate.
  await import(pathToFileURL(entry).href).catch((error: Error) => {
    failures[relative(consumer, entry)] = error.message.split('\n')[0] ?? ''
  })
}

const packages: Record<string, string[]> = {}
const builtins = new Set<string>()
const outside: string[] = []
for (const url of resolved) {
  if (!url.startsWith('file:')) {
    builtins.add(url)
    continue
  }
  const file = await realpath(fileURLToPath(url))
  if (!file.startsWith(`${consumer}/`)) {
    outside.push(file)
    continue
  }
  // .../node_modules/<name>/<path> or .../node_modules/@scope/<name>/<path>
  const [, root, name, path] =
    /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\/(.*)$/.exec(file) ?? []
  const owner =
    root && name ? `${name}@${await versionOf(root)}` : '(the consumer)'
  ;(packages[owner] ??= []).push(path ?? relative(consumer, file))
}

async function versionOf(packageRoot: string): Promise<string> {
  const manifest = JSON.parse(
    await readFile(join(packageRoot, 'package.json'), 'utf8'),
  ) as { version: string }
  return manifest.version
}
console.log(
  JSON.stringify(
    {
      agent: relative(consumer, agentRoot),
      entries: entries.map((entry) => relative(consumer, entry)),
      packages: Object.fromEntries(
        Object.entries(packages)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, files]) => [name, files.sort()]),
      ),
      builtins: [...builtins].sort(),
      outsideTheConsumer: outside.sort(),
      notEvaluatedOutsideEve: failures,
    },
    null,
    2,
  ),
)
