// Run as its own process by async-refusal.test.ts, once per case:
//
//   node test/async-refusal.probe.ts <case> [path to a built lib/input.mjs]
//
// It gives `acceptedInput` a schema whose validation answers with a promise
// that rejects, catches the refusal, then keeps the process alive long enough
// for Node to report an unhandled rejection. Node ends a process with exit code
// 1 on one, so reaching the last line is the result.
//
// Every schema here is written by hand. A Zod schema whose asynchronous check
// throws is not among them: Zod 4.3.6 abandons a rejected promise of its own
// inside `validate`, which ends the process whatever the caller then does.
import { runInNewContext } from 'node:vm'
import type * as Input from '../dist/extension/lib/input.js'

const [name, module] = process.argv.slice(2)
const { acceptedInput } = (await import(
  module ?? new URL('../dist/extension/lib/input.mjs', import.meta.url).href
)) as typeof Input

const schema = (validate: () => unknown): Input.InputSchema<unknown> => ({
  '~standard': {
    version: 1,
    vendor: 'async-refusal-probe',
    validate: validate as Input.InputSchema<unknown>['~standard']['validate'],
  },
})
const failure = () => new Error('async-validation-rejection')

const cases: Record<string, () => Promise<Input.InputSchema<unknown>>> = {
  // The owner's reproduction.
  'rejected promise': async () => schema(() => Promise.reject(failure())),
  'async function that throws': async () =>
    schema(async () => {
      throw failure()
    }),
  // A promise from another realm is not an instance of this realm's Promise.
  'rejected promise from another realm': async () =>
    schema(() =>
      runInNewContext(
        'Promise.reject(new Error("async-validation-rejection"))',
      ),
    ),
  'thenable that rejects': async () =>
    schema(() => ({
      // oxlint-disable-next-line unicorn/no-thenable
      then(_resolve: unknown, reject: (reason: Error) => void) {
        reject(failure())
      },
    })),
  'promise that resolves': async () =>
    schema(() => Promise.resolve({ value: { runner: 'vitest' } })),
  // Not the adapter: shows that this process does die when a rejection is left
  // unobserved, so the other cases mean something.
  'control: an unobserved rejection': async () => {
    void Promise.reject(failure())
    return schema(() => Promise.resolve({ value: {} }))
  },
}

const build = cases[name ?? '']
if (!build) throw new Error(`Unknown case: ${name}`)
const candidate = await build()
let refusal: string | undefined
try {
  acceptedInput(candidate, { runner: 'vitest' }, 'Agent Plugin probe@1.0.0')
} catch (error) {
  refusal = (error as Error).message
}
// Unhandled rejections are reported once the microtask queue has drained.
await new Promise((resolve) => setTimeout(resolve, 50))
console.log(JSON.stringify({ case: name, refusal, survived: true }))
