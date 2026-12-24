# RFCs

This repository uses staged RFC Flow (`0: Idea → 1: Proposal → 2: Accepted → 3: Available → 4: Recommended`). Present-tense reference truth lives in [`../canon/`](../canon/README.md); tactical recon notes and PER execution records live in `../per/`.

Browse all RFCs by stage in [`INDEX.md`](INDEX.md), or inspect directly with:

```sh
rg '^stage:' docs/rfcs/
ls docs/rfcs/ideas/
```

## Current Epic

**Epic #1 — Cross-Host Feature Portability (`node=[]` + Host-Neutral Authoring)**

Keep `@gladeai/agent-plugins` browser-safe (`node=[]`) and portable across editor hosts, programmatic `vercel/eve` hosts, and durable runtimes:

1. [`0001-browser-safe-core`](0001-browser-safe-core.md) (`Stage 3: Available`) — Replaced Node `crypto`/`path`/`Buffer` in `.`, `./kit`, and `./work` with `@noble/hashes`, pure-TS POSIX path helpers, and `Uint8Array`/base64, guarded by `pnpm guard:browser`.
2. [`0003-host-neutral-change-dsl`](0003-host-neutral-change-dsl.md) (`Stage 1: Proposal`) — Adds `defineRead`, `defineWrite`, `defineChange`, and `ActionDescription` to `@gladeai/agent-plugins/work`, lowering one pure three-pass `plan(observed, input)` onto `WorkPlan` with transport adapters such as `kitWrite` in `./kit`.

Deferred to later epics (remaining in [`ideas/`](ideas/)):
- [`declared-skills-metadata`](ideas/declared-skills-metadata.md)
- [`glade-durability-peer-adapter`](ideas/glade-durability-peer-adapter.md)

*(Board delegation & approval RFCs, including `plan-board-delegated-approvals`, live in [`gladeai/glade-board/docs/rfcs/`](https://github.com/gladeai/glade-board/tree/main/docs/rfcs). Withdrawn proposals are listed in [`INDEX.md`](INDEX.md).)*

## Architecture Map

- **Package & Feature Contract:** [`../canon/plugin-interfaces.md`](../canon/plugin-interfaces.md), [`../canon/agent-plugins.md`](../canon/agent-plugins.md), [`../../packages/agent-plugins/README.md`](../../packages/agent-plugins/README.md)
- **Host Consumers:**
  - Editor hosts (e.g. VS Code Copilot + Agent Host Protocol)
  - `vercel/eve` (`@eve/core` + `defineHarness` + `definePlatform`)
  - Optional durable-runtime hosts layering operation/reducer recovery over `@gladeai/agent-plugins`
