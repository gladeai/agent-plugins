import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runAgentScenarios } from '../scripts/agent-runs.ts'

// A stand-in operator that behaves as its scenario's name says.
const operator = `
import { mkdirSync, writeFileSync } from 'node:fs'
const [scenario, flag] = process.argv.slice(2)
const name = flag === '--cold' ? scenario + '-cold' : scenario
const report = (passed, checks) => {
  mkdirSync('evidence/' + name, { recursive: true })
  writeFileSync('evidence/' + name + '/report.json', JSON.stringify({ passed, checks }))
}
const ok = { id: 'turn-1.completed', pass: true, detail: '' }
console.log('ran ' + name)
if (scenario === 'passes') report(true, [ok])
if (scenario === 'fails-a-check') {
  report(false, [ok, { id: 'turn-2.completed', pass: false, detail: 'failed: HOOK_FAILED' }])
  process.exit(1)
}
if (scenario === 'crashes') process.exit(7)
if (scenario === 'exits-zero-but-failed') report(false, [ok])
`

test('every agent run is made and reported, and one failure fails them all', async (t) => {
  const consumer = await mkdtemp(join(tmpdir(), 'agent-runs-'))
  t.after(() => rm(consumer, { recursive: true, force: true }))
  await mkdir(join(consumer, 'operator'))
  await mkdir(join(consumer, 'evidence'))
  await writeFile(join(consumer, 'operator/qualify.ts'), operator)

  const { runs, failed } = await runAgentScenarios({
    consumer,
    env: process.env,
    scenarios: [
      ['passes'],
      ['fails-a-check'],
      ['crashes'],
      ['exits-zero-but-failed'],
      ['passes', '--cold'],
    ],
  })
  // The runs after a failure still happen.
  assert.deepEqual(runs, [
    { name: 'passes', status: 0, passed: true, checks: 1 },
    {
      name: 'fails-a-check',
      status: 1,
      passed: false,
      checks: 2,
      problem: 'turn-2.completed (failed: HOOK_FAILED)',
    },
    {
      name: 'crashes',
      status: 7,
      passed: false,
      checks: 0,
      problem: 'exit 7; it wrote no report',
    },
    {
      name: 'exits-zero-but-failed',
      status: 0,
      passed: false,
      checks: 1,
      problem: 'exit 0; its report says passed: false',
    },
    { name: 'passes-cold', status: 0, passed: true, checks: 1 },
  ])
  assert.deepEqual(
    failed.map((run) => run.name),
    ['fails-a-check', 'crashes', 'exits-zero-but-failed'],
  )
  assert.equal(
    await readFile(join(consumer, 'evidence/crashes.operator.log'), 'utf8'),
    'ran crashes\n',
  )

  const allPass = await runAgentScenarios({
    consumer,
    env: process.env,
    scenarios: [['passes'], ['passes', '--cold']],
  })
  assert.deepEqual(allPass.failed, [])
})
