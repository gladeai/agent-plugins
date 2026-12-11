---
stage: idea
---

# RFC: Glade Durability as a Peer Host Adapter

## Summary

Establish the explicit adapter contract by which `vercel-labs/glade` consumes `@gladeai/agent-plugins` as an external dependency, layering operation/reducer durability and scoped resource attachments (`@operation`, `@turn`, `@conversation`) over portable plugins without leaking durability into the plugin contract.

## Motivation

Now that `@gladeai/agent-plugins` stands on its own as a top-level project, `vercel-labs/glade` becomes a peer host consumer alongside `vscode-vercel` and `vercel/eve`. Making the adapter boundary explicit clarifies:
- what stays identical across hosts (guidance, skills, `defineFeature`, `defineOperation`, `./work`, `./kit`),
- what Glade's operation/reducer durability adds (crash reconstruction without replaying completed steps, multi-window/client resource detachment and re-attachment, `replay: 'never'` uncertainty surfaces), and
- how unlanded Glade work (`glade#5/#6/#8` and `wycats/async-composition-20261202`) distills cleanly against `0.1.0`.

## Unresolved Questions

- What is the minimal host interface `@gladeai/agent-plugins` should export so both Glade's `on.apply` reducer runtime and Eve's `FencedActor` / `WorkPhase` can execute the same `WorkPlan` without duplicating orchestration logic?
