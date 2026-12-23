---
stage: idea
---

# RFC: Host-Neutral Change Authoring DSL (`defineRead` / `defineWrite` / `defineChange`)

## Summary

Upstream the higher-level product authoring trio (`defineRead`, `defineWrite`, `defineChange`) into `@gladeai/agent-plugins/work` as a clean surface that lowers onto the existing `WorkPlan` execution IR (`defineObservation`, `defineRequest`, `defineWork`, and host action adapters).

## Motivation

Writing portable product workflows directly against low-level `WorkPlan` primitives requires repeating `.after()` continuations, empty-input observation boilerplate, transport-specific identifier stripping, and separate pre-approval / pre-send / post-send verification callbacks.

Experience building real portable product features showed a cleaner two-layer split:

1. **Product authoring surface (`defineRead` / `defineWrite` / `defineChange`):**
   - `defineRead`: declares a repeatable zero-argument read step lowering onto `defineObservation`.
   - `defineWrite`: declares a reusable platform write descriptor (`service`, `capability`, `replay: "never"`, input schema, and pure `effect(input)` returning caller-independent `resourceId(...)` values for journal keys and caveat matching).
   - `defineChange`: combines reads, a write descriptor, and one pure three-pass `plan(observed, input)` function returning `propose({ target, description, request })`, `done(target)`, or `refuse(reason)`. The host runs `plan()` before authorization (to produce a structured `ActionDescription` usable by interactive confirmation cards and unattended audit queues alike), after authorization before dispatch (to catch state drift), and after dispatch (to confirm live state). On replay-based durable hosts, the three passes also align with the replay boundary: Pass 1 (pre-authorization reads) memoizes across approval pauses, Pass 2 (pre-send drift check) stays un-memoized so live state is freshly verified before dispatch, and Pass 3 (post-send verify) is skipped when an unanswered `replay: "never"` send stops as `uncertain`.
2. **Lower-level execution IR (`@gladeai/agent-plugins/work`):**
   - `defineObservation`, `defineRequest`, and `defineWork` remain the portable intermediate representation that `defineChange` lowers onto, keeping host adapters (editor hosts, programmatic `vercel/eve` hosts, and durable runtimes) small and uniform without leaking transport names into product packages.

## Unresolved Questions

- Should `defineWrite` expose an optional structured `caveats(input)` projection alongside `effect(input)` so host policy engines can evaluate canonical target caveats directly from the write descriptor?
- What is the minimal host-neutral lowering seam needed in `@gladeai/agent-plugins/work` so `defineChange` does not depend on any single transport adapter?
- Should `defineRead` remain zero-argument by default with an explicit parameterized overload when a read depends on request input?
