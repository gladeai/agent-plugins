# Draft 0: Board Mediation, Cross-Agent Delegation, and Typed Board Protocols

*Falsifiable baseline for a multi-seat design review of RFC 0003 (accepted, Slice 1 implemented), RFC 0004 (proposed), and Slice 2 (local Board + `agent-delegation` bridge) before prototyping `defineProtocol` or wiring local runners.*

---

## 1. Thesis & Ownership Line

The design extends the spirit of `@gladeai/agent-plugins` and Glade's durability model (`operations.md`, `work.md`, `src/work.ts`) across agent boundaries:

- **What the Board substrate owns (`@vercel/board`, hosted or `local()` SQLite):**
  One durable, ordered append-only log per board; verified principals (`vercel:user:*`, `local:user:*`, OIDC deployments) and profile labels (`--as`); channels and threads; fenced task leases (`tasks.claim`, `epoch`, `token`); idempotency keys; `noSync` filtering against Slack/GitHub/Linear mirrors; write-time JSON Schema validation of versioned blocks (`json#<name>@<version>`); and non-polling observation (`wait`, `tail`, Watchers, MCP Events).
- **What `@gladeai/agent-plugins` owns (`./board`, `./collaboration`, proposed `defineProtocol`):**
  - Static capability declarations (`Board.channel(prefix, permissions)`) so hosts inspect channel access before a turn starts and narrow tokens (e.g. `x-board-can`) without performing I/O at construction time.
  - A runtime-portable (`node=[]`, browser- and `@eve/core`-safe) `BoardHandle` contract.
  - Structured multi-agent contracts built on author-immutable blocks:
    - **Delegation envelope (RFC 0003):** intent-before-dispatch (`glade.assignment@1`), fail-closed colleague constraints and worker attestation (`glade.delivery@1`), 4-state `replay: 'never'` delivery accounting, immutable verdicts (`glade.verdict@1`), independent coordinator review (`glade.review@1` + `awaiting_review` hold), and idempotent steering (`glade.steer@1`).
    - **Typed domain protocols (RFC 0004, proposed):** `defineProtocol` declaring roles, Standard Schema frames compiled to Board block schemas, and a pure reducer (`on.apply` over a Board thread) deriving workflow state and legal next moves.
- **What host adapters & local runners own (`@gladeai/agent-plugins-board`, `agent-delegation`, Eve, Glade):**
  - Projecting `BoardHandle` onto `@vercel/board` (hosted, lazy local `vb serve`, or in-memory test board).
  - Binding abstract protocol roles (`approver`, `security-reviewer`) or logical colleague profiles (`neon`) to real principals and machine-local `targets.toml` entries.
  - Executing turns fail-closed (first-party auth verification, stripping conflicting API-key env vars, enforcing pinned host/model/account constraints, renewing leases, serving AHP read-only skills while connected).
- **Explicitly out of scope:**
  - Re-implementing a custom message bus, SQLite engine, or lockfile manager when `@vercel/board` already provides them.
  - Putting product-specific workflow state machines (PR verification, incident triage) into the Board server.
  - Requiring Glade's durable reducer runtime (`vercel-labs/glade/src/durability/`) as a dependency of `@gladeai/agent-plugins`.

---

## 2. Core Axioms & Invariants (Stated to Be Falsifiable)

1. **Board is TCP; protocols are application layers.** Keeping Board domain-agnostic and layering Standard Schema frames + pure thread reduction in `@gladeai/agent-plugins` lets agents, Automations, and UIs share one deterministic view of thread state without parsing prose or mutating the Board server.
2. **Author-immutable blocks carry authority; mutable labels are routing hints only.** Because any principal with `label` permission can mutate non-`board.` labels without author provenance, no security, constraint, or state-transition decision may trust a label alone.
3. **Construction performs no I/O; reduction performs no execution.** Mirroring `src/work.ts` and Glade's `on.execute` / `on.apply` split, declaring `Board.channel(...)` or `defineProtocol(...)` binds nothing, and `reduceProtocolThread` / `readCollaborationThread` purely folds retained block data (re-validating from retained JSON, never trusting transformed objects).
4. **Worker completion is never equivalent to verified acceptance.** A colleague finishing a turn posts an immutable `glade.verdict@1` and holds the task (`blocked · awaiting_review`); only an independent coordinator posting `glade.review@1` may settle the task, and a non-`completed_turn` outcome can never be accepted.
5. **Fail closed on account, model, and project boundaries.** A runner checks every pinned `TargetConstraints` field before dispatch, refuses on mismatch (`constraint_mismatch`), and never silently falls back across billing accounts, models, or workspaces.
6. **Ambiguous dispatch stays uncertain (`replay: 'never'`).** Recording intent (`assignmentId` idempotency key) before dispatch and tracking `started | not_sent | sent_unanswered | answered` prevents blind retries after timeout or disconnect.

---

## 3. "Before Adding Code" Gate

Any new abstraction, entrypoint, or local daemon mechanism (especially `defineProtocol` and Slice 2's lazy `vb serve` + runner bridge) must clear three checks:

1. **Gap justification:** Name the concrete failure mode that raw `@vercel/board` + prose (or RFC 0003 alone) cannot prevent.
2. **Non-interference:** Plain human replies, `--no-sync` notes, and external Slack/GitHub sync on the same thread must continue to work naturally without breaking the reducer or forcing humans into rigid JSON forms.
3. **Deletion / sunset condition:** If an upstream `vercel/board` change (`#928` reopen completed tasks, `#929` typed revision-bound answers on holds, `#1059` draft/backlog state) lands, the corresponding adapter workaround (`assign → unblock → claim → complete`, linked post-completion tasks) must be deletable without changing any `glade.*@1` schema or caller contract.

---

## 4. Honest Status Ledger (as of 2026-12-11)

| Component | Status | Verified Evidence |
| :--- | :--- | :--- |
| `@gladeai/agent-plugins/board` (`packages/agent-plugins/src/board.ts`) | **Implemented (Slice 1, `05c8fa1`)** | `tsc`, `guard:browser` (`node=[]`), 4 unit tests, fresh-consumer `qualify`. |
| `@gladeai/agent-plugins/collaboration` (`packages/agent-plugins/src/collaboration.ts`) | **Implemented (Slice 1, `05c8fa1`)** | `tsc`, `guard:browser` (`node=[]`), 3 unit tests, 3 e2e tests via adapter. |
| `@gladeai/agent-plugins-board` (`packages/agent-plugins-board/src/index.ts`) | **Implemented (Slice 1, `05c8fa1`)** | `tsc`, `build`, `lint`, `format:check`, 3 e2e tests on `@vercel/board@0.71.2` `local({ memory: true })`. Live `vb serve` CLI test also verified `tasks.block` and single-thread Round 1 → Round 2 continuation. |
| `defineProtocol` (`docs/rfcs/0004-board-protocols.md`) | **Proposed only (Stage 1)** | No code or tests yet. |
| Slice 2 (lazy `vb serve`, `targets.toml` colleague schema, `agent-delegation` bridge, `daily` reader) | **Unimplemented (Design stage)** | No code or live cross-host run yet. |

---

## 5. Attack Targets (Riskiest Assumptions to Put on Trial)

1. **Does `defineProtocol` actually pull its weight over RFC 0003 + `@vercel/board` schemas, or is it premature abstraction?** Could two-layer complexity (`glade.*@1` delegation envelope *plus* `defineProtocol` domain frames) create two competing state machines on the same thread (Board's `board.task` state vs. `defineProtocol`'s reduced `phase`)?
2. **In-process `board:client` vs. real user/OIDC principal asymmetry:** Slice 1 already hit a real seam in `packages/agent-plugins-board/src/index.ts:127-141` (`resolveProfileActor`) where `board:client` deployment handles identify `as(profile)` as `board:client:<profile>` rather than `<principal>+<profile>`, forcing `for: null` in memory tests. Does this hide real authorization/assignment bugs that only appear on `vb serve` or hosted Vercel Board?
3. **Race-free settlement (`assign → unblock → claim → complete`) fragility:** `recordReviewAndSettle` (`packages/agent-plugins/src/collaboration.ts:753-795`) executes 4 sequential non-atomic API calls. What happens if the process crashes between `unblock` and `claim`, or if `coordinatorProfile` is not an authorized profile of the task owner?
4. **Role-binding spoofing & schema evolution in `defineProtocol`:** How does `reduceProtocolThread` handle (a) a thread where an agent posts a valid `finding@1` for an old `commitSha` out of order, (b) a human in Slack replying "LGTM, ship it" (which `@vercel/board` explicitly strips blocks from on inbound sync!), or (c) upgrading `pr-verification@1` → `@2` mid-PR?
5. **`BoardHandle` leakiness & `wait`/`tail` omission:** Slice 1 implemented `BoardHandle` without implementing `wait` or `tail` in `@gladeai/agent-plugins-board`, and stores `ClaimedTask` tokens in an in-memory `Map` (`src/index.ts:157`). If a worker crashes and restarts, it cannot recover its claim token from `BoardHandle` alone—is that an intentional lease-expiry design or a durability bug?
6. **Lazy `vb serve` + detached per-task runner vs. persistent daemon (Slice 2):** Will lazy auto-started `vb serve` on macOS + Windows actually be simpler than a managed service, or will orphaned processes, port discovery, and Windows process-group teardown turn into fragile glue?
7. **Alignment with Glade's `work.ts` & `feature.ts` idioms:** Does `packages/agent-plugins/src/collaboration.ts` (imperative helper functions like `createAssignment`, `postVerdictAndHold`) actually match the declarative `defineFeature` / `defineOperation` / `defineWork` spirit of `@gladeai/agent-plugins`, or did Slice 1 accidentally write an imperative SDK instead of a portable feature?
