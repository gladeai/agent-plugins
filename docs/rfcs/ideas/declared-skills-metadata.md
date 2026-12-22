---
stage: idea
---

# RFC: Static Declared Skills Metadata (`declaredSkills`)

## Summary

Expose static `DeclaredAgentSkill` metadata (`declaredSkills(snapshot)` and `skills` on `AgentPluginArtifact`) so hosts can discover and validate declared skills from package bytes without executing plugin preparation.

## Motivation

Hosts such as `vercel/eve` and editor extensions need to inspect skill names, descriptions, and naming constraints (such as maximum qualified skill-name length) statically at build or configure time before any turn or preparation runs.

## Unresolved Questions

- How should conditionally prepared skills be distinguished from always-included skills in static metadata?
- How does this pair with `defineFeature`'s `offered(ref)` capability filtering?
- For unattended or scheduled hosts that pin a skill manifest digest on approval, how should manifest-diff re-approval interact with sandboxed runtimes that do not yet expose read-only or protected resource mounts (`protectResources`) to lock dynamic on-disk skill files to the approved digest?
