import type { MockModelRequest, MockModelResponse } from 'eve/evals'

/**
 * The offline stand-in for a model. It makes no choices: the operator's
 * message is its script, a JSON plan of the tool calls to make in order and
 * the reply to finish with. It makes no provider request.
 *
 *     { "id": "turn-1", "calls": [{ "name": "eve__skill", "input": { … } }], "reply": "Done." }
 *
 * The qualification reads what eve did around these calls (which instructions
 * each request carried, what each tool returned), not what a model would do.
 */
export async function respond(
  request: MockModelRequest,
): Promise<MockModelResponse | string> {
  await new Promise((settle) => setTimeout(settle, PACE_MS))
  const plan = planOf(request.lastUserMessage)
  if (plan === undefined)
    return 'The scripted model only follows a plan sent as JSON.'
  const made = request.toolResults.filter((result) =>
    result.id.startsWith(`${plan.id}:`),
  ).length
  const next = plan.calls[made]
  if (next === undefined) return plan.reply
  return {
    toolCalls: [
      { id: `${plan.id}:${made}`, input: next.input, name: next.name },
    ],
  }
}

/** How long each response takes, so a turn lasts long enough for the operator to act during it. */
const PACE_MS = Number(process.env.EVE_QUALIFICATION_PACE_MS ?? 0)

interface Plan {
  readonly id: string
  readonly calls: readonly { readonly name: string; readonly input: unknown }[]
  readonly reply: string
}

function planOf(message: string | null): Plan | undefined {
  if (message === null) return undefined
  try {
    const plan = JSON.parse(message) as Partial<Plan>
    return typeof plan.id === 'string' &&
      Array.isArray(plan.calls) &&
      typeof plan.reply === 'string'
      ? (plan as Plan)
      : undefined
  } catch {
    return undefined
  }
}
