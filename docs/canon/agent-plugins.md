---
link: { title: 'Agent Plugins and hosts' }
---

# Agent Plugins and hosts

Several hosts run agents against a Vercel app: VS Code, Vercel Agent, v0 and
Eve. Each runs its own agent, knows different things about the workspace and
offers different tools. An Agent Plugin lets an author write product behavior
once, as a package, and lets each host supply what that behavior needs.

This page describes that boundary: what the package owns, what the host
supplies, where Vercel-specific requirements fit, and how much of it exists.
Package versions and the Eve adapter reflect the December 1, 2026 checkout;
the Clerk flow below retains its November 10 checkpoint. To start writing a package, follow
[Build an Agent Plugin](../onboarding/agent-plugin.md). To build a harness with
Glade's sessions and durable conversation, follow the
[coding assistant walkthrough](../onboarding/index.md). The two paths are
independent.

## The package and the host

**The package owns behavior.** It prepares instructions and skills from typed
inputs for the host to select and deliver. A package that acts on an app also
decides what setup should happen next and in what order, and reports what it did
in its own terms.

**The host supplies the situation.** It provides the observations a package
prepares from, such as the tools offered this turn and the dependencies the
workspace declares, and the capabilities a package calls. It keeps everything
that depends on the person and the product around the agent: project scope, the
signed-in account and its credentials, approval and consent, and the workspace
itself. In the Clerk integration, operations receive capabilities already bound
to the chat’s app instead of selecting its project or credentials themselves.

The host also keeps its own execution policy. It decides which packages are
selected, where their instructions go in its prompt, which tools are exposed,
and what to retain for later turns.

## Three layers in a package

Each layer adds to the one before it without changing what the package is.

**A standard Agent Plugin.** A manifest and optional skills or MCP servers,
following the [Agent Plugins 1.0 specification](https://agent-plugins.org/specification).
A host that supports those components can deliver them. A skill that tells the
model to use a particular tool is only actionable in a host that offers it.
Glade adds prepared instruction files as an extension.

**Glade extensions: the general mechanism.** The host computes a typed input
for the package, and the package prepares its instructions from it: selecting
the sections that fit the workspace's framework, or contributing nothing when a
capability it depends on is absent. Prepared content keeps a stable content
digest, so a host can retain and later reuse exactly what it selected. Nothing
in this layer is specific to Vercel. Typed preparation is implemented in
`@gladeai/agent-plugins`, currently 0.1.0-alpha.9 in this checkout;
[Agent Plugin package versions](../contributing/agent-plugins-versions.md)
says how its versions and archives are identified. Declared operations and typed host
requirements remain outside that package. The local Clerk integration and the
later Blob and Slack experiments explore those contracts; their provisional
operation helpers are not a published shared interface. See
[Features](../guides/features.md) for the target feature authoring model that
brings guidance, operations, sequences, and app requirements together (with
current API availability in [implementation status](../guides/features-status.md)).

**Vercel support: typed Vercel requirements (proposed).** A package that sets up
a Vercel integration needs Vercel-specific capabilities: the app's linked
project, its Marketplace state, permission to act and a way to deliver
configuration. Vercel support would specialize the general mechanism by naming
those requirements as typed capabilities, so a package states what it needs
instead of naming one host's tools. Local implementations and cross-host
experiments exist; a supported shared definition does not.

On the host side, the matching piece would be **shared Vercel facilities
(proposed)**: each host's implementation of the app project, account,
permissions and configuration that Vercel support asks for. Today these pieces
exist separately in individual hosts.

## One flow: set up Clerk sign-in for this app

The Clerk integration explores operations and host capabilities beyond the
instructions and skills in the testing-plugin guide. The following account
describes the local integration reviewed on November 10, 2026; these operation
contracts have not yet become a shared package interface.

1. **The host observes and prepares instructions.** A local VS Code agent host
   build reads the tools initialized for the turn, the workspace's Next.js
   release and its root manifest's dependency names, then prepares the
   `clerk-guidance` package. Its one instruction contributes nothing unless both
   Clerk tools are offered. When they are, it selects sections for the app:
   `proxy.ts` for Next.js 16, `middleware.ts` for earlier releases, and an
   explicit note when the framework is unknown. _Implemented_ with
   `@gladeai/agent-plugins` 0.1.0-alpha.6.

2. **The model asks where setup stands.** The model calls `vercel_clerk_status`.
   A local branch of the Vercel VS Code extension registers that tool from the
   Clerk package's declared `status` operation. The operation reads the app's
   Marketplace state, the host's record of its last configuration delivery and
   the workspace files through capabilities the extension bound to the chat's
   app. It returns the setup state and a reminder of what to do next as the
   tool's result. _Implemented_ in that extension branch.

3. **The host approves and the package takes one step.** The model calls
   `vercel_clerk_setup`. The extension supplies confirmation text, and VS Code’s
   approval policy decides whether to ask before the call runs. The
   `setup` operation takes at most one step: opening a page where the user
   accepts Clerk's Marketplace terms or creates a resource, connecting an
   existing resource to the project, or writing Development keys into the
   folder. A page opened for the user is observed by a later read, never assumed
   complete. The operation reads again and reports from the new state.
   _Implemented_ in the same branch.

4. **The host checks before each effect.** When the call
   runs, the extension refuses if the folder, account or project changed since
   preparation. Immediately before each effect it checks again, and reports
   `not-started` if the call was cancelled or the app changed. _Implemented_ in
   VS Code only.

5. **Results and instructions stay separate.** A reminder is part of the tool
   result returned to the model. The prepared Clerk instructions are recomputed from
   the host's next observation, which does not include the operation's result.
   Coordinating the two, so an operation's outcome can inform later
   preparation, is _proposed_.

6. **Another host runs the same package.** A different host would bind the same
   declared capabilities to its own account, approval flow and configuration
   path, and run the Clerk package unchanged. _Proposed._ The operation and
   capability contracts live in the VS Code extension branch. They are not part
   of `@gladeai/agent-plugins`; a shared implementation across hosts is proposed.

## Hosts and durability

Adopting the host interface does not require Glade's durable sessions. A host
loads packages, computes their inputs and supplies capabilities; how it runs the
agent and what survives an interruption remain its own decisions.

- **Normal VS Code** can consume the testing package through native plugin
  delivery: skills and supporting files are projected into a plugin directory,
  and a prompt hook prepares instructions from workspace facts. A real-model
  trial exercised skill reads, supporting files and test execution. This path
  uses VS Code’s own harness.
- **The Glade reference app** loads the same built testing artifact and supplies
  its own workspace input and test tool. Its scripted-model walkthrough uses
  real file and test operations, retains the selected package on reopening,
  and records explicit adoption of an update.
- **The experimental VS Code agent host build** prepares
  `application-guidance`, `v0-skills` and `clerk-guidance` from what it
  observes. The local Vercel extension branch registers the Clerk operations
  and asks the agent host to stage those three packages.
- **Vercel Agent** prepares its own instructions, `application-guidance` and
  `v0-skills` on a feature branch, and loads an adapted copy of the Vercel
  Plugin as a content-only package.
- **Eve** mounts the built testing package through `@gladeai/agent-plugins-eve`,
  an ordinary extension that prepares once per turn and delivers instructions,
  skills and supporting files through Eve's facilities. The
  [Eve chapter](../onboarding/plugin-eve.md) uses Eve 1.1.0 without installing
  Glade's runtime. Adopting the host interface is
  independent of [Glade durability](../../src/durability/README.md).
- **v0** is where much of this content originated. Extracting it into packages
  that other hosts load, and supplying v0's integrations through shared Vercel
  facilities, is proposed.

Glade durability remains an optional choice for any host. The
[integration architecture](./architecture.md) describes how it works inside a
single host that adopts it.

## What exists and what is proposed

The testing example is included in this docs checkout, with clean source
installation and build checked. Package publication remains a separate step;
the standalone Glade walkthrough uses scripted replay unless you supply model
credentials. [Plugin interfaces](./plugin-interfaces.md) follows the verification,
access and execution-environment work.

| Piece                                                                                                                                         | Status                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading Agent Plugins, typed preparation of instructions and skills, and retained bytes (`@gladeai/agent-plugins` 0.1.0-alpha.9)                | Implemented. A private package installed from a packed archive.                                                                                                                                                                                                                                          |
| Typed preparation in hosts                                                                                                                    | The testing example uses a native VS Code prompt hook, a Glade host binding and an Eve extension. Earlier integrations also exist in an experimental VS Code build and a Vercel Agent feature branch.                                                                                                    |
| Mounting a built plugin in Eve (`@gladeai/agent-plugins-eve` 0.1.0-alpha.2)                                                                     | Implemented for Eve 1.1.0 and distributed as private archives. Automated tests use Eve with scripted model responses to check preparation and delivery. Those tests do not cover deployment or recovery after a process restart.                                                                         |
| Including a plugin in a Glade product (`agentPlugin`, `scope.use`, `agentPluginPackages`), with inspection and explicit adoption of an update | Implemented in this repository. The testing reference app exercises these through Pi with scripted responses and real tools, including reopening and package update adoption.                                                                                                                            |
| Package operations with declared capabilities bound to the chat's app (Clerk `status` and `setup`)                                            | Implemented in a local branch of the Vercel VS Code extension. Not part of `@gladeai/agent-plugins`.                                                                                                                                                                                                       |
| Shared operation and capability authoring                                                                                                     | Local Blob and Slack packages in the Vercel VS Code extension repository exercise provisional contracts. Blob's authored connection sequence has native and Glade test consumers. These helpers are not part of `@gladeai/agent-plugins`; the general feature and app-composition APIs remain design work. |
| Vercel support as typed requirements, and shared Vercel facilities in each host                                                               | Proposed. Individual pieces exist in single hosts.                                                                                                                                                                                                                                                       |
| Coordinating operation results with later prepared instructions                                                                               | Proposed. Today an operation's reminder reaches the model only as a tool result.                                                                                                                                                                                                                         |

[Shared contracts and implementation freedom](./shared-contracts.md) explains
the principle behind these boundaries: require shared meaning where it enables a
shared guarantee, and leave the rest to each implementation.

<!-- Source refresh on 2026-12-01: packages/agent-plugins/package.json (alpha.9),
     packages/agent-plugins-eve/{package.json,README.md,test/consumer} (alpha.2, Eve 1.1.0),
     examples/testing-plugin/{package.json,scripts/project.ts,scripts/package.ts}.
     Local VS Code Blob/Slack experiments remain outside this package.
     The following historical Clerk/host checkpoints are preserved. -->

<!-- Sources checked on 2026-11-10:
     @gladeai/agent-plugins 0.1.0-alpha.6: vercel-labs/glade local branch
       wycats/agent-plugins-inside-out-specimen-20261102 at 183a1b7; package.json "private": true;
       README "Install it from a packed archive". Registry publication not checked.
     clerk-guidance 0.1.0-alpha.1 and its consumer: VS Code agent host build 569b6c6e,
       copilotInstalledAgentPlugins.ts (loadInstalledAgentPluginDefinitions); both packages
       installed from vendor/*.tgz archives.
     Clerk operations: vscode-vercel local branch wycats/clerk-integration at 6a37cce,
       src/integrations/{operation.ts,host.ts,integration-calls.ts,vscode-integration-tools.ts,clerk/clerk.ts},
       src/agent-plugin/authored-guidance.ts.
     Vercel Agent consumer: vercel/agents 62f849de3, apps/omniagent/src/agent/plugins/installed.ts. -->
