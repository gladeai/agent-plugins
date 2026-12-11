// The built extension's modules, typed by the declarations emitted beside them.
// `eve extension build` writes `lib/input.mjs` with `lib/input.d.ts`, which
// TypeScript finds under the `.js` name and Node loads under the `.mjs` one.
import type * as Input from '../dist/extension/lib/input.js'
import type * as Prepare from '../dist/extension/lib/prepare.js'
import type * as PreparedSnapshot from '../dist/extension/lib/prepared-snapshot.js'

const built = (module: string): Promise<unknown> =>
  import(new URL(`../dist/extension/lib/${module}.mjs`, import.meta.url).href)

export const { acceptedInput, durableJson } = (await built(
  'input',
)) as typeof Input
export const { prepareMount } = (await built('prepare')) as typeof Prepare
export const { instructionsOf, skillsOf, snapshotOf } = (await built(
  'prepared-snapshot',
)) as typeof PreparedSnapshot
