import { randomUUID } from 'node:crypto'
import { createRequire, isBuiltin } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'
import {
  AGENT_PLUGIN_ARTIFACT_FORMAT,
  artifactDigest,
  type ArtifactDigest,
} from './artifact.ts'
import type { AgentFilesPlugin } from './rolldown.ts'

/**
 * Build the self-contained artifact for an Agent Plugin.
 *
 * `module` is the producer's source file and `exportName` the export holding
 * its `AgentPlugin`. The artifact bundles that module, its Agent Plugin library
 * instance and every other dependency into one ESM file that imports only Node
 * built-ins, and exports `artifact` metadata and `prepare(input)`: an
 * `AgentPluginArtifactModule`. The library is resolved from the
 * producer's directory, so the artifact prepares through the instance the
 * producer defined its plugin with. That keeps the library's private plugin
 * brand on one side of the boundary; the host receives a structural
 * `PreparedAgentPlugin`.
 *
 * `?agent-files` imports use the producer library's file/directory binding,
 * preserving names and exact bytes without filesystem access at preparation.
 * Authored files imported from the producer with a `.md` or `.txt` extension
 * are embedded as their exact bytes (`Uint8Array`), so the artifact carries the
 * package content it prepares from.
 *
 * The artifact names its bundled modules by their paths relative to the
 * producer's directory, so it does not record where it was built: the same
 * producer directory builds the same bytes wherever it is.
 *
 * Everything the plugin is defined from must use one installed copy of the
 * library. If the producer imports a skill or instruction from a package that
 * resolves `@gladeai/agent-plugins` to another copy, the build fails and names
 * both.
 *
 * With `declarations`, a declaration file is written beside the artifact
 * (`artifact.mjs` gets `artifact.d.mts`). It types `prepare` by the input of the
 * producer's own plugin export, read from the producer's emitted declarations
 * at `declarations.module`. Those declarations and the producer's
 * `@gladeai/agent-plugins` must be installed wherever the file is type-checked.
 */
export async function buildAgentPluginArtifact(options: {
  readonly module: string
  readonly exportName: string
  readonly outfile: string
  readonly declarations?: {
    /**
     * How the artifact's declaration file imports the module that declares
     * `exportName`, relative to `outfile`: for example `./plugin.js`.
     */
    readonly module: string
  }
}): Promise<{
  readonly digest: ArtifactDigest
  readonly bytes: Uint8Array
  /** The declaration file written for `declarations`. */
  readonly declarationFile?: string
}> {
  const module = path.resolve(options.module)
  const producer = path.dirname(module)
  const declarationFile =
    options.declarations && declarationPath(options.outfile)
  // Resolve from the producer only when it imports authored files. Older producers
  // using raw Markdown imports retain their existing build path.
  let fileBinding: Promise<AgentFilesPlugin> | undefined
  const authoredFiles = () =>
    (fileBinding ??= (async () => {
      const filesModule = createRequire(module).resolve(
        '@gladeai/agent-plugins/rolldown',
      )
      const { agentPluginFiles } = (await import(
        pathToFileURL(filesModule).href
      )) as {
        agentPluginFiles(): AgentFilesPlugin
      }
      return agentPluginFiles()
    })())
  const entry = [
    `import { loadPlugin, prepareAgentPlugin } from '@gladeai/agent-plugins'`,
    `import { ${options.exportName} as plugin } from ${JSON.stringify(module)}`,
    `export const artifact = Object.freeze({`,
    `  format: ${JSON.stringify(AGENT_PLUGIN_ARTIFACT_FORMAT)},`,
    `  name: plugin.name,`,
    `  version: loadPlugin(plugin.snapshot).manifest.version ?? null,`,
    `  packageDigest: plugin.snapshot.digest,`,
    `})`,
    `export function prepare(input) { return prepareAgentPlugin(plugin, input) }`,
    '',
  ].join('\n')
  const libraryCopies = new Set<string>()
  const result = await build({
    // Resolve the library from the producer's directory: the same instance it defines plugins with.
    stdin: { contents: entry, resolveDir: producer, loader: 'js' },
    // esbuild labels each bundled module with its path from here.
    absWorkingDir: producer,
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    loader: { '.md': 'binary', '.txt': 'binary' },
    plugins: [
      {
        name: 'agent-plugin-files',
        setup(builder) {
          // Note where each import of the library resolves, and let esbuild
          // resolve it as usual.
          builder.onResolve({ filter: LIBRARY }, async (args) => {
            if (args.pluginData === NOTING) return undefined
            const { errors, path: resolved } = await builder.resolve(
              args.path,
              {
                importer: args.importer,
                resolveDir: args.resolveDir,
                kind: args.kind,
                pluginData: NOTING,
              },
            )
            if (errors.length === 0) libraryCopies.add(resolved)
            return undefined
          })
          builder.onResolve({ filter: /\?agent-files$/ }, async (args) => {
            const files = await authoredFiles()
            const resolved = files.resolveId(args.path, args.importer || module)
            return resolved
              ? {
                  // Named relative to the producer; loaded from where it is.
                  path: path
                    .relative(producer, resolved)
                    .split(path.sep)
                    .join('/'),
                  namespace: 'agent-plugin-files',
                  pluginData: resolved,
                }
              : undefined
          })
          builder.onLoad(
            { filter: /.*/, namespace: 'agent-plugin-files' },
            async (args) => {
              // This artifact build is one-shot; every invocation captures the files anew.
              const files = await authoredFiles()
              const contents = await files.load.call(
                { addWatchFile() {} },
                args.pluginData as string,
              )
              return contents === null ? undefined : { contents, loader: 'js' }
            },
          )
        },
      },
    ],
    // Bundled CommonJS dependencies (such as the library's yaml) still `require`
    // Node built-ins; ESM output has no `require`, so supply one limited to them.
    banner: {
      js: [
        `import { createRequire as __gladeCreateRequire, isBuiltin as __gladeIsBuiltin } from 'node:module'`,
        `const require = ((load) => (id) => {`,
        `  if (!__gladeIsBuiltin(id)) throw new Error('Agent Plugin artifacts require only Node built-ins: ' + id)`,
        `  return load(id)`,
        `})(__gladeCreateRequire('file:///'))`,
      ].join('\n'),
    },
    legalComments: 'none',
    logLevel: 'silent',
  })
  if (libraryCopies.size > 1)
    throw new Error(
      `Agent Plugin artifact would bundle more than one copy of @gladeai/agent-plugins: ${[...libraryCopies].sort().join(', ')}. Define the plugin and everything in it through one installed copy.`,
    )
  const external = Object.values(result.metafile.outputs).flatMap((output) =>
    output.imports
      .filter((imported) => !isBuiltin(imported.path))
      .map((imported) => imported.path),
  )
  if (external.length > 0)
    throw new Error(
      `Agent Plugin artifact is not self-contained: ${external.join(', ')}`,
    )
  const [output] = result.outputFiles
  if (!output || result.outputFiles.length !== 1)
    throw new Error('Agent Plugin artifact build produced no single output.')
  const bytes = new Uint8Array(output.contents)
  await mkdir(path.dirname(options.outfile), { recursive: true })
  await replaceFile(options.outfile, bytes)
  if (options.declarations && declarationFile) {
    await replaceFile(
      declarationFile,
      artifactDeclarations(options.exportName, options.declarations.module),
    )
    return { digest: artifactDigest(bytes), bytes, declarationFile }
  }
  return { digest: artifactDigest(bytes), bytes }
}

/** The library's root entry, where plugins, skills and instructions are defined. */
const LIBRARY = /^@gladeai\/agent-plugins$/
const NOTING = Symbol('noting where the library resolves')

async function replaceFile(
  file: string,
  content: Uint8Array | string,
): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, content, { flag: 'wx' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

function declarationPath(outfile: string): string {
  const extension = path.extname(outfile)
  const declaration = { '.mjs': '.d.mts', '.js': '.d.ts' }[extension]
  if (!declaration)
    throw new Error(
      `Agent Plugin artifact declarations need an outfile ending in .mjs or .js: ${outfile}`,
    )
  return outfile.slice(0, -extension.length) + declaration
}

function artifactDeclarations(exportName: string, module: string): string {
  return [
    `import type {`,
    `  AgentPluginArtifact,`,
    `  AgentPluginInput,`,
    `  PreparedAgentPlugin,`,
    `} from '@gladeai/agent-plugins'`,
    `import type { ${exportName} as plugin } from ${JSON.stringify(module)}`,
    ``,
    `export declare const artifact: AgentPluginArtifact`,
    `export declare function prepare(`,
    `  input: AgentPluginInput<typeof plugin>,`,
    `): PreparedAgentPlugin`,
    ``,
  ].join('\n')
}
