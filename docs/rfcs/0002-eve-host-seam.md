---
stage: proposal
---

# RFC 0002: Mounting Portable Feature Plugins on Programmatic Eve

## Summary

Add a programmatic host adapter to `packages/agent-plugins-eve` that mounts `@gladeai/agent-plugins` feature packages onto Eve's programmatic kernel (`@eve/core` and `defineHarness`), while keeping the existing compiled `extension/` adapter intact.

Validate the boundary by running `vscode-vercel`'s unmodified `blob-setup` feature package inside a real `@eve/core` `createCoreSession` / `FencedActor` turn, and distill the four harness gaps that surfaced into four clean primitive enhancements for `defineHarness` v2 (`vercel/eve#7606`).

## Motivation

Making a Vercel product feature agentic today means repeating the same product logic across hosts: VS Code Copilot, Eve / Vercel Agent, Automations, and v0. When each host carries its own copy of guidance, read operations, write guards, and permission rules, behavior drifts and maintenance multiplies.

`@gladeai/agent-plugins` solves the package side. A feature like `blob-setup` declares its guidance, narrow Kit read requirements, restartable observations, and single-send writes without knowing which host will run it. VS Code Copilot already executes that package natively — proving the contract works in a host Vercel does not control.

Until now, `packages/agent-plugins-eve` only targeted Eve's compiled-filesystem extension layout, which required a build step and only delivered instructions and skills. Now that Eve has converged on a browser-safe programmatic kernel (`@eve/core`), a fixed-DAG harness (`defineHarness` in `vercel/eve#7606`), and explicit platform lifetimes (`definePlatform`), both sides have a clean place to meet.

## Guide-Level Explanation

Think of a harness like Eve as a set of **sockets**, and a feature package built with `@gladeai/agent-plugins` as the **plug** that fits them.

The harness owns turn identity, human-in-the-loop approvals, budgets, session streams, and durable execution. The feature package owns product meaning and safety rules, without replacing the harness underneath.

### One feature, two hosts

Take `blob-setup` (from `vscode-vercel`). The package declares three things:

- **A narrow observation** (`observeStores`) that reads the current project's Blob stores through `App.project` and a narrow Kit read handle.
- **A single-send write** (`connectExistingBlob`) that re-checks live store state before claiming an attempt, and refuses silent retries if interrupted without an answer (`replay: 'never'`).
- **Adaptive guidance** (`blobSetup`) that changes what it tells the model depending on whether the host offered Blob tools, disabled them, or left them unknown.

Notice what `blob-setup` does *not* know. It does not know whether the user is in VS Code or Eve, how credentials are stored, how approvals are rendered, or how turn state is persisted.

On **VS Code**, `vscode-vercel` binds `App.project`, local Kit standing, and its native `ActionTool` executor. On **programmatic Eve**, `packages/agent-plugins-eve` mounts the exact same package onto `@eve/core`:

1. **Before a turn starts:** Register offered tools via `provideTools` and expose `kitAccessOf(plan)` for static inspection or Permission Oracles without running plugin code.
2. **During turn shaping:** Run synchronous plugin preparation to shape `tools` and `instructions` from the capabilities this Eve host actually bound.
3. **During execution:** Memoize sequence observations via `ctx.step(...)` so Eve's replay-based `FencedActor` does not repeat them across `ctx.ask(...)` approval pauses, run a **fresh** un-memoized pre-send `observe → review → claim → send` after approval, and stop cleanly as uncertain if a `replay: 'never'` send goes unanswered.

## Reference-Level Explanation

### Package layout

`packages/agent-plugins-eve` keeps its compiled `extension/` directory untouched so existing compiled-Eve consumers and tests continue to work.

Alongside it, we add a browser-safe programmatic adapter (`src/harness.ts` and `src/eve-core.ts`) targeting `@eve/core` and `defineHarness`. It depends only on browser-safe `@gladeai/agent-plugins` (RFC 0001) and structural Eve primitives, so it runs cleanly inside `@eve/core`'s `node=[]` boundary.

### Four distilled primitive enhancements for `defineHarness` v2 (`vercel/eve#7606`)

Mounting `blob-setup` onto a real `@eve/core` `createCoreSession` turn proved that `defineHarness` v2 already gets the core shape right, while exposing four places where generalizing an existing `#7606` primitive eliminates side-channel wrappers and improves Eve itself:

| Existing `#7606` primitive | Proposed enhancement | Why Eve itself benefits |
| --- | --- | --- |
| Static `provideTools` + `activeStages` | **Generalize static declarations (`provide`)** to include skills and typed requirement manifests (`kitAccessOf()`). | Enables pre-turn inspection, Permission Oracles, and programmatic skills without the filesystem compiler. |
| `instructions(ctx, below)` (`readonly string[]`) | **Structured prompt sections** (`string \| { text, origin, cacheable? }`). | Preserves prompt-cache prefix stability across dynamic harness layers, not just plugins. |
| `HostPorts` (`core-host.ts`) | **Generic typed capability port (`Provider<Need>`)** mapping unmet needs onto existing HITL intake. | Keeps Kit, Vercel, and product-specific bindings out of `@eve/core` while letting any tool declare needs cleanly. |
| `HarnessNextCall.status` (`completed \| failed \| denied \| cancelled`) | **Add `uncertain` (4-state transport) + pre-send admission** for `replay: 'never'` tools. | Prevents any non-idempotent Eve tool (deploys, payments, GitHub writes, Blob connect) from treating an interrupted send as a retryable failure. |

A fifth question sits above these four: whether `@gladeai/agent-plugins` should wrap `defineHarness` externally or become the portable contract that `defineExtension` delegates to. Long-term, keeping these four guarantees only in an external wrapper leaks at the boundary (prompt caching breaks once instructions flatten to strings; retry policies cannot distinguish `uncertain` from `failed`; Permission Oracles cannot inspect wrapper-only fields).

### Live proof results (Dec 11, 2026)

Running `vscode-vercel`'s unmodified `packages/blob-setup` inside a live `@eve/core` `createCoreSession` + `FencedActor` turn (`src/embed/agent-plugins-blob-proof.test.ts` and `packages/agent-plugins-eve/test/harness-blob-setup.test.ts`) verified:

- **Zero-execution static inspection:** `kitAccessOf` extracts the exact 4 narrow Vercel capabilities (`getTeams`, `getProjects`, `listStorageStores`, `connectStorageStore`) before any session starts.
- **Native HITL pause/resume:** `connectExistingBlob` parks the `FencedActor` session via `ctx.ask(...)` with `blob-setup`'s own `describeConnection` text, sends nothing while parked, and completes cleanly on `session.answer(..., { optionId: 'approve' })`.
- **Replay vs. fresh pre-send review:** `FencedActor` replays durable tool bodies from the start when resuming after `ctx.ask(...)`. Memoizing sequence observations with `ctx.step(...)` while leaving `performAction`'s pre-send `observe` un-memoized gave the exact required invariant: earlier reads do not repeat on resume, yet pre-send `review` always checks live state right before claiming and sending.
- **Uncertain stop on interrupted send:** Returning `{ kind: 'unanswered' }` stops the write without retrying or running a post-read (2 `listStorageStores` calls instead of 3), and a follow-up call for the same effect stops as `previous-attempt`.

## Drawbacks

Prototyping while `defineHarness` is still internal means adapter types will churn as `#7606` and `#7624` land. Keeping both `extension/` and the new programmatic adapter also means carrying two Eve adapter paths temporarily until compiled extensions are retired.

One small prerequisite also surfaced in `vscode-vercel`'s `packages/blob-setup`: its core (`discovery`, `observation`, `connect`, `connectionWork`) is already browser-safe (`node=[]`), while `src/plugin.ts` still reads `blob-setup.md` with `readFileSync` at module load and will need bundled/inlined bytes for full browser-safe mounting.

## Rationale and Alternatives

### Enhance `#7606` primitives vs. keep an external wrapper

An external wrapper is useful as a short-term bridge while `#7606` is internal, and host-specific bindings (Kit SDK, `App.project`) genuinely belong outside `@eve/core`. However, keeping static inspection, prompt-cache section origin, generic capability ports, and `uncertain` call status outside `defineHarness` weakens guarantees for every Eve agent, not just `@gladeai/agent-plugins`.

### Real `blob-setup` on live `FencedActor` vs. a toy mock

Running the real `blob-setup` package on a live `createCoreSession` immediately caught a subtle real-world interaction we would have missed in a mock: `FencedActor` replays durable tool bodies across `ctx.ask(...)`, which requires memoizing sequence observations via `ctx.step(...)` while keeping `performAction`'s pre-send review observation un-memoized.

## Unresolved Questions

**To settle with Owen Kephart before Stage 2:**
- Do the four distilled primitive enhancements fit `#7606` (or immediate follow-up PRs alongside `#7624` `EveMessage`)?
- Should `@gladeai/agent-plugins` wrap `defineHarness` externally or underlie `defineExtension`?
- Once `@eve/core` is published, should `packages/agent-plugins-eve` take `@eve/core` as a peer dependency or stay structural?

**To settle during implementation:**
- Exact subpath export in `packages/agent-plugins-eve` (`./harness` vs. root).
- Removing the top-level `readFileSync` in `vscode-vercel/packages/blob-setup/src/plugin.ts`.

## Future Possibilities

Once `blob-setup` runs cleanly on both VS Code and programmatic Eve, the same adapter can mount **Flags** (interactive HITL in VS Code + Plan-approved Automations in Eve) and feed static `kitAccessOf()` manifests into Automations' Kit Permission Oracle.
