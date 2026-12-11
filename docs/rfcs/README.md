# RFCs

This repository uses staged RFC Flow (`0: Idea → 1: Proposal → 2: Accepted → 3: Available → 4: Recommended`). Present-tense reference truth lives in [`../canon/`](../canon/README.md); tactical recon notes and PER execution records live in `../per/`.

Browse all RFCs by stage in [`INDEX.md`](INDEX.md), or inspect directly with:

```sh
rg '^stage:' docs/rfcs/
ls docs/rfcs/ideas/
```

## Current Epic

*Pending initial triage in the new dedicated workspace.*

Candidate Stage 0 ideas seeded in [`ideas/`](ideas/) for the first epic (choose 1–3 target transitions):
1. [`browser-safe-core`](ideas/browser-safe-core.md) — Move Node `crypto`/`path`/`Buffer` strictly behind `./node` so `.`, `./kit`, and `./work` run browser-safe inside `@eve/core` (`node=[]`) and edge runtimes.
2. [`eve-host-seam`](ideas/eve-host-seam.md) — Define the crisp boundary between `@gladeai/agent-plugins` and Eve's `@eve/core` + `defineHarness` + `definePlatform` (static inspection, `skills` stage, generic `Provider<Need>` port, `replay: 'never'` 4-state transport, prompt-cache `origin`, and replace-vs-wrap).
3. [`glade-durability-peer-adapter`](ideas/glade-durability-peer-adapter.md) — Define how `vercel-labs/glade` plugs into `@gladeai/agent-plugins` as a peer host consumer adding operation/reducer durability without leaking runtime dependencies into the plugin contract.
4. [`declared-skills-metadata`](ideas/declared-skills-metadata.md) — Static `DeclaredAgentSkill` / `declaredSkills(snapshot)` metadata so hosts can inspect declared skills without running preparation (distilling `glade-declared-skills-20261122` + `eve-declared-skills-20261122`).

## Architecture Map

- **Package & Feature Contract:** [`../canon/plugin-interfaces.md`](../canon/plugin-interfaces.md), [`../canon/agent-plugins.md`](../canon/agent-plugins.md), [`../../packages/agent-plugins/README.md`](../../packages/agent-plugins/README.md)
- **Host Consumers:**
  - `vercel-labs/vscode-vercel` (everyday Copilot host + native `ActionTool` + AHP)
  - `vercel/eve` (`@eve/core` + `defineHarness` + `definePlatform`, via `packages/agent-plugins-eve`)
  - `vercel-labs/glade` (optional operation/reducer durable host testbed)
