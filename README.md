# `@gladeai/agent-plugins`

Portable Agent Plugins — shared authoring contracts for guidance, skills, typed operations, work sequences, declared Kit access, and single-send host-mediated writes across agent hosts.

Write a feature plugin once and run it across hosts you control (Eve, Glade) and hosts you don't (VS Code / Copilot) without coupling the plugin to any host's durability engine, auth broker, or runtime.

## Packages

- [`packages/agent-plugins`](packages/agent-plugins/README.md) — **`@gladeai/agent-plugins`** (MIT, public on npm). Core snapshots, plugin loading, `defineFeature`, `defineOperation`, `./work` (`WorkPlan`, `admitAction`), `./kit` (static `kitAccessOf()`, `kitAction`, `performAction`), and `./node` / `./build` / `./rolldown` helpers.
- [`packages/agent-plugins-eve`](packages/agent-plugins-eve/README.md) — **`@gladeai/agent-plugins-eve`** (private adapter). Mounts a built Agent Plugin inside an Eve agent; evolving toward `@eve/core` + `defineHarness` + `definePlatform`.

## Documentation & Governance

- **Guides:** [`docs/guides/features.md`](docs/guides/features.md) (authoring guide) · [`docs/guides/features-status.md`](docs/guides/features-status.md) (implemented vs. draft contracts)
- **Canon (present-tense architecture & reference):** [`docs/canon/README.md`](docs/canon/README.md)
- **RFCs (staged design decisions):** [`docs/rfcs/README.md`](docs/rfcs/README.md) · [`docs/rfcs/INDEX.md`](docs/rfcs/INDEX.md)
- **Tactical records (recon, PER arcs, plans):** `docs/per/`

## Development

```sh
pnpm install
pnpm verify   # check, build, test, lint, format:check, qualify
```
