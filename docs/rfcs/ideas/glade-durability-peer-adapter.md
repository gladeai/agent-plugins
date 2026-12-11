---
stage: idea
---

# RFC: Durable Runtime Peer Host Adapter

## Summary

Establish the explicit adapter contract by which a durable agent runtime consumes `@gladeai/agent-plugins` as an external dependency, layering operation/reducer durability and scoped resource attachments (`@operation`, `@turn`, `@conversation`) over portable plugins without leaking durability into the plugin contract.

## Motivation

Now that `@gladeai/agent-plugins` stands on its own as a top-level package, durable runtimes become peer host consumers alongside editor hosts and `vercel/eve`. Making the adapter boundary explicit clarifies:
- what stays identical across hosts (guidance, skills, `defineFeature`, `defineOperation`, `./work`, `./kit`), and
- what a durable host adds (crash reconstruction without replaying completed steps, multi-window/client resource detachment and re-attachment, `replay: 'never'` uncertainty surfaces).

## Unresolved Questions

- What is the minimal host interface `@gladeai/agent-plugins` should export so both reducer-based durable runtimes and Eve's `FencedActor` can execute the same `WorkPlan` without duplicating orchestration logic?
