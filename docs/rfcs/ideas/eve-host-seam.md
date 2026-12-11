---
stage: idea
---

# RFC: Eve Host Seam (`@eve/core`, `defineHarness`, `definePlatform`)

## Summary

Define the clean two-sided boundary between `@gladeai/agent-plugins` and Eve's concrete harness (`@eve/core` + `defineHarness` + `definePlatform`) so a feature plugin written once (e.g. Blob, Flags) runs identically in VS Code and programmatic Eve with zero compilation step.

## Motivation

`vercel/eve` has converged on `@eve/core` (`#7407`, `#7448`, `#7418`) and `defineHarness` (`#7406`, evolving in `#7606`), alongside Chad's `definePlatform` (`#6690`). Mounting `@gladeai/agent-plugins` cleanly on Eve requires closing six concrete edge gaps:

1. **Static pre-turn inspection & `skills` stage:** `defineHarness` needs a static declaration seam (alongside `#7606`'s `provideTools`) so hosts can inspect `WorkPlan`, `defineFeature`, and `kitAccessOf()` before any turn starts, plus a `skills` stage.
2. **Generic `Provider<Need>` port in `HostPorts` / `definePlatform`:** Lets hosts bind Kit, `App.project`, `App.run`, or AHP client tools without baking Vercel/Kit concepts into `@eve/core`.
3. **First-class `replay: 'never'` & pre-send admission:** 4-state transport accounting (`started | not-sent | answered | unanswered`) and a pre-send `observe → review → claim` hook inside `WorkPhase` / `ContinuationDriver`.
4. **Prompt-cache section `origin` metadata:** Preserve `origin` (`instruction | skill | catalog`, plugin name) on `instructions` sections so dynamic `offered(ref)` updates don't silently bust cached prefixes.
5. **Replace vs. wrap & `defineExtension({ harness })`:** Settle whether `@gladeai/agent-plugins` replaces or wraps Eve's current extension mechanism.
6. **Runtime parity:** Align `@gladeai/agent-plugins` core with `@eve/core`'s `node=[]` boundary.

## Unresolved Questions

- How does `#7606`'s fixed-DAG `defineHarness` v2 (`provideTools` + pure `tools`) change the adapter shape for `packages/agent-plugins-eve`?
- What is the smallest end-to-end Blob (and Flags) feature slice we can run on both `vscode-vercel` and programmatic `@eve/core`?
