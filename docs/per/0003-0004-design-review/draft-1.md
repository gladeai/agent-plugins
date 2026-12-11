# Draft 1: Revised Architecture — Board Mediation & Cross-Agent Delegation

*Revised 2026-12-11 after the 4-seat design review ([synthesis.md](synthesis.md)). Strictly separates implemented reality from proposed next steps.*

---

## 1. Surviving Ownership Line

- **Board substrate (`@vercel/board`, hosted or local `vb serve`):** Append-only log, verified principals, channels/threads, fenced task leases (`epoch` + `token` + `tasks.held`), idempotency keys, `noSync`, write-time JSON Schema validation of versioned blocks, and `wait`/`events`/Watchers/MCP Events.
- **`@gladeai/agent-plugins/board` (zero-dep, browser-safe `node=[]`):**
  - Static channel-access declarations (`Board.channel(prefix, permissions)`), `isBoardRequirement`, `boardAccessOf` (walking `AgentFeature | WorkPlan | AnyObservation | AnyOperation`), and `formatBoardBlock`.
  - Clean separation matching `@gladeai/agent-plugins/kit`: **read-only `BoardReads`** for repeatable `defineOperation`/`defineObservation` steps, and **host-performed `boardAction` (`defineAct`, `replay: 'never'`)** for board writes/task mutations—with caller profile pinned by the host (`ProviderSession`), never switched by package code via `as(profile)`.
  - Method/field names aligned structurally with `@vercel/board` (including explicit `{ epoch, token }` + `tasks.held`) so the adapter layer stays thin and cross-process safe.
- **Delegation feature (`@gladeai/agent-plugins/collaboration` or sibling feature package):**
  - Single-source schemas (`StandardSchemaV1 & StandardJSONSchemaV1`) for `glade.assignment@1`, `glade.delivery@1`, `glade.verdict@1`, `glade.review@1`, `glade.steer@1`.
  - Pure invariants: `checkTargetConstraints`, `evaluateSteer`, `canDispatchAssignment` (enforcing `replay: 'never'` on `sent_unanswered`), and a reconciled `readCollaborationThread` returning linked state + explicit diagnostics (never silent drops).
  - Declarative `defineFeature` / `defineObservation` / `defineAct` surface for model-facing callers, plus idempotent, thread-verified settlement (`assign → unblock → claim → complete/fail` with deterministic `idempotencyKey`s and `board.as(coordinatorProfile)`).
- **Deferred (RFC 0004 `defineProtocol`):** Remains Stage 1 (`proposal`). Do not build a client-side `reduce` + `legalMoves` + ambient `roleBindings` FSM until >=2 real Board-mediated features run in production and demonstrate what genuinely repeats beyond write-time block validation (`defineBoardBlock`).

---

## 2. "Before Adding Code" Gate (Updated)

1. **No competing state machines:** New abstractions must either project onto Board's native `board.task` state or remain strictly read-only views with explicit diagnostics—never a second state machine that can bypass `awaiting_review` or diverge from `board.task`.
2. **Real principal tests required:** No adapter or collaboration test may rely on `board:client` silently nulling out `for:` assignments; authorization, `owns`, and `claimable` must be verified against a real user/HTTP principal (`vb serve`).
3. **Every write is idempotent & fenced:** Every protocol block write carries a deterministic `idempotencyKey`, and every claimed task mutation carries an explicit `{ epoch, token }` fencing proof.
4. **Non-interference with human prose & sync:** Plain replies in Slack/GitHub/Board never break thread readers, and human approval flows degrade cleanly when inbound sync strips blocks.

---

## 3. Revised Slice 2 Local Ops Design

- **Single explicit Local Board:** `glade board up | status | logs | stop` managing one singleton `vb serve` instance on a fixed port (`launchd` user agent on macOS; explicit foreground/service on Windows), honoring `BOARD_URL` when set and failing with a clear actionable error when unreachable—eliminating multi-caller startup races, ephemeral ES256 key invalidation surprises, port-0 dual SQLite writers, and stale token files.
- **Single observable worker loop:** `glade worker` watching `delegation/` via `@vercel/board`'s native `tasks.claim({ channel, wait })` / `events`, enforcing `targets.toml` constraints fail-closed, persisting `{ epoch, token }` across restarts via `tasks.held`, and exposing clear `status`/`logs`/`stop` instead of orphaned detached per-task child trees.

---

## 4. Honest Implementation & Evidence Ledger (2026-12-11)

| Item | Current State | Known Gaps Found by Review |
| :--- | :--- | :--- |
| `packages/agent-plugins/src/board.ts` | Implemented (`05c8fa1`), `node=[]` green | Monolithic read+write `BoardHandle`, exposes `as(profile)`, omits `token`/`held()`, `boardAccessOf` doesn't walk `AgentFeature`/`WorkPlan`, `wait`/`tail` unimplemented. |
| `packages/agent-plugins/src/collaboration.ts` | Implemented (`05c8fa1`), `node=[]` green | 573 lines of drifting dual schemas (no `StandardJSONSchemaV1`), imperative helpers instead of `defineFeature`/`defineAct`, missing `idempotencyKey`s, `recordReviewAndSettle` claims on bare handle (409 on real principals) and trusts `opts.verdictOutcome`, `replay: 'never'` not enforced in code. |
| `packages/agent-plugins-board/src/index.ts` | Implemented (`05c8fa1`), 3 e2e tests on `local({ memory: true })` | `resolveProfileActor` masks `for:` with `null` on `board:client`, hidden in-memory `claims` `Map`, unfenced `tasks.block` fallback. |
| `docs/rfcs/0004-board-protocols.md` | Stage 1 (`proposal`) | Unresolved dual-state-machine, Slack blockless human reply, `@1→@2` mid-thread upgrade, and ambient `roleBindings` spoofing issues. Hold at Stage 1. |
| Slice 2 (local `vb serve` + `targets.toml` worker) | Unimplemented | Pivot from lazy multi-caller auto-start + detached per-task runners to explicit singleton `glade board up` + `glade worker`. |
