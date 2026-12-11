/** What the package's fresh review says about an approved action. */
export type ActionReview<Reason> =
  | { readonly kind: 'ready' }
  | { readonly kind: 'satisfied' }
  | { readonly kind: 'refused'; readonly reason: Reason }

/**
 * An opt-in contract for actions guarded by a fresh observation and a durable
 * claim. Other actions need not implement it. Input is already validated by
 * the work that requested the action; admission does not parse it again.
 */
export interface ReviewedAction<Input, Observed, Effect, Reason> {
  readonly review: (approved: Input, observed: Observed) => ActionReview<Reason>
  readonly effect: (approved: Input) => Effect
}

/**
 * How a host's record answered a claim for one call. Two questions stay
 * apart here: what this call's own attempt left, and whether any call's
 * attempt at the same effect stands in the way.
 */
export type ActionClaim<Attempt, Evidence = never> =
  /** A new attempt, recorded for this call before anything is sent. */
  | { readonly kind: 'claimed'; readonly attempt: Attempt }
  /**
   * Another call's attempt at the same effect stands in the way. It blocks
   * this call and answers nothing about it.
   */
  | { readonly kind: 'existing'; readonly attempt: Attempt }
  /**
   * This exact call made its attempt already. `evidence` is what that
   * attempt left behind, and nothing is claimed or sent again.
   */
  | {
      readonly kind: 'recorded'
      readonly attempt: Attempt
      readonly evidence: Evidence
    }

export type ActionAdmission<Observed, Reason, Attempt, Evidence = never> =
  | ActionClaim<Attempt, Evidence>
  | { readonly kind: 'satisfied'; readonly observed: Observed }
  | { readonly kind: 'refused'; readonly reason: Reason }
  | { readonly kind: 'unavailable'; readonly stage: 'observation' | 'claim' }

/**
 * Recheck an approved action and claim it only if its own review still calls
 * for it. The host observes under its pinned authority and validates the
 * described effect against that authority before claiming. Effect data grants
 * no authority. The caller still owns dispatch, settlement and recovery.
 *
 * Review is a synchronous, pure package decision. An observation or claim
 * failure stops admission; it does not become a provider outcome. Errors in
 * observe/review report the observation stage; errors in effect/claim report
 * the claim stage. Neither failure grants permission to send.
 */
export async function admitAction<
  Input,
  Observed,
  Effect,
  Reason,
  Attempt,
  Evidence = never,
>(
  action: ReviewedAction<Input, Observed, Effect, Reason>,
  approved: NoInfer<Input>,
  host: {
    observe(): Promise<NoInfer<Observed>>
    claim(effect: NoInfer<Effect>): Promise<ActionClaim<Attempt, Evidence>>
  },
): Promise<ActionAdmission<Observed, Reason, Attempt, Evidence>> {
  let observed: Observed
  let review: ActionReview<Reason>
  try {
    observed = await host.observe()
    review = action.review(approved, observed)

    if (review.kind === 'refused') return review
    if (review.kind === 'satisfied') return { kind: 'satisfied', observed }
    if (review.kind !== 'ready')
      return { kind: 'unavailable', stage: 'observation' }
  } catch {
    return { kind: 'unavailable', stage: 'observation' }
  }

  try {
    return await host.claim(action.effect(approved))
  } catch {
    return { kind: 'unavailable', stage: 'claim' }
  }
}
