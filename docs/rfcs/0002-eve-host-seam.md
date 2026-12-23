---
stage: withdrawn
---

# RFC 0002: Mounting Portable Feature Plugins on Programmatic Eve

> **Status: Withdrawn (stale basis).** The underlying `vercel/eve#7606` `defineHarness` v2 PR this proposal targeted was closed unmerged as `vercel/eve`'s programmatic kernel evolved, and the product-facing authoring contract has since moved to a higher-level host-neutral `defineRead` / `defineWrite` / `defineChange` DSL that lowers onto `@gladeai/agent-plugins/work`'s `WorkPlan` IR (see [ideas/host-neutral-change-dsl.md](ideas/host-neutral-change-dsl.md)). Kept here for historical context on the four host-seam observations surfaced during early prototyping (static requirement inspection, prompt-cacheable instruction sections, typed capability ports, and `uncertain` 4-state transport outcomes).

## Summary

Define a browser-safe programmatic host adapter that mounts `@gladeai/agent-plugins` feature packages onto `vercel/eve`'s programmatic kernel (`@eve/core` and `defineHarness`).

Validate the boundary by running an unmodified portable Blob-setup feature package inside a live `@eve/core` `createCoreSession` / `FencedActor` turn, and distill the four harness gaps that surfaced into four clean primitive enhancements for `defineHarness` v2 (`vercel/eve#7606`).

## Motivation

Making a product feature agentic today often means repeating the same product logic across hosts: editor copilots, programmatic Eve agents, autonomous runners, and web builders. When each host carries its own copy of guidance, read operations, write guards, and permission rules, behavior drifts and maintenance multiplies.

`@gladeai/agent-plugins` solves the package side. A feature package such as Blob setup declares its guidance, narrow service read requirements (`kitAccessOf`), restartable observations, and single-send writes without knowing which host will run it. It already runs natively inside a VS Code Copilot host — proving the contract works in a host whose runtime the plugin author does not control.

Now that `vercel/eve` has converged on a browser-safe programmatic kernel (`@eve/core`), a fixed-DAG harness (`defineHarness` in `vercel/eve#7606`), and explicit platform lifetimes (`definePlatform`, `vercel/eve#6690`), both sides have a clean place to meet with zero compile step.

## Guide-Level Explanation

Think of a harness like Eve as a set of **sockets**, and a feature package built with `@gladeai/agent-plugins` as the **plug** that fits them.

The harness owns turn identity, human-in-the-loop approvals, budgets, session streams, and durable execution. The feature package owns product meaning and safety rules, without replacing the harness underneath.

### One feature, two hosts

Take a portable Blob-setup feature package. It declares three things:

- **A narrow observation** (`observeStores`) that reads the current project's Blob stores through `App.project` and a narrow read handle.
- **A single-send write** (`connectExistingBlob`) that re-checks live store state before claiming an attempt, and refuses silent retries if interrupted without an answer (`replay: 'never'`).
- **Adaptive guidance** (`blobSetup`) that changes what it tells the model depending on whether the host offered Blob tools, disabled them, or left them unknown.

Notice what the feature package does *not* know. It does not know whether the user is in VS Code or Eve, how credentials are stored, how approvals are rendered, or how turn state is persisted.

On an **editor host**, the extension binds `App.project`, local standing/approval prompts, and its native tool executor. On **programmatic Eve**, a `defineHarness` adapter mounts the exact same package onto `@eve/core`:

1. **Before a turn starts:** Register offered tools via `provideTools` and expose `kitAccessOf(plan)` for static inspection or permission oracles without running plugin code.
2. **During turn shaping:** Run synchronous plugin preparation to shape `tools` and `instructions` from the capabilities this Eve host actually bound.
3. **During execution:** Memoize sequence observations via `ctx.step(...)` so Eve's replay-based `FencedActor` does not repeat them across `ctx.ask(...)` approval pauses, run a **fresh** un-memoized pre-send `observe → review → claim → send` after approval, and stop cleanly as uncertain if a `replay: 'never'` send goes unanswered.

## Reference-Level Explanation

### Adapter boundary

The programmatic adapter depends only on browser-safe `@gladeai/agent-plugins` (RFC 0001) and structural `@eve/core` primitives (`defineHarness` and `defineBuiltinDurableTool`), so it runs cleanly inside `@eve/core`'s `node=[]` boundary.

### Four distilled primitive enhancements for `defineHarness` v2 (`vercel/eve#7606`)

Mounting a real portable feature onto a live `@eve/core` `createCoreSession` turn proved that `defineHarness` v2 already gets the core shape right, while exposing four places where generalizing an existing `#7606` primitive eliminates side-channel wrappers and improves Eve itself:

| Existing `#7606` primitive | Proposed enhancement | Why Eve itself benefits |
| --- | --- | --- |
| Static `provideTools` + `activeStages` | **Generalize static declarations (`provide`)** to include skills and typed requirement manifests (`kitAccessOf()`). | Enables pre-turn inspection, permission oracles, and programmatic skills without the filesystem compiler. |
| `instructions(ctx, below)` (`readonly string[]`) | **Structured prompt sections** (`string \| { text, origin, cacheable? }`). | Preserves prompt-cache prefix stability across dynamic harness layers, not just plugins. |
| `HostPorts` (`core-host.ts`) | **Generic typed capability port (`Provider<Need>`)** mapping unmet needs onto existing HITL intake. | Keeps service-specific bindings out of `@eve/core` while letting any tool declare needs cleanly. |
| `HarnessNextCall.status` (`completed \| failed \| denied \| cancelled`) | **Add `uncertain` (4-state transport) + pre-send admission** for `replay: 'never'` tools. | Prevents any non-idempotent Eve tool (deploys, payments, GitHub writes, storage connections) from treating an interrupted send as a retryable failure. |

A fifth question sits above these four: whether `@gladeai/agent-plugins` should wrap `defineHarness` externally or become the portable contract that Eve's extension mechanism delegates to. Long-term, keeping these four guarantees only in an external wrapper leaks at the boundary (prompt caching breaks once instructions flatten to strings; retry policies cannot distinguish `uncertain` from `failed`; permission oracles cannot inspect wrapper-only fields).

### Live proof results

Running an unmodified Blob-setup feature package inside a live `@eve/core` `createCoreSession` + `FencedActor` turn verified:

- **Zero-execution static inspection:** `kitAccessOf` extracts the exact four narrow capabilities (`getTeams`, `getProjects`, `listStorageStores`, `connectStorageStore`) before any session starts.
- **Native HITL pause/resume:** `connectExistingBlob` parks the `FencedActor` session via `ctx.ask(...)` with the package's own `describeConnection` text, sends nothing while parked, and completes cleanly on `session.answer(..., { optionId: 'approve' })`.
- **Replay vs. fresh pre-send review:** `FencedActor` replays durable tool bodies from the start when resuming after `ctx.ask(...)`. Memoizing sequence observations with `ctx.step(...)` while leaving `performAction`'s pre-send `observe` un-memoized gave the exact required invariant: earlier reads do not repeat on resume, yet pre-send `review` always checks live state right before claiming and sending.
- **Uncertain stop on interrupted send:** Returning `{ kind: 'unanswered' }` stops the write without retrying or running a post-read (2 `listStorageStores` calls instead of 3), and a follow-up call for the same effect stops as `previous-attempt`.

## Drawbacks

Prototyping while `defineHarness` is still internal (`vercel/eve#7606`, `#7624`) means adapter types will evolve as Eve stabilizes its public export.

Feature packages whose guidance loaders read Markdown files from disk at module load (`readFileSync`) also need those files bundled or passed as bytes to stay browser-safe inside `@eve/core`.

## Rationale and Alternatives

### Enhance `#7606` primitives vs. keep an external wrapper

An external wrapper is useful as a short-term bridge while `#7606` is internal, and host-specific bindings (service SDKs, workspace project resolution) genuinely belong outside `@eve/core`. However, keeping static inspection, prompt-cache section origin, generic capability ports, and `uncertain` call status outside `defineHarness` weakens guarantees for every Eve agent, not just `@gladeai/agent-plugins`.

### Real feature on live `FencedActor` vs. a toy mock

Running a real feature package on a live `createCoreSession` immediately caught a subtle interaction we would have missed in a mock: `FencedActor` replays durable tool bodies across `ctx.ask(...)`, which requires memoizing sequence observations via `ctx.step(...)` while keeping `performAction`'s pre-send review observation un-memoized.

## Unresolved Questions

**To settle with the Eve maintainers before Stage 2:**
- Do the four distilled primitive enhancements fit `#7606` (or immediate follow-up PRs alongside `#7624` `EveMessage`)?
- Should `@gladeai/agent-plugins` wrap `defineHarness` externally or underlie `defineExtension`?
- Once `@eve/core` is published, should the Eve adapter package take `@eve/core` as a peer dependency or stay structural?

## Future Possibilities

Once the dual-host seam is settled, the same adapter can mount additional feature packages across both interactive editor hosts and unattended autonomous runners, feeding static `kitAccessOf()` manifests directly into external permission oracles.
