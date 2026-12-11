---
stage: proposal
---

# RFC 0002: Mounting Portable Feature Plugins on Programmatic Eve

## Summary

Add a programmatic host adapter to `packages/agent-plugins-eve` that mounts `@gladeai/agent-plugins` feature packages onto Eve's new programmatic kernel (`@eve/core` and `defineHarness`), while keeping the existing compiled `extension/` adapter intact.

Validate the boundary by running `vscode-vercel`'s unmodified `blob-setup` feature package on both VS Code Copilot and programmatic Eve, and settle five concrete harness seams with the Eve team before locking the adapter API.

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

On **VS Code**, `vscode-vercel` binds `App.project`, local Kit standing, and its native `ActionTool` executor. On **programmatic Eve**, `packages/agent-plugins-eve` mounts the exact same package as a `defineHarness` layer:

1. **Before a turn starts:** Register offered tools via `provideTools` and expose `kitAccessOf(plan)` for static inspection or Permission Oracles without running plugin code.
2. **During turn shaping:** Run synchronous plugin preparation to shape `tools` and `instructions` from the capabilities this Eve host actually bound.
3. **During execution:** Resolve `App.project` and narrow Kit handles through a generic host port, route sign-in and approval pauses through Eve's HITL intake, and honor `replay: 'never'` on interrupted writes.

## Reference-Level Explanation

### Package layout

`packages/agent-plugins-eve` keeps its compiled `extension/` directory untouched so existing compiled-Eve consumers and tests continue to work.

Alongside it, we add a programmatic adapter targeting `@eve/core` and `defineHarness`. It depends only on browser-safe `@gladeai/agent-plugins` (RFC 0001) and Eve's harness types. Because `defineHarness` is still internal pending `vercel/eve#7606` and `EveMessage` (`#7624`), the adapter stays provisional until the seams below are settled.

### Five seams to align with `defineHarness` v2

`vercel/eve#7606` moves `defineHarness` to a fixed-DAG pipeline (`model → tools → instructions → context → compact → request → call → next`) and splits static `provideTools` from pure `tools(ctx, below)`. Five concrete gaps remain between that pipeline and `@gladeai/agent-plugins`:

| Seam | What `#7606` has today | What portable feature plugins need |
| --- | --- | --- |
| **Static inspection & skills** | `provideTools` registers tools statically; skills still live in the filesystem compiler. | Static pre-turn inspection for `kitAccessOf()`, `WorkPlan`, and `declaredSkills`, plus a programmatic `skills` stage. |
| **Generic capability port** | No generic `Provider<Need>` port in `HostPorts` / `definePlatform`. | A typed capability port so Kit, `App.project`, or client tools plug in without baking Vercel/Kit into `@eve/core`, mapping interrupts onto `awaiting_sign_in` / `awaiting_approval`. |
| **`replay: 'never'` writes** | `HarnessNextCall.status` has `completed`, `failed`, `denied`, `cancelled`. | 4-state transport accounting (`started`, `not-sent`, `answered`, `unanswered`) where `unanswered` stops as uncertain with no retry and no post-read, plus a pre-send `observe → review → claim` hook. |
| **Prompt-cache boundaries** | `HarnessRequest.instructions` flattens sections to `readonly string[]`. | Section `origin` metadata (`instruction`, `skill`, `catalog`, plugin name) so dynamic `offered(ref)` updates stay after stable cache prefixes. |
| **Replace vs. wrap** | Extensions and `defineHarness` are still separate mechanisms. | Agreement on whether `@gladeai/agent-plugins` wraps `defineHarness` externally or underlies `defineExtension`. |

### Proving slice

Before advancing this RFC to Stage 2/3, the adapter must mount `vscode-vercel`'s `packages/blob-setup` without forking its product logic:

- **Browser-safe `blob-setup`:** `packages/blob-setup/src/plugin.ts` currently reads `blob-setup.md` with `readFileSync` at module load. That file needs to be bundled or passed as bytes so `blob-setup` itself is also browser-safe inside `@eve/core`.
- **Parity checks:** Static `kitAccessOf` extraction matches VS Code's manifest; guidance reflects offered vs. unavailable capabilities accurately; and `connectExistingBlob` runs `observe → review → claim → send` with approval pause/resume and an uncertain stop on interrupted send.

## Drawbacks

Prototyping while `defineHarness` is still internal means adapter types will churn as `#7606` and `#7624` land. Keeping both `extension/` and the new programmatic adapter also means carrying two Eve adapter paths temporarily until compiled extensions are retired.

## Rationale and Alternatives

### Prototype now vs. wait for public `defineHarness`

Waiting until `defineHarness` is publicly exported means finding mismatches around static inspection, `Provider<Need>`, `replay: 'never'`, and cache boundaries *after* the API freezes. A runnable proof mounting `blob-setup` gives Owen concrete code to react to while `#7606` is still open.

### Real `blob-setup` vs. a toy example

A toy example would hide the friction that actually matters: `App.project` binding, narrow Kit reads paired with a `replay: 'never'` write, `node:fs` leakage in real plugins, and adaptive guidance. Running the real `blob-setup` package on both hosts proves portability in practice.

## Unresolved Questions

**To settle with Owen Kephart before Stage 2:**
- Which of the five `#7606` seams belong in `@eve/core` / `defineHarness` versus inside `packages/agent-plugins-eve`?
- Should `@gladeai/agent-plugins` wrap `defineHarness` externally or underlie `defineExtension`?
- Should `packages/agent-plugins-eve` take `@eve/core` as a peer dependency once public, or target a thin structural harness interface?

**To settle during implementation:**
- Exact subpath export in `packages/agent-plugins-eve` (`./harness` vs. root).
- How `packages/blob-setup/src/plugin.ts` removes its top-level `readFileSync` for browser-safe mounting.

## Future Possibilities

Once `blob-setup` runs cleanly on both VS Code and programmatic Eve, the same adapter can mount **Flags** (interactive HITL in VS Code + Plan-approved Automations in Eve) and feed static `kitAccessOf()` manifests into Automations' Kit Permission Oracle.
