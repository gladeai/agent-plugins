---
stage: proposal
---

# RFC 0003: Host-Neutral Change Authoring DSL (`defineRead` / `defineWrite` / `defineChange`)

## Summary

Add a higher-level product authoring surface (`defineRead`, `defineWrite`, `defineChange`, and the `propose` / `done` / `refuse` plan constructors) to `@gladeai/agent-plugins/work`, and move `ActionDescription` from `@gladeai/agent-plugins/kit` into `@gladeai/agent-plugins/work` (re-exported from `./kit` for backwards compatibility). Product packages author one pure, three-pass `plan(observed, input)` function against reusable read and write descriptors instead of hand-wiring low-level `WorkPlan` continuations, review callbacks, and post-dispatch checks.

Every `defineChange` declaration lowers directly onto the existing `WorkPlan` execution IR (`defineObservation`, `defineRequest`, `defineAct`, and `defineWork`) with zero new runtime primitives and zero new runtime dependencies. Transport adapters stay outside `./work`: for example, `@gladeai/agent-plugins/kit` layers a thin `kitWrite` helper onto `WriteDescriptor` so `isKitAction(change.action)` remains `true` and `performAction` runs unchanged, while non-Kit hosts execute the same lowered `ChangeAction` directly through `admitAction` and their own transports.

## Motivation

`@gladeai/agent-plugins/work` already gives hosts a clean execution IR: `defineObservation`, `defineAct`, `defineRequest`, `defineWork`, and `admitAction`. Paired with `kitAction` and `performAction` in `@gladeai/agent-plugins/kit`, that IR lets a host suspend before a side effect, check live state immediately before claiming an attempt, prevent replays of `replay: 'never'` sends, and resume across processes.

What works well as a host IR turns out to be painful and error-prone as a product authoring surface. Writing even a single verified write (such as connecting an existing object-storage store to a linked project's `development` environment) directly on the IR forces every product package to repeat the same five pieces of ceremony:

1. Declaring an empty `{}` input schema on every observation that takes no arguments, simply to satisfy `ActDeclaration.observe`'s `Unasked` constraint.
2. Nesting `.after()` continuations inside `defineWork` to wire pre-read, act, and post-read, plus branching on both arms of `Admitted` (`admission-satisfied` vs. `provider-outcome`) and both ordinary answers (`notSent` vs. `answered`).
3. Inventing a fresh report union (`no-action`, `already-done`, `done`, `not-sent`, `unconfirmed`) for every workflow so callers and models can tell whether a write ran, was skipped, or could not be confirmed.
4. Importing `kitAction` directly into product workflow modules, coupling domain logic to Kit's `{ service, capability, input }` envelope even when a host dispatches writes through a direct API client, a sandbox credential proxy, or an unattended plan runner.
5. Writing the same domain judgment three separate times: once before requesting the act (to decide whether to propose, skip, or refuse and build the confirmation text), once inside `kitAction.review(approved, fresh)` (to decide whether fresh state still calls for the approved act), and once after `answered` (to confirm whether the post-write read shows the intended outcome).

The fifth problem is the dangerous one. Boilerplate is merely annoying; splitting one domain decision into three hand-written functions creates subtle drift bugs that survive unit tests.

Consider three failure modes that show up as soon as real users interact with an approval prompt. First, a human approves connecting `"Uploads"` (`store_01`) after reading the confirmation card, and someone renames `store_01` to `"Production Media"` before dispatch; if `review` only checked `store.id` and forgot to compare the display fields shown on the card, the write fires against a store that no longer matches what the human reviewed. Second, a teammate connects `store_01` in the dashboard while the confirmation card sits open; if `review` checks a slightly different predicate than the pre-read check, admission treats the action as `ready` instead of `satisfied`, claims an attempt, and sends a redundant or failing write. Third, the write succeeds and the provider returns `answered`, and one second later someone renames `"Uploads"` to `"Media Archive"` before the post-write read completes; if post-dispatch verification checks full snapshot equality instead of stable resource identity, it falsely flags a succeeded write as `unconfirmed`.

Meanwhile, the same product workflows now need to run across three distinct host archetypes: interactive editor hosts that render confirmation cards, unattended automation or plan-review hosts that evaluate proposals ahead of time and re-check live state at decision time, and replay-based durable runtimes that memoize pre-approval reads across pauses while keeping pre-send checks live. Keeping the authoring surface tied to `kitAction` or raw `WorkPlan` continuations forces every product team to solve these invariants by hand and blocks non-Kit hosts from reusing the same product packages.

## Guide-Level Explanation

### The two-layer split

This proposal separates what a product author writes from what a host executes:

```mermaid
flowchart TB
    subgraph L1["Layer 1: Product authoring (@gladeai/agent-plugins/work)"]
        R["defineRead"]
        W["defineWrite / kitWrite"]
        P["plan(observed, input) -> propose | done | refuse"]
        C["defineChange"]
        R --> C
        W --> C
        P --> C
    end

    subgraph L2["Layer 2: Execution IR & transport adapters"]
        OBS["defineObservation"]
        ACT["defineAct (+ ChangeAction / ReviewedAction / transport metadata)"]
        REQ["defineRequest"]
        WRK["defineWork -> WorkPlan"]
        HOSTS["Editor hosts / plan-review hosts / durable replay runtimes / performAction"]
        OBS --> WRK
        ACT --> WRK
        REQ --> WRK
        WRK --> HOSTS
    end

    C -- "lowers to" --> OBS
    C -- "lowers to" --> ACT
    C -- "lowers to" --> REQ
    C -- "lowers to" --> WRK
```

Layer 1 gives product packages three small constructors (`defineRead`, `defineWrite`, `defineChange`) and three plan results (`propose`, `done`, `refuse`). Authors describe how to read live state, how to identify a write's canonical effect, and a single pure function `plan(observed, input)` that maps any observation to a decision.

Layer 2 is unchanged. `defineChange` compiles down to a standard `WorkRequest`, `ActStep` (`ChangeAction`), and `WorkDefinition`. Any host that already executes `WorkPlan`, `admitAction`, or `performAction` runs a `defineChange` workflow with zero new runtime primitives, and `defineFeature`'s `feature.use(change.work)` discovers every read requirement automatically. Multi-step workflows that genuinely need several acts or custom branching can still drop down to `defineWork` directly.

### One pure `plan` function, evaluated across three passes

The central insight behind `defineChange` is that pre-approval planning, pre-send drift review, and post-dispatch verification are not three different algorithms. They are three evaluations of the same pure function `plan(observed, input)` against live state at three points in time, paired with a strict rule about what must remain equal at each boundary:

1. **Pass 1 (pre-authorization).** The lowered work runs `read` and calls `plan(observed, input)`. If `plan` returns `refuse(reason)`, the work finishes immediately with `{ kind: 'no-action', reason }` and never asks for approval. If `plan` returns `done(target)`, the work finishes with `{ kind: 'already-done', target }`. Only when `plan` returns `propose({ target, description, request })` does the work freeze a `PlannedChange` snapshot (`{ asked, target, description, request }`) and pause at the host act step.
2. **Pass 2 (post-authorization, pre-send review).** Once the human or policy engine approves the frozen `PlannedChange`, the host enters `admitAction`, performs a fresh un-memoized `read`, and calls the lowered `action.review(approved, freshObserved)`. That review runs `plan(freshObserved, approved.asked)` again and compares the new result strictly against what was approved. Both `target` (including display names shown on the confirmation card) and `request` must match completely.
3. **Pass 3 (post-dispatch verification).** Only if the host actually dispatched the write and received an ordinary provider acknowledgement (`answered`) does the lowered work perform a post-write `read` and evaluate `plan(afterObserved, input)` a third time. Here the check asks only whether live state now reports `done(freshTarget)` for the same stable resource identity (`targetId`).

### Three kinds of identity: `target`, `targetId`, and `effect`

Separating these three roles eliminates the drift bugs described in Motivation. `target` is the human-meaningful snapshot captured when proposing the change, including display fields like `storeName` alongside stable IDs; because Pass 2 enforces full deep equality on `target` and `request`, any visible change between approval and dispatch is refused instead of slipping past the reviewer. `targetId` (optional, defaulting to full `target`) projects only the stable, caller-bound resource identifiers out of `target` (such as `{ storeId, projectId, environment }` without `storeName`), so Pass 3 tolerates a benign rename after the write succeeded. Finally, `effect(request)` lives on `WriteDescriptor` and returns the caller-independent canonical key a host uses for attempt journaling across callers and sessions; as `admitAction` specifies, `effect` grants no authority, and the host always compares it against its own pinned app and principal before claiming.

### Running example: connecting an object-storage store

Here is a complete product workflow that connects an existing object-storage store to a linked project's `development` environment. Notice that `projectId` never comes from model input; `readStores` obtains it from the host-resolved `App.project` requirement and returns it inside `observed` so `plan` stays pure and bound to the host's pinned project.

```ts
import { App } from '@gladeai/agent-plugins'
import { connection, kitWrite } from '@gladeai/agent-plugins/kit'
import {
  defineChange,
  defineRead,
  done,
  propose,
  refuse,
} from '@gladeai/agent-plugins/work'

const storeReads = connection('storage', { access: ['listStores'] })

const readStores = defineRead({
  name: 'blob.read-stores',
  outcome: storesSchema,
  requires: { storage: storeReads, project: App.project },
  async execute({ storage, project }) {
    const stores = await storage.read('listStores', {
      projectId: project.target.projectId,
    })
    return { projectId: project.target.projectId, stores }
  },
})

const connectStoreWrite = kitWrite({
  service: 'storage',
  capability: 'connectStore',
  input: connectRequestSchema,
  effect: (req) => ({
    storeId: req.storeId,
    projectId: req.projectId,
    environment: req.environment,
  }),
})

export const connectStore = defineChange({
  name: 'blob.connect-store',
  input: connectInputSchema,
  target: storeTargetSchema,
  read: readStores,
  write: connectStoreWrite,
  targetId: (target) => ({
    storeId: target.storeId,
    projectId: target.projectId,
    environment: target.environment,
  }),
  plan(observed, input) {
    const store = observed.stores.find((s) => s.id === input.storeId)
    if (!store) return refuse('store-not-found')
    if (store.connectedTo.includes(observed.projectId)) {
      return done({
        storeId: store.id,
        storeName: store.name,
        projectId: observed.projectId,
        environment: 'development',
      })
    }
    if (store.connectedTo.length > 0) return refuse('store-already-connected')

    return propose({
      target: {
        storeId: store.id,
        storeName: store.name,
        projectId: observed.projectId,
        environment: 'development',
      },
      description: {
        change: `Connect "${store.name}" to this project's development environment.`,
        submits: [
          { label: 'Store', value: store.id },
          { label: 'Environment', value: 'development' },
        ],
        separately: 'Pull development environment variables after connecting.',
      },
      request: {
        storeId: store.id,
        projectId: observed.projectId,
        environment: 'development',
      },
    })
  },
})
```

### Walking the running example through five paths

Consider `connectStore` invoked with `{ storeId: 'store_01' }` for a project `prj_app` whose store `store_01` is currently named `"Uploads"` and unconnected.

#### Path 1: Ordinary approval and verified completion

In Pass 1, `readStores` returns `{ projectId: 'prj_app', stores: [{ id: 'store_01', name: 'Uploads', connectedTo: [] }] }`. `plan` returns `propose(...)` with `target` `{ storeId: 'store_01', storeName: 'Uploads', projectId: 'prj_app', environment: 'development' }`, the plain-text `ActionDescription`, and the wire `request`. The work suspends at the `blob.connect-store` act step.

The host renders `description` alongside the project it resolved itself (`prj_app`) and gets approval. Inside `performAction` / `admitAction`, the host checks its attempt record, runs a fresh `readStores`, and invokes Pass 2 (`review`). `plan` returns the same `propose` with identical `target` and `request`, so `review` returns `{ kind: 'ready' }`. The host claims the attempt under `effect(request)`, sends the write once, records `answered`, and resumes the work with `{ kind: 'provider-outcome', outcome: 'answered' }`.

Now Pass 3 runs: the work reads `readStores` again, sees `store_01` connected to `prj_app`, and `plan` returns `done(freshTarget)`. Because `targetId(freshTarget)` matches `targetId(approved.target)`, the work completes with `{ kind: 'done', target: freshTarget }`.

#### Path 2: Concurrent satisfaction before dispatch

Suppose that while the confirmation card is waiting for a click, a teammate connects `store_01` to `prj_app` in the web dashboard without renaming it. The user clicks Approve.

Inside `admitAction`, the host makes a fresh read and runs Pass 2. This time `plan(freshObserved, approved.asked)` returns `done(freshTarget)` where `freshTarget` equals `approved.target` under full equality. `review` recognizes that the exact approved target is already satisfied and returns `{ kind: 'satisfied' }`.

`admitAction` never calls `claim` and the host sends zero outbound writes. Instead, `performAction` resumes the work with `{ kind: 'admission-satisfied', observed: freshObserved }`. The lowered continuation verifies `done` with full `target` equality against `approved.target` and completes immediately with `{ kind: 'already-done', target: freshTarget }` without issuing a third read. Keeping `ChangeReport.kind` as `'already-done'` guarantees that `'done'` means a write was actually dispatched and verified, while `'already-done'` always means zero outbound writes left the host; hosts can still distinguish pre-ask `'already-done'` from post-approval `'admission-satisfied'` through the recorded `Admitted` step answer so review surfaces can display `"Already satisfied, not sent"`.

#### Path 3: Pre-send drift refusal

Two distinct forms of drift can happen between approval and dispatch, and Pass 2 catches both without claiming or sending:

- **Display or parameter drift.** Someone renames `store_01` from `"Uploads"` to `"Production Media"` before the user clicks Approve (whether or not they also connected it). Because Pass 2 checks full `target` equality for both `propose` and `done`, `fresh.target.storeName` no longer matches `approved.target.storeName`, and `review` refuses with `{ kind: 'refused', reason: 'target-changed' }`.
- **Domain precondition drift.** Someone connects `store_01` to a different project `prj_other`, or deletes `store_01`, before dispatch. Pass 2's `plan` returns `refuse('store-already-connected')` (or `refuse('store-not-found')`), and `review` forwards that exact refusal reason (`{ kind: 'refused', reason: 'store-already-connected' }`).

In both cases `admitAction` returns `{ kind: 'refused', reason }`, no attempt is claimed, and no outbound write leaves the host.

#### Path 4: Post-dispatch display-name rename

Now suppose Pass 2 saw `"Uploads"`, the write was sent, and the provider returned `answered`. Immediately afterward, before Pass 3 reads back live state, a teammate renames `store_01` to `"Media Archive"`.

Pass 3 runs `readStores` and calls `plan(afterObserved, input)`, which returns `done({ storeId: 'store_01', storeName: 'Media Archive', projectId: 'prj_app', environment: 'development' })`. Full `target` equality would fail on `storeName` and falsely report `unconfirmed`. Because `connectStore` declared `targetId`, Pass 3 compares `{ storeId: 'store_01', projectId: 'prj_app', environment: 'development' }` on both sides, sees a match, and completes with `{ kind: 'done', target: freshTarget }` carrying the updated display name.

#### Path 5: Unanswered `replay: 'never'` send

Suppose the host claims the attempt and transmits the connect request, and the network drops before any response arrives. The host records `unanswered` and `performAction` returns `{ kind: 'stopped', reason: 'unanswered', attempt }`.

Crucially, the host never resumes the `WorkPlan`, and Pass 3 never runs. As `work.ts` documents, a live read after an unanswered `replay: 'never'` send can only show what is currently true, never whether *this* attempt caused it. The host stops the invocation as `uncertain` / `unanswered` and retains its own attempt record for operator resolution. Similarly, if the transport was never entered (`not-sent`), `performAction` resumes with `{ kind: 'provider-outcome', outcome: 'not-sent' }`, and the lowered continuation returns `{ kind: 'not-sent', target: approved.target }` immediately without wasting a post-read.

### Cross-host and replay-runtime alignment

Because `defineChange` lowers to `WorkPlan`, `ChangeAction` (`ReviewedAction` + `describe`), and `ActionDescription` without assuming any specific UI or transport, three very different host archetypes consume the same product package cleanly.

Interactive editor hosts suspend at the lowered `ActStep`, call `action.describe(approved)` to render a confirmation card (`change`, `submits`, `separately`) alongside host-resolved account and project headers, and run `performAction` (or `admitAction` paired with their own send) once the user approves.

Unattended and ahead-of-time plan-review hosts (such as automation planners or cross-harness approval queues) run Pass 1 to collect a structured proposal (`ActionDescription`, `effect`, and optional caveats) for asynchronous review. When an approver acts hours later, the host runs Pass 2 (`review`) at decision or dispatch time, surfacing honest changed-circumstances verdicts: `"Unchanged at check"`, `"Already satisfied, not sent"`, or the exact refusal reason.

Replay-based durable runtimes (workflow replay engines or fenced-actor hosts) align directly with the three passes. Pass 1's `read` answer is recorded in the `Invocation` history and memoized across approval pauses; Pass 2 runs inside `admitAction` outside the memoized history so live state is always freshly verified right before `claim → send`; Pass 3 runs as a new recorded observation only after an `answered` outcome and is skipped whenever an unanswered `replay: 'never'` send stops the run as `uncertain`.

## Reference-Level Explanation

### Package placement and exports

All transport-neutral authoring primitives live in `@gladeai/agent-plugins/work`:

- `ActionDescription` (moved from `src/kit/action.ts` into `src/work.ts`)
- `defineRead`, `ReadDeclaration`, `ReadStep`
- `defineWrite`, `WriteOptions`, `WriteDescriptor`, `Caveats`
- `defineChange`, `ChangeOptions`, `ChangeDefinition`, `ChangeAction`, `AnyChangeAction`, `isChangeAction`, `ChangeOutcome`, `ChangePlan`, `PlannedChange`, `ChangeReport`, `ChangeRefusalReason`
- `propose`, `done`, `refuse`

`@gladeai/agent-plugins/kit` re-exports `type ActionDescription` from `../work.ts` so existing consumers importing `ActionDescription` from `./kit` experience no breaking change. `./kit` also exports `kitWrite`, `KitWriteOptions`, `KitWriteActionExtra`, and `KitWriteDescriptor`, which layer Kit's `{ service, capability, request }` metadata onto `WriteDescriptor` via `extendAction` so `change.action` statically satisfies `KitAction`, `isKitAction(change.action)` returns `true`, and `performAction` runs unchanged.

`src/work.ts` must never import from `src/kit/*`. Dependency direction remains strictly one-way (`./kit` → `./work`).

### Browser safety and zero-Zod runtime schemas

`@gladeai/agent-plugins` has only three runtime dependencies (`@noble/hashes`, `@standard-schema/spec`, and `yaml`); `zod` is a `devDependency` only, and `pnpm guard:browser` enforces zero Node built-ins or globals over `.`, `./kit`, and `./work` (RFC 0001).

All public schemas accepted by `defineRead`, `defineWrite`, and `defineChange` are `StandardSchemaV1` values. Product authors may supply Zod, Valibot, ArkType, or hand-written Standard Schema validators. Internally, `./work` builds its five composite schemas with zero external schema libraries, following the `version: 1`, `vendor: '@gladeai/agent-plugins'` validator pattern already used by `admitted()` in `src/work.ts`:

- `EMPTY_INPUT`: a `StandardSchemaV1<Record<string, never>, Record<string, never>>` (assignable to `Unasked`) that accepts only plain objects with zero own enumerable keys.
- `changeOutcomeSchema`: accepts `ChangeOutcome` (`'not-sent' | 'answered'`), backing `ActDeclaration.attempt` with `answer: { notSent: 'not-sent', answered: 'answered' }`.
- `descriptionSchema`: validates plain-text `ActionDescription` (`{ change: string, submits: readonly { label: string, value: string }[], separately: string }`, rejecting unexpected keys or non-string fields).
- `snapshotSchema(input, target, writeInput)`: validates `PlannedChange<Asked, Target, Request>` (`{ asked, target, description, request }`) by delegating to `input`, `target`, `descriptionSchema`, and `writeInput`.
- `reportSchema(target, reason)`: validates `ChangeReport<Target, Reason>` across its five discriminated `kind` variants.

`parseSchema` in `src/operation.ts` awaits validation, and `admitted()` in `src/work.ts` currently normalizes every child validator through `Promise.resolve(result).then(...)` to handle both synchronous values and cross-realm Promises. The five internal composite schemas follow that same `Promise`-aware delegation pattern so both synchronous and asynchronous `StandardSchemaV1` schemas work seamlessly, while `plan()` itself remains strictly synchronous.

#### Round-trip schema constraint (`StandardSchemaV1<T, T>`)

`src/work.ts` guarantees that hosts validate retained JSON data and never feed a transformed value back through a non-idempotent schema. In `defineChange`, three schemas (`input`, `target`, and `write.input`) cross two boundaries that require identical supplied and validated types:

1. `PlannedChange` embeds `asked`, `target`, and `request`, and a standalone `performAction` call validates a retained `PlannedChange` through `snapshotSchema` before calling synchronous `review(approved, fresh)`.
2. Inside synchronous `review(approved, fresh)`, `plan(fresh, approved.asked)` returns raw `target` and `request` values that are compared directly against validated `approved.target` and `approved.request` via `sameData`, and `targetId` is called on both Pass 1 and Pass 3 targets.

Therefore, `defineChange` and `defineWrite` constrain all three of `input`, `target`, and `write.input` to non-transforming, round-trip-compatible schemas (`StandardSchemaV1<T, T>`). By contrast, `defineRead`'s `outcome` schema has no such restriction: `Observed` may freely transform raw provider payloads into normalized domain values because `Observed` is validated once per read and never compared across `Supplied` vs. `Validated` boundaries.

### `defineRead`

`defineRead` is a thin specialization of `defineObservation` for zero-argument repeatable reads:

```ts
export interface ReadDeclaration<
  Outcome extends StandardSchemaV1,
  Requires extends Requirements = Requirements,
> {
  readonly name: string
  readonly outcome: Outcome
  readonly requires: Requires & { readonly signal?: never }
  execute(access: Access<Requires>): Promise<Supplied<Outcome>>
}

export type ReadStep<
  Outcome extends StandardSchemaV1,
  Requires extends Requirements = Requirements,
> = ObservationStep<typeof EMPTY_INPUT, Outcome, Requires>

export function defineRead<
  Outcome extends StandardSchemaV1,
  const Requires extends Requirements,
>(
  read: ReadDeclaration<Outcome, Requires>,
): ReadStep<Outcome, Requires>
```

Lowering is direct: `defineRead` calls `defineObservation` with `input: EMPTY_INPUT` and adapts `execute(_request, access) => read.execute(access)`. Because the returned value *is* an `ObservationStep<Unasked, Outcome, Requires>`, it satisfies `isObservation`, works directly with `observeWith` and `ActDeclaration.observe`, and participates in `defineFeature` requirement discovery without wrapping.

### `defineWrite` and transport adapters (`kitWrite`)

`defineWrite` declares a reusable, transport-neutral write contract and stamps `replay: 'never'` automatically:

```ts
export type Caveats = Readonly<Record<string, string | number | boolean>>

export interface WriteOptions<
  Request = unknown,
  Effect = unknown,
  ActionExtra extends object = Record<never, never>,
> {
  readonly input: StandardSchemaV1<Request, Request>
  readonly replay?: 'never'
  effect(request: Request): Effect
  caveats?(request: Request): Caveats
  /** Optional transport adapter hook attaching transport fields onto the lowered `ActStep`. */
  extendAction?(
    extractRequest: (approved: { readonly request: Request }) => Request,
  ): ActionExtra
}

export interface WriteDescriptor<
  Request = unknown,
  Effect = unknown,
  ActionExtra extends object = Record<never, never>,
> extends WriteOptions<Request, Effect, ActionExtra> {
  readonly replay: 'never'
}

export function defineWrite<
  Request,
  Effect,
  ActionExtra extends object = Record<never, never>,
>(
  descriptor: WriteOptions<Request, Effect, ActionExtra>,
): WriteDescriptor<Request, Effect, ActionExtra>
```

Separating transport projection behind `extendAction` prevents key collisions between `WriteDescriptor` (`input`, `effect`, `caveats`, keyed on raw `Request`) and `ActDeclaration` / `ReviewedAction` (`input`, `effect`, `caveats`, keyed on `PlannedChange<Asked, Target, Request>`). Inside `defineChange`, `defineChange` adapts `effect: (approved) => write.effect(approved.request)` and optional `caveats: (approved) => write.caveats!(approved.request)` itself, then merges `write.extendAction?.((approved) => approved.request)` into `defineAct`'s open `Declared` intersection.

In `@gladeai/agent-plugins/kit`, `kitWrite` uses `extendAction` to build a Kit-bound write descriptor:

```ts
export interface KitWriteOptions<Request extends KitInput, Effect> {
  readonly service: string
  readonly capability: string
  readonly input: StandardSchemaV1<Request, Request>
  readonly effect: (request: Request) => Effect
  readonly caveats?: (request: Request) => Caveats
}

export interface KitWriteActionExtra<Request extends KitInput> {
  readonly service: string
  readonly capability: string
  request(approved: { readonly request: Request }): KitRequest
}

export type KitWriteDescriptor<
  Request extends KitInput,
  Effect,
> = WriteDescriptor<Request, Effect, KitWriteActionExtra<Request>>

export function kitWrite<Request extends KitInput, Effect>(
  options: KitWriteOptions<Request, Effect>,
): KitWriteDescriptor<Request, Effect>
```

`kitWrite` delegates to `defineWrite`, attaching `extendAction: (extractRequest) => ({ service, capability, request: (approved) => ({ service, capability, input: extractRequest(approved) }) })`. Because `PlannedChange<Asked, Target, Request>` is a subtype of `{ readonly request: Request }`, the resulting `request` method is statically assignable to `KitActionRules.request` without casts, `isKitAction(change.action)` returns `true`, and `performAction(change.action, approved, call)` executes unchanged.

### `defineChange`, `ChangeAction`, and `ChangeDefinition`

`plan(observed, input)` returns a discriminated `ChangePlan`:

```ts
export type ChangePlan<Target, Request, Reason extends string> =
  | {
      readonly kind: 'propose'
      readonly target: Target
      readonly description: ActionDescription
      readonly request: Request
    }
  | { readonly kind: 'done'; readonly target: Target }
  | { readonly kind: 'refuse'; readonly reason: Reason }

export function propose<Target, Request>(proposal: {
  readonly target: Target
  readonly description: ActionDescription
  readonly request: Request
}): Extract<ChangePlan<Target, Request, never>, { kind: 'propose' }>

export function done<Target>(
  target: Target,
): Extract<ChangePlan<Target, never, never>, { kind: 'done' }>

export function refuse<const Reason extends string>(
  reason: Reason,
): Extract<ChangePlan<never, never, Reason>, { kind: 'refuse' }>
```

`defineChange` accepts the request input schema, target snapshot schema, read step, write descriptor, optional `actionName`, optional `targetId` projection, and the pure synchronous `plan` function, returning a `ChangeDefinition`:

```ts
export type ChangeOutcome = 'not-sent' | 'answered'

export interface PlannedChange<Asked, Target, Request> {
  readonly asked: Asked
  readonly target: Target
  readonly description: ActionDescription
  readonly request: Request
}

export type ChangeReport<Target, Reason extends string> =
  | { readonly kind: 'no-action'; readonly reason: Reason }
  | { readonly kind: 'already-done'; readonly target: Target }
  | { readonly kind: 'done'; readonly target: Target }
  | { readonly kind: 'not-sent'; readonly target: Target }
  | { readonly kind: 'unconfirmed'; readonly target: Target }

export type ChangeRefusalReason<Reason extends string> =
  | Reason
  | 'target-changed'

export interface ChangeOptions<
  Asked,
  Target,
  Observed extends StandardSchemaV1,
  Request,
  Effect,
  Reason extends string,
  TargetId = Target,
  ActionExtra extends object = Record<never, never>,
> {
  readonly name: string
  /** Optional act name for persisted attempt-journal compatibility. Defaults to `name`. */
  readonly actionName?: string
  readonly input: StandardSchemaV1<Asked, Asked>
  readonly target: StandardSchemaV1<Target, Target>
  readonly read: ObservationStep<Unasked, Observed>
  readonly write: WriteDescriptor<Request, Effect, ActionExtra>
  readonly targetId?: (target: Target) => TargetId
  plan(
    observed: Validated<Observed>,
    input: Asked,
  ): ChangePlan<Target, Request, Reason>
}

export type ChangeAction<
  Asked,
  Target,
  Observed extends StandardSchemaV1,
  Request,
  Effect,
  Reason extends string,
  ActionExtra extends object = Record<never, never>,
> = ActStep<
  StandardSchemaV1<
    PlannedChange<Asked, Target, Request>,
    PlannedChange<Asked, Target, Request>
  >,
  StandardSchemaV1<ChangeOutcome, ChangeOutcome>,
  Observed
> &
  ReviewedAction<
    PlannedChange<Asked, Target, Request>,
    Validated<Observed>,
    Effect,
    ChangeRefusalReason<Reason>
  > & {
    describe(approved: PlannedChange<Asked, Target, Request>): ActionDescription
    readonly caveats?: (
      approved: PlannedChange<Asked, Target, Request>,
    ) => Caveats
  } & ActionExtra

export type AnyChangeAction = ChangeAction<
  unknown,
  unknown,
  StandardSchemaV1<unknown, unknown>,
  unknown,
  unknown,
  string
>

export function isChangeAction(value: unknown): value is AnyChangeAction

export interface ChangeDefinition<
  Asked,
  Target,
  Observed extends StandardSchemaV1,
  Request,
  Effect,
  Reason extends string,
  ActionExtra extends object = Record<never, never>,
> {
  readonly request: WorkRequest<
    StandardSchemaV1<Asked, Asked>,
    StandardSchemaV1<
      ChangeReport<Target, Reason>,
      ChangeReport<Target, Reason>
    >
  >
  readonly action: ChangeAction<
    Asked,
    Target,
    Observed,
    Request,
    Effect,
    Reason,
    ActionExtra
  >
  readonly work: WorkDefinition
}

export function defineChange<
  Asked,
  Target,
  Observed extends StandardSchemaV1,
  Request,
  Effect,
  Reason extends string,
  TargetId = Target,
  ActionExtra extends object = Record<never, never>,
>(
  options: ChangeOptions<
    Asked,
    Target,
    Observed,
    Request,
    Effect,
    Reason,
    TargetId,
    ActionExtra
  >,
): ChangeDefinition<
  Asked,
  Target,
  Observed,
  Request,
  Effect,
  Reason,
  ActionExtra
>
```

Passing `change.work` into `feature.use(change.work)` in `src/feature.ts` works out of the box because `isWorkDefinition(change.work)` is `true` and `constructWork(change.work)` exposes `read` on both the observation step and `action.observe`.

### Executing a lowered `ChangeAction` without Kit

A non-Kit host running a `WorkPlan` inspects `stop` when `start(plan, input, observe)` pauses with `stop.at === 'act'`. After narrowing `stop.step` with `isChangeAction(stop.step)`, the host reads `stop.step.describe(stop.input)` for approval presentation and `stop.step.caveats?.(stop.input)` for policy checks, then calls `admitAction(stop.step, stop.input, { observe: freshObserve, claim: hostClaim })`. If admission returns `{ kind: 'satisfied', observed }`, the host resumes with `{ kind: 'admission-satisfied', observed }`; if admission returns `{ kind: 'claimed', attempt }`, the host dispatches `stop.input.request` over its own transport and resumes with `{ kind: 'provider-outcome', outcome: stop.step.answer.answered }` or `stop.step.answer.notSent` (or stops without calling `resume` if the send went unanswered).

### Three-pass lowering and continuation rules

Structural equality across Pass 2, `admission-satisfied`, and Pass 3 uses the same `sameData(left, right)` semantics already defined in `src/work.ts` (recursive value equality on JSON-compatible primitives, arrays, and plain objects, treating an own `undefined` property as equal to an absent property so JSON-retained data compares identically across hosts).

| Stage | Triggered by | Input to `plan` | Equality check | Outcome |
| --- | --- | --- | --- | --- |
| Pass 1 (plan) | Lowered `defineWork` after initial `read({})` | `(initialObserved, input)` | None | `refuse(r)` → `{ kind: 'no-action', reason: r }`; `done(t)` → `{ kind: 'already-done', target: t }`; `propose(p)` → invoke `action({ asked: input, ...p })` |
| Pass 2 (review) | `admitAction` / `performAction` after fresh `action.observe` | `(freshObserved, approved.asked)` | Full `sameData` on `target` AND `request` (for `propose`), or full `sameData` on `target` (for `done`) | `propose` matching both → `{ kind: 'ready' }`; `done` matching `target` → `{ kind: 'satisfied' }`; any `target` or `request` mismatch → `{ kind: 'refused', reason: 'target-changed' }`; `refuse(r)` → `{ kind: 'refused', reason: r }` |
| Continuation (`admission-satisfied`) | Lowered `defineWork` when host resumes with `{ kind: 'admission-satisfied', observed }` (zero outbound writes, no third read) | `(observed, input)` | Full `sameData` on `target` (matching Pass 2) | `done(t)` matching `planned.target` → `{ kind: 'already-done', target: t }`; otherwise → `{ kind: 'unconfirmed', target: planned.target }` |
| Continuation (`not-sent`) | Lowered `defineWork` when host resumes with `{ kind: 'provider-outcome', outcome: 'not-sent' }` (no post-read) | None | None | Completes immediately with `{ kind: 'not-sent', target: planned.target }` |
| Pass 3 (verify) | Lowered `defineWork` ONLY on `{ kind: 'provider-outcome', outcome: 'answered' }`, after a fresh post-write `read({})` | `(afterObserved, input)` | `sameData` on `targetId(verified.target)` vs. `targetId(planned.target)` (defaulting to full `target`) | `done(t)` with matching `targetId` → `{ kind: 'done', target: t }`; anything else (`propose`, `refuse`, or mismatched `targetId`) → `{ kind: 'unconfirmed', target: planned.target }` |

When an attempt enters the transport and ends without a usable answer, `performAction` returns `{ kind: 'stopped', reason, attempt }` with `ActionStop` reason `'unanswered'`, `'unrecorded'`, `'cancelled'`, or `'authority-changed'` (note that `fromRecord` in `src/kit/action.ts` maps an unresolved `Transport` state of `'started'` to the `ActionStop` reason `'unanswered'`). The host never calls `resume`, and Pass 3 is never invoked.

### Asymmetric identity summary

| Surface | Defined on | Compared where | Includes display names? | Grants authority? |
| --- | --- | --- | --- | --- |
| `target` | `ChangePlan` (`propose` / `done`) | Pass 2 (`review`) and `admission-satisfied` continuation via full `sameData` | Yes (anything shown to reviewer) | No |
| `targetId(target)` | `defineChange` (optional; defaults to `target`) | Pass 3 (post-dispatch verify) via `sameData` | No (stable resource IDs only) | No |
| `effect(request)` | `WriteDescriptor` | Host attempt journal (`recall` / `claim` / `standing`) | No (caller-independent canonical key) | No; host checks against pinned app/principal |

### Preserving journal keys on migration (`actionName`)

Hosts key durable attempt records by `(action.name, effect)`. Existing product packages that already have a `kitAction` with a different name than their `WorkRequest` (for instance, a request named `blob.connect` whose act was named `blob.connect-store`) can pass `actionName: 'blob.connect-store'` to `defineChange`. The lowered `WorkRequest` keeps `name`, while the lowered `ActStep` takes `actionName ?? name`. Standing-attempt lookups and in-flight journals remain compatible across the migration with zero data rewrite.

## Drawbacks

Introducing a higher-level DSL inside `@gladeai/agent-plugins/work` expands the entrypoint's exported API surface. Contributors maintaining `@gladeai/agent-plugins` must now preserve invariants at both layers: the low-level `WorkPlan` IR and the three-pass lowering built on top of it.

Reusing one `plan(observed, input)` function across three passes also imposes discipline on authors. `plan` must remain strictly pure and synchronous, `input`, `target`, and `write.input` must use round-trip-compatible schemas (`StandardSchemaV1<T, T>`), and `plan` cannot distinguish Pass 1 from Pass 2 or Pass 3 via hidden side effects. In edge cases where a workflow truly needs asymmetric refusal messages between initial planning and post-approval drift (beyond `'target-changed'`), authors either map the refusal reason at presentation time or drop down to `defineWork` directly.

Finally, `defineChange` intentionally models the common single-verified-change pattern (read, at most one `replay: 'never'` write, optional verify read). Workflows with multiple sequential writes or conditional fan-out still require the lower-level `WorkPlan` IR, meaning teams working across both simple and complex workflows have two idioms to recognize, even though one compiles directly to the other.

## Rationale and Alternatives

### Keep authoring directly on the `WorkPlan` IR (`defineObservation` + `defineAct` + `defineWork`)

The strongest alternative is doing nothing new in `./work` and asking product packages to keep authoring directly against `defineObservation`, `defineAct`, `defineRequest`, and `defineWork`. That keeps the core package minimal, exposes every step explicitly with zero indirection, and already handles arbitrary multi-act DAGs without needing an escape hatch.

Experience authoring real single-change product flows shows why that minimalism pushes complexity to the wrong place. Single-verified-change operations make up the vast majority of agent-assisted configuration writes (connecting a store, setting an environment variable, toggling a deployment flag, adding a domain). When every one of those workflows hand-writes `review`, `describe`, `request`, post-read verification, and a five-variant report envelope, the exact safety invariants that matter most (strict Pass 2 equality on everything shown to the human, zero-write completion on concurrent satisfaction, `targetId`-tolerant Pass 3 confirmation, and no post-read after `not-sent` or `unanswered`) are re-implemented per feature and silently diverge over time. Because `defineChange` lowers directly to `WorkPlan` without hiding or deprecating `defineWork`, multi-step workflows keep the full IR untouched while the 90% case becomes declarative and drift-proof.

### Keep `defineChange` inside `@gladeai/agent-plugins/kit` only

Putting `defineChange` inside `./kit` would avoid any transport-extension generics on `WriteDescriptor`: `defineWrite` could hardcode `{ service, capability, input, effect }`, and `defineChange` could directly call `kitAction`.

The concrete force against that shortcut is host portability. Kit is one important transport adapter, not the only way a host executes an authorized write. Programmatic hosts, direct GitHub or provider API adapters, sandbox-level credential proxies with network-edge enforcement, and standalone plan-review hosts all need the exact same three-pass `plan` contract, `ActionDescription`, and `WorkPlan` lowering without fabricating Kit `service`/`capability` strings or importing `./kit` into transport-neutral product modules. Keeping `defineRead`, `defineWrite`, `defineChange`, `ChangeAction`, and `ActionDescription` in `./work` while leaving `kitWrite` in `./kit` matches the separation `./work` already established with `defineAct` and `admitAction`.

### Use separate `prepare`, `review`, and `verify` callbacks instead of one three-pass `plan`

A familiar imperative DSL could eliminate `.after()` boilerplate while still taking three callbacks: `prepare(observed, input)`, `review(approved, fresh)`, and `verify(approved, after)`. That looks easier to customize when each phase seems slightly different.

In practice, separate callbacks preserve the exact failure mode this RFC exists to remove. Whenever a domain rule changes (for example, rejecting a store whose region mismatches the project, or recognizing an already-connected state), an author who updates `prepare` can still forget to update `review` or `verify`. One pure `plan(observed, input)` makes those three phases structurally impossible to drift apart, while the narrow intentional asymmetry between Pass 2 (strict `target` equality for reviewer fidelity) and Pass 3 (`targetId` equality for rename resilience) is expressed explicitly through one small projection function rather than three duplicated decision trees.

## Prior Art

The three-pass convergence loop in `defineChange` follows the reconciliation model of declarative controllers (such as Kubernetes controllers and Terraform plan/apply/refresh cycles), adapted for human-in-the-loop authorization and non-idempotent `replay: 'never'` writes. Like a declarative reconciler, `plan(observed, input)` computes from current state whether the desired state is already achieved (`done`), blocked (`refuse`), or requires a specific mutation (`propose`). Unlike an autonomous retry loop, however, `defineChange` never retries automatically across an unanswered write: it pins the exact approved snapshot across Pass 2 and hands uncertain transport outcomes to the host's durable attempt journal.

Within `@gladeai/agent-plugins`, this proposal builds directly on `admitAction` (`src/admission.ts`), `defineAct`'s `Declared` extension pattern (`src/work.ts`), and `performAction` (`src/kit/action.ts`), which already separated host admission, durable attempt claiming, and provider-neutral work continuation.

## Unresolved Questions

### Structured `caveats(request)` projection on `WriteDescriptor`

`WriteDescriptor` includes an optional `caveats?(request)` hook alongside `effect(request)` so policy engines and ahead-of-time plan reviewers can evaluate canonical target caveats (matching `AskCaveats = Record<string, string | number | boolean>` in `src/kit/protocol.ts`) directly from the write descriptor. Before Stage 2, we should settle whether `caveats` belongs on transport-neutral `WriteDescriptor` in `./work` or only on transport adapters such as `kitWrite`. Keeping it optional in `./work` helps non-Kit policy engines reuse the same flat key-value caveat vocabulary without importing `./kit`, but we need to ensure its value domain does not accidentally lock `./work` into a Kit-specific grant grammar.

### Parameterized reads vs. zero-argument `defineRead`

Today `ActDeclaration.observe` in `src/work.ts` requires `ObservationStep<Unasked, Observed>`, because `performAction` invokes `observe` with `{}` during Pass 2 without knowing how to derive an observation's arguments from an approved act. `defineRead` follows that contract by omitting input altogether. Some product workflows, however, want to read a single named resource (for example, `getStore({ storeId })`) rather than listing all resources in the project. Before Stage 2, we should decide between two options:

1. Keep `defineRead` strictly zero-argument (`Unasked`) in this RFC, matching `ActDeclaration.observe` (noting that a single `defineRead` can still perform multiple read calls internally against its `requires`), and revisit parameterized act observations separately.
2. Add a separate `defineParameterizedRead` (or an `input` overload on `defineRead`) usable in Pass 1 and Pass 3, paired with an explicit `observeInput(approved)` projector on `ActDeclaration` / `defineChange` for Pass 2.

### Transport-binding seam on `WriteDescriptor`: `extendAction` vs. open `Declared` spreading

The Reference-Level specification proposes an explicit `extendAction(extractRequest)` hook on `WriteDescriptor` so `defineWrite` and `ActDeclaration` never collide on overlapping property names (`input`, `effect`, `caveats`) while letting `kitWrite` attach `{ service, capability, request }` cleanly. The main alternative is mirroring `defineAct`'s open `Declared` spread directly on `defineWrite` plus a `toRequest(rawRequest)` callback that `defineChange` wraps into `request(approved)`. Before Stage 2, we should confirm that `extendAction` gives the cleanest ergonomics for both `kitWrite` and at least one concrete non-Kit transport adapter.

### `ActionDescription` richness for non-interactive plan surfaces

Moving `ActionDescription` (`{ change, submits, separately }`) into `./work` gives interactive confirmation cards and asynchronous plan queues a shared plain-text minimum. As unattended plan-review hosts mature, multi-step plan UIs may also want an optional structured summary (for example, a short machine-friendly `title` or scoped `resource` badge separate from the prose sentence in `change`). Before Stage 2, we should confirm whether `{ change, submits, separately }` is sufficient as the portable Stage 1–2 minimum, with optional structured fields deferred until a real plan UI exercises them.

## Future Possibilities

- **Multi-read composition helper (`combineReads`):** If many `defineChange` workflows need to merge two independently authored `defineRead` steps (for example, workspace state plus remote service state) into one `ObservationStep<Unasked, ...>` for `ActDeclaration.observe`, a small combinator in `./work` can compose their `requires` and `outcome` schemas cleanly without changing `defineChange`.
- **Dry-run and preview helpers:** Because `plan(observed, input)` is pure and `defineChange` exposes its lowered `WorkPlan`, hosts can offer a uniform dry-run preview command that runs Pass 1 only and renders `ActionDescription` (or `already-done` / `no-action`) without ever instantiating an act runner.
- **Typed `resourceId` branding helpers:** Optional lightweight value helpers in `./work` could help authors distinguish caller-independent canonical IDs used inside `effect(request)` from display strings or caller-scoped handles at the type level.
