// Browser-seal guard mirroring vercel/eve's pnpm guard:eve-core.
// Bundles the runtime core entrypoints (`.`, `./kit`, `./work`) with
// `platform: 'browser'` and fails if any `node:*` built-in or Node-only global
// leaks into the bundle.
import { isBuiltin } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const entryPoints = [
  'src/index.ts',
  'src/kit/index.ts',
  'src/work.ts',
  'src/board.ts',
  'src/collaboration.ts',
  'src/panel.ts',
]
const allowedExternals = new Set([
  '@standard-schema/spec',
  'yaml',
  '@noble/hashes/sha2.js',
  '@noble/hashes/utils.js',
])
const forbiddenGlobals = [
  'Buffer',
  'process',
  '__dirname',
  '__filename',
  'require',
  'setImmediate',
  'global',
]

const violations: string[] = []

for (const entry of entryPoints) {
  const result = await build({
    entryPoints: [join(packageRoot, entry)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2023',
    plugins: [
      {
        name: 'guard-browser-externals',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) => {
            if (args.kind === 'entry-point' || isAbsolute(args.path)) {
              return undefined
            }
            if (args.path.startsWith('node:') || isBuiltin(args.path)) {
              violations.push(
                `${entry}: forbidden Node built-in "${args.path}" imported from ${args.importer}`,
              )
              return { path: args.path, external: true }
            }
            if (allowedExternals.has(args.path)) {
              return { path: args.path, external: true }
            }
            violations.push(
              `${entry}: unexpected external "${args.path}" imported from ${args.importer}`,
            )
            return { path: args.path, external: true }
          })
        },
      },
    ],
  })

  for (const file of result.outputFiles) {
    // Strip comments and string literals before scanning for free Node globals.
    const stripped = file.text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""')
    for (const name of forbiddenGlobals) {
      const pattern = new RegExp(`(?<!\\.)\\b${name}\\b`)
      if (pattern.test(stripped)) {
        violations.push(`${entry}: forbidden Node global "${name}" referenced`)
      }
    }
  }
}

if (violations.length > 0) {
  console.error('Browser-safe core guard failed:')
  for (const v of violations) console.error(`  - ${v}`)
  process.exit(1)
}

console.log(
  `browser-safe core guard passed (${entryPoints.join(', ')}; node=[])`,
)
