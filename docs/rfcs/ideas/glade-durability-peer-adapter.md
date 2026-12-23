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

## Durable Host Invariants to Preserve

- **Persisted vs. live reopen boundary:** Saved session or binding descriptors must be serializable and round-trip identically under schema re-parsing on reopen, while live credentials and host connections belong strictly to the current host lifetime. Reopening reconstructs state without driving unfinished work until explicit resume, rejects incompatible saved preparation or contract revisions rather than silently re-interpreting them, and retains recovery state when returning already-committed results even if observer delivery fails.
- **Replay memoization split and `replay: 'never'` stop:** On replay-based durable runtimes (such as workflow replay or fenced-actor hosts), pre-pause sequence observations must memoize across `ask` pauses so resume does not repeat them, while the post-approval, pre-send drift check (`observe → review`) must remain un-memoized so live state is freshly verified immediately before `claim → send`. An unanswered `replay: 'never'` send must terminate as `uncertain` without running an automatic post-read.
- **First-class durable interaction admission:** Durable hosts treat `ask` and approval pauses as settled operation contributions rather than tool-only side channels, and invalid or unauthorized responses leave admission waiting without clearing or corrupting the pending interaction.
- **Content-addressed retained bytes and borrow ownership:** Large retained artifacts cross the host boundary as content-addressed references (`{ key, sha256, byteLength }`) committed before the operation commits, with host-authorized scoped reads, caller digest verification, and attachment disposal decoupled from deletion. Scoped resource borrows stay bound to active driver ownership across execution-budget expiry rather than only an outer request signal.

## Unresolved Questions

- What is the minimal host interface `@gladeai/agent-plugins` should export so both reducer-based durable runtimes and Eve's `FencedActor` can execute the same `WorkPlan` without duplicating orchestration logic?
- How should durable `ask` pause/resume lifecycles surface post-resume authority re-checks (re-verifying live policy and membership after a pause before dispatching a `replay: 'never'` write, and distinguishing requester vs. responder principals in multi-participant threads) without pushing host policy logic into plugins?
