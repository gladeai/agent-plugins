# PER 0003-slice-1: Board Capability, Collaboration Protocol, and `@vercel/board` Adapter

**RFC:** [RFC 0003: Board Mediation and Cross-Agent Delegation](../rfcs/0003-board-mediation-and-delegation.md) (`stage: accepted`)

## Scope of Slice 1

1. **`@gladeai/agent-plugins/board`** (`packages/agent-plugins/src/board.ts`):
   - `BOARD_PROVIDER = 'board'`
   - `Board.channel(prefix, permissions)` returning a `BoardRequirement<BoardHandle>` (`Requirement<BoardHandle>`), `isBoardRequirement(...)`, `boardAccessOf(...)`
   - Runtime-portable `BoardHandle`, `BoardMessage`, `BoardThread`, `BoardBlock`, `BoardTask`, `BoardClaim`, `BoardEvent`, and `formatBlock(schema, data)` helper
   - Zero Node imports (`node=[]`), verified by `pnpm guard:browser`
2. **`@gladeai/agent-plugins/collaboration`** (`packages/agent-plugins/src/collaboration.ts`):
   - Standard-Schema-compatible validators and TypeScript interfaces for `glade.assignment@1`, `glade.delivery@1`, `glade.verdict@1`, `glade.review@1`, and `glade.steer@1`, plus their JSON Schema definitions (`COLLABORATION_BOARD_SCHEMAS`) for board schema registration
   - Pure protocol helpers: `checkTargetConstraints(...)` (fail-closed constraint check), `validateSteerIdempotency(...)`, `createAssignment(...)`, `postDelivery(...)`, `postVerdictAndHold(...)`, `recordReviewAndSettle(...)` (race-free `assign → unblock → claim → complete/fail`), `continueOnThread(...)` (single-thread `needs_followup` + `glade.assignment@1` reply + `unblock`), and `readCollaborationThread(...)` (reconstructs assignment/deliveries/verdicts/reviews from author-immutable blocks, never trusting mutable labels)
   - Zero Node imports (`node=[]`), verified by `pnpm guard:browser`
3. **`@gladeai/agent-plugins-board`** (`packages/agent-plugins-board/`):
   - Concrete adapter projecting `BoardHandle` onto `@vercel/board` (`createVercelBoardHandle(board, opts)`), with lazy `ensureCollaborationSchemas(board)` helper and per-profile claim token handling
   - End-to-end integration tests running against `@vercel/board/backend-local` `local({ memory: true })`:
     1. Assignment creation with `idempotencyKey` and `glade.assignment@1` block
     2. Fail-closed `constraint_mismatch` refusal before dispatch
     3. Worker claim, `--no-sync` `glade.delivery@1` attestation, immutable `glade.verdict@1`, and `tasks.block(..., { kind: 'awaiting_review' })`
     4. Single-thread multi-round continuation (`needs_followup` → Round 2 `glade.assignment@1` reply → `unblock` → Round 2 claim/verdict)
     5. Race-free coordinator settlement (`assign(id, coordinator) → unblock → claim → complete`) and verification that reviewing a failed turn never marks it accepted
     6. Idempotent `glade.steer@1` (matching payload succeeds; mismatched payload refused; non-steering harness refuses with `unsupported_capability`)

## Explicit Expectations

- **E1 (Browser seal):** Adding `./board` and `./collaboration` to `packages/agent-plugins/scripts/guard-browser-core.ts` passes with `node=[]` and no forbidden Node globals.
- **E2 (In-process `@vercel/board` parity):** `@vercel/board`'s `local({ memory: true })` supports `schemas.create`, `tasks.create/claim/block/unblock/assign/complete/fail`, `noSync`, and `message.blocks` identically to `vb serve`, letting Slice 1 tests run in-process in milliseconds without spawning a daemon.
- **E3 (Claim token ergonomics):** In `@vercel/board`'s JS handle (`team.as(profile)`), we expect `tasks.claim` to return `{ epoch, token }` which must be passed to `tasks.block`, `tasks.complete`, `tasks.fail`, `tasks.renew`, and `tasks.release` — so the adapter must track active claim tokens per `(taskId, profile)` internally so `BoardHandle.tasks.block(taskId, ...)` stays clean.
- **E4 (Existing qualification untouched):** `pnpm verify` in `@gladeai/agent-plugins` (including `qualify` fresh-consumer install) stays green, and `@gladeai/agent-plugins-board` passes its own `check`, `build`, `test`, `lint`, and `format:check`.

## Out of Scope for Slice 1

- Lazy `vb serve` daemon launcher and `agent-delegation` (`targets.toml`) local runner bridge (Slice 2).
- Updating `docs/canon/` (happens at Stage `2→3`).

## Evaluation Notes (Self-Evaluated, 2026-12-11)

- **E1 (Browser seal): Passed.** `pnpm guard:browser` passed across `src/index.ts`, `src/kit/index.ts`, `src/work.ts`, `src/board.ts`, and `src/collaboration.ts` with `node=[]` and zero forbidden Node globals.
- **E2 (In-process `@vercel/board` parity): Passed with one nuance discovered.** `local({ memory: true })` supports `createSchema`, `tasks.*`, `noSync`, and `message.blocks` in ~70ms total. One real distinction surfaced: in-process deployment handles (`board:client`) identify `board.as(profile)` actors as `board:client:<profile>` rather than `<principal>+<profile>` (which user/HTTP tokens use), so `resolveProfileActor` only synthesizes `<principal>+<profile>` for non-`board:client` principals.
- **E3 (Claim token ergonomics): Passed.** `createVercelBoardHandle` tracks active fenced `ClaimedTask` handles per `(profile, taskId)`, keeping `BoardHandle.tasks.{renew,release,block,complete,fail}` clean by task ID.
- **E4 (Qualification & workspace checks): Passed.** `pnpm verify` passed (`204/204` tests in `@gladeai/agent-plugins`, `0` lint/format issues, fresh-consumer tarball `qualify` green after tightening the `workspace:` forbidden-text check to `"workspace:` so a JSON Schema property named `workspace:` doesn't false-positive), and `@gladeai/agent-plugins-board` passed `check`, `build`, `test` (`3/3` end-to-end tests on `local({ memory: true })`), `lint`, and `format:check`.
- **Independent review status:** Self-evaluated only so far; ready for an independent review pass or Slice 2 (lazy `vb serve` + `agent-delegation` bridge).
