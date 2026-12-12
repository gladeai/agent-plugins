# Canon — Architecture & Reference

Present-tense truth for how `@gladeai/agent-plugins` works today. Tutorials and authoring walkthroughs live in [`../guides/`](../guides/features.md); upcoming or in-flight design decisions live in [`../rfcs/`](../rfcs/README.md).

## Subsystem & Contract Docs

- [**Agent Plugins & Host Boundaries**](agent-plugins.md) — Why portable plugin adoption is decoupled from host durability and how plugins sit across VS Code, Eve, Automations, v0, and Glade.
- [**Plugin Interfaces**](plugin-interfaces.md) — Two-sided package/host contract across instructions & skills, operations, verification, Kit access, execution environments, and host bindings.
- [**Board Mediation & Cross-Agent Delegation**](board-mediation.md) — Portable Board capability (`./board`), typed delegation protocol (`./collaboration`), and the `@vercel/board` adapter, local Board CLI, worker, and MCP caller (`@gladeai/agent-plugins-board`).
- [**Package Surface (`@gladeai/agent-plugins@0.1.0`)**](../../packages/agent-plugins/README.md) — Public entrypoints (`.`, `./kit`, `./work`, `./node`, `./build`, `./rolldown`, `./client`), content-addressed snapshots, authoring, and artifact builds.

## Core Invariants (Current Reality @ `0.1.0`)

1. **Inclusion ≠ Offering:** `defineFeature` performs no side effects and acquires no credentials; hosts offer only the capabilities whose declared `Requirement`s they can satisfy.
2. **Discovery Setup ≠ Per-Call Authority:** `standingOf()` never mints an ambient handle. Each `ObservationStep` receives only its own narrow `connection(service, { access: [...] })` (rejecting `*` and wide `reads`).
3. **Restartable Reads vs. `replay: 'never'` Writes:** `defineObservation` is safely repeatable; `kitAction` / `performAction` enforces `recall → observe → review → claim → send → withheld` with 4-state transport accounting (`started | not-sent | answered | unanswered`).
4. **Uncertain Sends Stop Cleanly:** A write entering transport that drops or returns no usable answer stops as uncertain with no silent retry and no fabricated outcome.
5. **Host-Neutral Core:** `@gladeai/agent-plugins` carries zero runtime, durability, Pi, or Eve dependencies (`@standard-schema/spec` + `yaml`, optional build-time peer `esbuild`).
