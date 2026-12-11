# Cross-Examined Synthesis & Bill of Materials: RFC 0003 & RFC 0004 Design Review

*Completed 2026-12-11 across 4 independent read-only seats (Protocol Semantics, Substrate & Fencing, Glade Idiom, Deletion & Local Ops Pragmatism). Every cited `file:line` was re-verified directly against the checked-out source.*

---

## 1. Unanimous & High-Confidence P0 Findings (Verified in Source)

### P0-1. `recordReviewAndSettle` has a live 409 `task_assigned` bug masked by `local({ memory: true })`
- **Verified in:** `packages/agent-plugins-board/src/index.ts:128-143`, `packages/agent-plugins/src/collaboration.ts:817-824`, `packages/agent-plugins-board/test/adapter.test.ts:45,153-167`.
- **What happens:** `resolveProfileActor` returns `null` when `me.kind === 'deployment' && me.principal === 'board:client'`, so in-memory tests silently set `for: null` on `create` and `assign`. On `vb serve` or hosted Vercel Board (real user principals `local:user:*` / `vercel:user:*`), `assign(threadId, 'coordinator')` sets `for: <principal>+coordinator`, and then `board.tasks.claim(threadId)` (`collaboration.ts:819`) runs on the **bare** `board` handle instead of `board.as(opts.coordinatorProfile)`—throwing `409 task_assigned`.
- **Action:** Delete the `board:client` `null`-fallback in `resolveProfileActor`, claim via `board.as(opts.coordinatorProfile)` (or settle as the owning principal without reassigning to a sub-profile), and add an integration test against real user-principal HTTP (`vb serve`) so `for`, `owns`, and `claimable` are actually exercised.

### P0-2. Hidden in-memory `claims` Map breaks cross-process fencing & forces an unsafe `block` fallback
- **Verified in:** `packages/agent-plugins-board/src/index.ts:160-171, 286-305`, `packages/agent-plugins/src/board.ts:76-80, 97-116`.
- **What happens:** `@vercel/board` explicitly exposes `ClaimedTask.token` and `board.tasks.held(id, { epoch, token })` for cross-process / post-restart fenced operations. `BoardHandle` strips `token` from `BoardClaim`, hides `ClaimedTask` in a closure `Map`, and falls back to unfenced `board.tasks.block` (`index.ts:299-303`) when no claim is in the `Map`.
- **Action:** Expose the opaque fencing proof (`{ epoch, token }`) on `BoardClaim` and add `tasks.held(taskId, proof)` (or pass the claim handle explicitly) so detached runners and restarts preserve fencing and `block` fails closed with `claim_lost`.

### P0-3. Missing `idempotencyKey`s and caller-trusted invariants in `collaboration.ts`
- **Verified in:** `packages/agent-plugins/src/collaboration.ts:741-745, 759, 769, 795-824, 861-863`.
- **What happens:**
  - `postDelivery`, `postVerdictAndHold`, `recordReviewAndSettle`, and `continueOnThread`'s review reply pass **no** `idempotencyKey`, so crash-retries duplicate `glade.delivery@1` / `glade.verdict@1` / `glade.review@1` blocks.
  - `recordReviewAndSettle` trusts caller-supplied `opts.verdictOutcome` (`795, 800-806`) instead of reading `review.verdictMessageId` from the thread, and `postVerdictAndHold` trusts caller-supplied `opts.autoComplete` (`769`) instead of checking `assignment.reviewPolicy`.
  - `replay: 'never'` (`sent_unanswered`) is only a schema enum—no code enforces it before dispatch.
- **Action:** Derive deterministic `idempotencyKey`s for all 5 block types, read `reviewPolicy` and `verdictOutcome` from the thread's immutable blocks, make settlement idempotent on current `taskState`, and add a pure `canDispatchAssignment(view, assignmentId)` guard that refuses retry on `sent_unanswered`.

### P0-4. 573 lines of duplicated schemas in `collaboration.ts` with active drift
- **Verified in:** `packages/agent-plugins/src/collaboration.ts:117-590`.
- **What happens:** Hand-rolled Standard Schema validators (`117-378`) and raw JSON Schemas (`380-590`) have already drifted: 19 fields check `isNonEmptyString` in JS while JSON Schema lacks `minLength: 1`; `attested.reasoning` is in JSON Schema (`500`) but unchecked in JS (`256-277`); and `makeStandardSchema` omits `StandardJSONSchemaV1`, making all 5 schemas incompatible with `defineOperation` and RFC 0004's `protocolBoardSchemas`.
- **Action:** Collapse to a single source of truth (either a small descriptor emitting both `StandardSchemaV1` and `StandardJSONSchemaV1`, or moving delegation into a feature package using Zod v4).

### P0-5. `Board.channel(...)` and `collaboration.ts` break `@gladeai/agent-plugins`'s read/write & declarative idioms
- **Verified in:** `packages/agent-plugins/src/board.ts:122-144, 167-246`, `packages/agent-plugins/src/collaboration.ts:704-873`, compared against `src/kit/connection.ts:30-33`, `src/kit/access.ts:57-83`, `src/feature.ts:48-91`, `src/work.ts:58-65, 196-231`.
- **What happens:**
  - `BoardHandle` puts reads, writes, task mutations, *and* `as(profile)` on one handle—breaking the `kit` rule that `Requirement<Handle>` bound to `defineOperation`/`defineObservation` is repeatable-read-only while writes go through `defineAct` (`replay: 'never'`), and allowing package code to switch profiles via `as(profile)` instead of host-pinned `ProviderSession`.
  - `boardAccessOf` only walks `AnyOperation | Requirements`, not `AgentFeature | WorkPlan | AnyObservation`.
  - `collaboration.ts` exports imperative async functions rather than `defineFeature` / `defineOperation` / `defineAct`.

---

## 2. Explicit Inter-Seat Tensions (For User Judgment)

### Tension A: What should happen to `defineProtocol` (RFC 0004)?
- **Seats 1 & 4 (`Delete` / defer):** Zero Board-mediated features run in production today. `defineProtocol`'s client-side `reduce` + `legalMoves` risks a competing state machine alongside `board.task` and `glade.*@1`, breaks under mid-thread `@1`→`@2` upgrades and blockless Slack/GitHub human replies, and relies on ambient read-time `roleBindings` (which aren't anchored in the log and don't stop profile spoofing on a shared principal). Their recommendation: **do not build `defineProtocol` now**; if domain blocks are needed, ship a tiny ~30-line `defineBoardBlock(schema)` helper for write-time Board validation, and revisit choreography only after >=2 real features run on Board.
- **Seat 3 (`Narrow`):** Keep *only* the pure schema-registration + thread-folding primitive (`frames` with `StandardSchemaV1 & StandardJSONSchemaV1` + `reduceThread` returning `{ state, frames, diagnostics }`), delete standalone tool projection and dynamic `legalMoves` tool-hiding, and compose it into `defineFeature` via `defineObservation` + `defineAct`.
- **Coordinator synthesis:** These actually converge cleanly on the immediate move: **do not prototype `defineProtocol`'s `legalMoves` / `roleBindings` / tool-projection machinery right now.** If we want typed domain blocks for PR Verification or Delegation, a tiny `defineBoardBlock` + pure fold helper gives 90% of the value with zero competing state machine—and keeps RFC 0004 honestly at Stage 1 (`proposal`) until real features test what actually repeats.

### Tension B: Keep `BoardHandle` + `@gladeai/agent-plugins-board`, or type directly against `@vercel/board`?
- **Seat 4 (`Replace with native`):** `BoardHandle` is a 15-method shallow wrapper over `@vercel/board` that renames fields, hides `ClaimedTask.token`/`tasks.held`/`tasks.list`/`events`/`wait`, and forces an extra package (`@gladeai/agent-plugins-board`). Since `@vercel/board`'s default export is already browser-safe, typing `BoardRequirement` against a minimal structural subset of `@vercel/board`'s native shape would eliminate the wrapper package entirely.
- **Seat 3 (`Narrow`):** Keep `@gladeai/agent-plugins/board` dependency-free (`node=[]`, zero `@vercel/board` / `zod` / `jose` transitive deps), split it into read-only `BoardReads` (for `defineOperation`/`defineObservation`) and host-performed `boardAction` (`defineAct`), and remove `as(profile)` from package-facing handles.
- **Coordinator synthesis:** You can get **both** wins at once: keep `@gladeai/agent-plugins/board` zero-dep with read-only `BoardReads` + `boardAction` (`defineAct`), **and** align its method/field names 1:1 with `@vercel/board` (including `ClaimedTask` / `held(id, { epoch, token })` / `thread` / `id`) so `@vercel/board` satisfies it structurally with almost zero translation code.

### Tension C: Slice 2 Local Ops — Lazy auto-started `vb serve` vs. Explicit managed service
- **Seat 4 (backed by `@vercel/board`'s actual `serveLocal` source):** `serveLocal` generates ephemeral ES256 keys on every restart (invalidating cached tokens), has no built-in PID file, idle shutdown, or startup lock, and removes its token file only in `close()`. Multi-caller lazy auto-start + port-0 discovery risks dual SQLite writers (`SQLITE_BUSY`), split SSE streams, stale token files on `SIGKILL`/Windows crash, and orphaned detached per-task runners.
- **Recommendation for Slice 2:** Use **one explicit singleton local board command** (`glade board up|status|logs|stop` wrapping `vb serve` on a fixed port, `launchd` on macOS / explicit foreground or service on Windows, failing fast with a clear `"Run: glade board up"` message if unreachable) and **one observable worker loop** (`glade worker`) rather than ad-hoc lazy spawning from every CLI call + detached per-task child trees.

---

## 3. Ranked Execution Order (`Delete` → `Replace with native` → `Narrow` → `Keep`)

1. **`Delete` / defer `defineProtocol`'s FSM, `legalMoves`, and ambient `roleBindings` (RFC 0004):** Keep RFC 0004 at Stage 1 (updating it with the Slack-prose, `@1→@2`, and dual-state-machine findings) rather than prototyping `defineProtocol` now.
2. **`Delete` the `board:client` `null`-assignment mask (`packages/agent-plugins-board/src/index.ts:139-141`) and the unused `glade.note: '1'` label (`collaboration.ts:744`):** Fix `recordReviewAndSettle` to claim with `board.as(coordinatorProfile)` and add a real `vb serve` user-principal test.
3. **`Replace with native` hidden `claims` Map (`index.ts:160-171`):** Surface explicit fenced `BoardClaim` (`{ taskId, epoch, token }`) + `tasks.held(taskId, proof)` backed by `@vercel/board`'s native `tasks.held`, and remove the unfenced `tasks.block` fallback.
4. **`Narrow` `collaboration.ts`:**
   - Collapse the 573 lines of duplicated schemas (`117-590`) into one single-source schema definition supporting both `StandardSchemaV1` and `StandardJSONSchemaV1`.
   - Add deterministic `idempotencyKey`s to `postDelivery`, `postVerdictAndHold`, `recordReviewAndSettle`, and `continueOnThread`; read `verdictOutcome` and `reviewPolicy` from the thread; add `canDispatchAssignment` to enforce `replay: 'never'`; and emit diagnostics in `readCollaborationThread`.
   - Express the model-facing delegation surface via `defineFeature` / `defineObservation` / `defineAct` (matching `features.md`).
5. **`Narrow` `board.ts`:** Split read-only `BoardReads` from write `boardAction`, remove `as(profile)` from package-facing handles, extend `boardAccessOf` to walk `AgentFeature | WorkPlan | AnyObservation`, and align method shapes structurally with `@vercel/board`.
6. **`Replace` Slice 2's lazy multi-caller `vb serve` + detached per-task runners** with a single explicit `glade board up|status|logs|stop` + observable `glade worker` loop.
7. **`Keep`:** `Board.channel(...)`, `formatBoardBlock`, the 5 `glade.*@1` epistemic concepts (`assignment`, `delivery`, `verdict`, `review`, `steer`), `checkTargetConstraints`, `evaluateSteer`, single-thread `awaiting_review` + `needs_followup` continuation, and the `node=[]` browser-safe core guard.
