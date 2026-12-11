---
stage: idea
---

# RFC: Static Declared Skills Metadata (`declaredSkills`)

## Summary

Expose static `DeclaredAgentSkill` metadata (`declaredSkills(snapshot)` and `skills` on `AgentPluginArtifact`) so hosts can discover and validate declared skills from package bytes without executing plugin preparation.

## Motivation

Hosts such as Eve (`eve-declared-skills-20261122`) and VS Code need to inspect skill names, descriptions, and naming constraints (e.g. Eve's 64-char `<mount>__<skill>` limit) statically at build/configure time before any turn or preparation runs. Unlanded prototype work exists on local branches `wycats/glade-declared-skills-20261122` and `wycats/eve-declared-skills-20261122` and needs distillation onto `@gladeai/agent-plugins@0.1.0`.

## Unresolved Questions

- How should conditionally prepared skills (`conditional-skills.ts`) be distinguished from always-included skills in static metadata?
- How does this pair with `defineFeature`'s `offered(ref)` capability filtering?
