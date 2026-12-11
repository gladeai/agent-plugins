import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const probe = fileURLToPath(
  new URL('./async-refusal.probe.ts', import.meta.url),
)
/** Each case runs in a process of its own; see async-refusal.probe.ts. */
function run(name: string) {
  const result = spawnSync(process.execPath, [probe, name], {
    encoding: 'utf8',
  })
  return {
    status: result.status,
    stderr: result.stderr,
    reported:
      result.stdout.trim() === '' ? undefined : JSON.parse(result.stdout),
  }
}

const refused = [
  'rejected promise',
  'async function that throws',
  'rejected promise from another realm',
  'thenable that rejects',
  'promise that resolves',
]

test('refusing a schema that answers with a promise leaves no unhandled rejection', () => {
  for (const name of refused) {
    const { status, stderr, reported } = run(name)
    assert.deepEqual(
      { status, stderr, reported },
      {
        status: 0,
        stderr: '',
        reported: {
          case: name,
          // Refused at once, as before: the promise is not awaited.
          refusal:
            'The input schema of Agent Plugin probe@1.0.0 must validate synchronously.',
          survived: true,
        },
      },
      name,
    )
  }
})

test('the probe’s process does end on an unobserved rejection', () => {
  const { status, stderr, reported } = run('control: an unobserved rejection')
  assert.equal(status, 1)
  assert.match(stderr, /async-validation-rejection/)
  assert.equal(reported, undefined)
})
