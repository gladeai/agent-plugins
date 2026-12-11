import { z } from 'zod'
import {
  defineOperation,
  type Arrangement,
  type AttemptContext,
  type Operation,
  type Provider,
  type ProviderSession,
  type Requirement,
} from '../src/index.ts'

/** A handle whose one call needs whatever the test says is missing. */
export interface Door {
  open(): Promise<string>
}

export const door: Requirement<Door> = { provider: 'doors' }

/** A provider of doors that are locked until the person is asked. `needs` are what stand in the way, in order. */
export function doors(
  options: {
    needs?: string[]
    answer?: (need: string) => Arrangement
    explain?: (error: unknown) => string | undefined
  } = {},
): Provider<string> & {
  readonly asked: string[]
  readonly opened: unknown[]
} {
  const needs = options.needs ?? []
  const asked: string[] = []
  const opened: unknown[] = []

  return {
    key: 'doors',
    asked,
    opened,
    explain: options.explain ?? (() => undefined),

    open({ binding }): ProviderSession<string> {
      opened.push(binding)

      return {
        bind: (_requirement, attempt: AttemptContext<string>): Door => ({
          open: () =>
            attempt.own(
              (async () => {
                const [need] = needs
                if (need !== undefined) return attempt.interrupt(need)

                return 'opened'
              })(),
            ),
        }),

        binding: () => null,
        pin: async () => null,

        async arrange(need) {
          asked.push(need)
          const answer = options.answer?.(need) ?? {
            kind: 'arranged',
            asked: true,
          }
          if (answer.kind === 'arranged' && answer.asked) needs.shift()

          return answer
        },

        restore: (need) => String(need),
        keyOf: (need) => need,
        describe: (need) => `The ${need} is missing.`,
      }
    },
  }
}

export const providersOf = (
  ...providers: Provider<string>[]
): ReadonlyMap<string, Provider> =>
  new Map(providers.map((provider) => [provider.key, provider]))

type Execute = Operation<
  { readonly door: Requirement<Door> },
  { readonly knock: number },
  string
>['execute']

/** An operation that opens the door, or does what `execute` says. */
export function knocking(
  execute: Execute = async (_request, { door }) => door.open(),
) {
  return defineOperation({
    name: 'knock',
    description: 'Open a door.',
    input: z.object({
      knock: z.number({ error: 'The tool takes a number of knocks.' }),
    }),
    output: z.string(),
    approval: {
      title: 'Knock',
      progress: 'Knocking',
      question: 'Knock?',
      subject: (input) => String(input.knock),
    },
    requires: { door },
    execute,
    present: (output) => `The door ${output}.`,
    presentUnfinished: (reason) => `The door stayed shut. ${reason}`,
  })
}
