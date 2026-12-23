---
stage: idea
---

# RFC: Static Declared Skills Metadata (`declaredSkills`)

## Summary

Expose static `DeclaredAgentSkill` metadata (`declaredSkills(snapshot)` and `skills` on `AgentPluginArtifact`) so hosts can discover and validate declared skills from package bytes without executing plugin preparation.

## Motivation

Hosts such as `vercel/eve` and editor extensions need to inspect skill names, descriptions, and naming constraints (such as maximum qualified skill-name length) statically at build or configure time before any turn or preparation runs.

## Key Contract Commitments

- **`disableModelInvocation` visibility filtering:** `DeclaredAgentSkill` should carry `disableModelInvocation: boolean` so pre-session skill catalogs and pickers exclude skills whose `SKILL.md` forbids model invocation, while leaving turn-time preparation free to override policy.
- **Non-exhaustive declarations and composition precedence:** Static declarations advertise what a plugin *may* supply for pre-session discovery rather than guaranteeing per-turn delivery (turn-time preparation may withhold, re-describe, or add undeclared skills). Catalog name collisions should mirror runtime composition order rather than adding stricter build-time failure rules than runtime.
- **Single host-owned qualification rule:** Plugins declare bare skill keys while hosts apply mount prefixing (e.g., `<mount>__<key>`) and validate length and grammar through the same function at build time and runtime, so neither apps nor plugins duplicate host naming rules.
- **Fail-closed protected skill files (`protectResources`):** Hosts that lock dynamic supporting skill files to an approved revision must fail closed before the model call rather than silently downgrading to writable skill copies, expose explicit host capability readback so adapters requiring protection can refuse to load on unsupported hosts, and keep confirmed mount paths step-local with digest re-verification across restarts or sandbox replacement.

## Unresolved Questions

- How should conditionally prepared skills be distinguished from always-included skills in static metadata?
- How does this pair with `defineFeature`'s `offered(ref)` capability filtering?
- For unattended or scheduled hosts that pin a skill manifest digest on approval, how should manifest-diff re-approval interact with sandboxed runtimes that do not yet expose fail-closed protected resource mounts (`protectResources`)?
