# RFCs

This repository uses staged RFC Flow (`0: Idea → 1: Proposal → 2: Accepted → 3: Available → 4: Recommended`). Present-tense reference truth lives in [`../canon/`](../canon/README.md); tactical recon notes and PER execution records live in `../per/`.

Browse all RFCs by stage in [`INDEX.md`](INDEX.md), or inspect directly with:

```sh
rg '^stage:' docs/rfcs/
ls docs/rfcs/ideas/
```

## Current Epic

**Epic #1 — Cross-Host Feature Proof (`vscode-vercel` + Programmatic `@eve/core`)** *(Target: Fri Dec 18, 2026)*

Prove that a real Vercel feature package (`blob-setup`) authored on `@gladeai/agent-plugins` runs identically in both VS Code Copilot and programmatic Eve (`@eve/core` + `defineHarness` v2), with zero Node runtime leakage in the plugin core:

1. [`0001-browser-safe-core`](0001-browser-safe-core.md) (`Stage 3: Available`) — Replaced Node `crypto`/`path`/`Buffer` in `.`, `./kit`, and `./work` with `@noble/hashes`, pure-TS POSIX path helpers, and `Uint8Array`/base64, guarded by `pnpm guard:browser`.
2. [`0002-eve-host-seam`](0002-eve-host-seam.md) (`Stage 1: Proposal → Stage 2/3`) — Align with Owen Kephart on the 5 `defineHarness` v2 (`vercel/eve#7606`) seams and mount `vscode-vercel`'s unmodified `blob-setup` feature package on programmatic `@eve/core` via `packages/agent-plugins-eve`.

Deferred to later epics (remaining in [`ideas/`](ideas/)):
- [`declared-skills-metadata`](ideas/declared-skills-metadata.md)
- [`glade-durability-peer-adapter`](ideas/glade-durability-peer-adapter.md)

## Next Epic

- [`0003-board-mediation-and-delegation`](0003-board-mediation-and-delegation.md) (`Stage 2: Accepted → Stage 3`) — Portable Board capability (`Provider<Need>`) and Glade cross-agent delegation protocol projected onto `@vercel/board`.

## Architecture Map

- **Package & Feature Contract:** [`../canon/plugin-interfaces.md`](../canon/plugin-interfaces.md), [`../canon/agent-plugins.md`](../canon/agent-plugins.md), [`../../packages/agent-plugins/README.md`](../../packages/agent-plugins/README.md)
- **Host Consumers:**
  - `vercel-labs/vscode-vercel` (everyday Copilot host + native `ActionTool` + AHP)
  - `vercel/eve` (`@eve/core` + `defineHarness` + `definePlatform`, via `packages/agent-plugins-eve`)
  - `vercel-labs/glade` (optional operation/reducer durable host testbed)
