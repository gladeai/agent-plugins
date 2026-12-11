// Runs every agent scenario of a consumer, one after another, and reports all
// of them. A failed run does not stop the ones after it, and any failed run
// makes the whole result a failure.
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface AgentRun {
  /** The scenario's arguments, joined: `workspace-cold`. */
  readonly name: string
  /** The operator's exit code; `null` when it was killed. */
  readonly status: number | null
  /** True only for exit code 0 with a report that says every check passed. */
  readonly passed: boolean
  readonly checks: number
  /** Why the run did not pass, when it did not. */
  readonly problem?: string
}

interface Report {
  readonly passed: boolean
  readonly checks: readonly {
    readonly id: string
    readonly pass: boolean
    readonly detail: string
  }[]
}

/**
 * Runs `node operator/qualify.ts <scenario>` in `consumer` for each scenario
 * and reads the report each writes to `evidence/<name>/report.json`. Each run's
 * output is kept as `evidence/<name>.operator.log`.
 */
export async function runAgentScenarios(options: {
  consumer: string
  scenarios: readonly (readonly string[])[]
  env: NodeJS.ProcessEnv
}): Promise<{ runs: AgentRun[]; failed: AgentRun[] }> {
  const { consumer, env } = options
  const runs: AgentRun[] = []
  for (const scenario of options.scenarios) {
    const name = scenario.join('-').replace('--', '')
    const result = spawnSync(
      process.execPath,
      ['operator/qualify.ts', ...scenario],
      { cwd: consumer, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
    )
    await writeFile(
      join(consumer, 'evidence', `${name}.operator.log`),
      `${result.stdout}${result.stderr}`,
    )
    const report = await readFile(
      join(consumer, 'evidence', name, 'report.json'),
      'utf8',
    ).then(
      (text) => JSON.parse(text) as Report,
      () => undefined,
    )
    const failedChecks = report?.checks.filter((check) => !check.pass) ?? []
    const passed =
      result.status === 0 &&
      report?.passed === true &&
      failedChecks.length === 0
    runs.push({
      name,
      status: result.status,
      passed,
      checks: report?.checks.length ?? 0,
      ...(!passed && {
        problem:
          report === undefined
            ? `exit ${result.status ?? result.signal}; it wrote no report`
            : failedChecks.length > 0
              ? failedChecks
                  .map((check) => `${check.id} (${check.detail})`)
                  .join('; ')
              : `exit ${result.status ?? result.signal}; its report says passed: ${report.passed}`,
      }),
    })
  }
  return { runs, failed: runs.filter((run) => !run.passed) }
}
