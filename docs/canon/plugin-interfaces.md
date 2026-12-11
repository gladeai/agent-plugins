---
link: { title: 'Plugin interfaces' }
---

# Plugin interfaces

A plugin contributes behavior to an agent. Its host connects that behavior to
the workspace, tools and people available in a particular product. Each
interface has two sides: what the package contributes, and what its host
must provide.

The [composition diagram](/_media/documentation/onboarding/media-text/composition/index.html)
shows those relationships together. Instructions, skills and their supporting
files are implemented in the testing example. Verification and access below
describe the interfaces we are developing with their existing implementations.

## Instructions and skills

The author writes instructions and skills, and declares the facts needed to
prepare them. The host supplies those facts and delivers the result to its
agent.

In the [testing plugin](../onboarding/plugin-workspace.md), the package decides
what to say about Jest or Vitest. The host reads the workspace's dependencies.
The package supplies a testing procedure; the host makes its skill and guide
available and supplies the tools that actually run the tests.

**Implemented:** the same authored testing package has been used in native
VS Code, the Glade reference app and [Eve](../onboarding/plugin-eve.md). The native
trial used a real model; the Glade walkthrough uses scripted responses and real
tools. The Eve adapter's automated tests use Eve 1.1.0 with scripted model
responses to check that it prepares and delivers the plugin's instructions,
skills and supporting files.

## Operations

A package can also contain code that performs a domain operation, such as
checking authentication setup or taking the next setup step. The host binds
that operation to the current project and its authorized facilities.

The local [Clerk integration](agent-plugins.md#one-flow-set-up-clerk-sign-in-for-this-app)
explores this boundary with `status` and `setup` operations. Later local
experiments in the Vercel VS Code extension repository add a Slack read and a
Blob connection sequence, with the Blob
sequence used by a native controller and a Glade test adapter. **In exploration:**
a shared operation and capability interface that other hosts can implement.
These provisional contracts are not part of `@gladeai/agent-plugins`, and the
complete feature and app-composition interface remains design work.
[Features](../guides/features.md) walks through that authoring model from a
Slack read and Blob connection sequence through multi-feature app preparation.

## Verification

A storage plugin could require a private store and contribute a way to inspect
its configuration. An authentication plugin could require sign-in. The app
adds its own rule: one user must not read another user's upload.

These contributions need to become one verification plan. A single upload
journey may establish several requirements; deterministic rules can share a
lint or test invocation. The plan must retain which requirement each finding
addresses, even when checks share execution.

A contribution describes the requirement, how to check it and the evidence
needed. The execution arrangement can use the calling agent, a separate
verifier agent or a deterministic runner. The package need not choose Pi or
prescribe where that work runs.

There are two integrations to establish:

- **Packages contribute to an external verifier.** Determine how requirements,
  prose procedures and executable checks combine into its plan without
  repeating work or concealing conflicts.
- **A Glade host runs the verifier.** Supply its execution facilities and app
  access, then return findings the calling agent can use to repair and verify
  the app again.

**Proposed:** verification as a package contribution and the Glade host
binding. The verifier is an existing system. Its plan/report interface is the
starting point for this work.

## Access

A plugin that reads a Linear issue needs permission to perform that action.
The host connects the request to a person, an account connection and the
authority granted to this agent. Having connected Linear and having granted
an agent access are separate facts.

Kit already models connections and grants, with Vercel Connect supplying a
connection mechanism. The proposed Glade interface would let a package ask
for an authenticated service action while the host supplies Kit or another
implementation. Credential handling stays with that implementation.

The remaining design questions are concrete: derive available actions and
their input types from the service definition, bind them through package
operations, and preserve continuation when consent is required.

**In exploration:** a typed harness-facing specimen exists. Its integration
with package operations and continuation after consent is still being refined.

## Execution environments

The environment supplies facilities such as workspace files, commands and
browser access. A check should express the work it needs done; a host binding
determines where and how that work runs. Several checks may share one runner
or browser journey.

Browser work makes this particularly visible. The agent may run in a Sandbox
while a signed-in browser remains on the user's computer. The host must
identify the browser context, arrange access to the app, and support the
person taking over for an identity challenge. Afterward, the agent needs to
inspect that same context and continue.

**Demonstrated in part:** a Glade-run agent has used VS Code browser tools
through AHP to inspect an already signed-in page. A portable browser contract
and the complete live-model identity handoff remain work to finish. AHP
provides a concrete client/agent connection to build on.

## Support

A support package could contribute troubleshooting procedures, diagnostics and
case preparation. Its host would supply account and product context, access
to diagnostic tools, and any confirmation needed to create a support request.

**In exploration:** use existing support behavior to discover what teams can
share. Whether support needs its own interface, or is best expressed by
composing instructions, skills, operations and access, remains an open question.

## Host bindings

Every contribution needs an account of what a host must implement. A plugin
can ask for an issue read, a test run or human participation; the host binds
that request to its facilities and policies.

Native VS Code demonstrates using a plugin with an existing harness. Glade's
reference app demonstrates delivery, inspection and explicit package adoption
with saved conversations. Glade through AHP is another host arrangement:
Glade runs the agent and VS Code supplies the interface and client tools.

The [Eve plugin adapter](../onboarding/plugin-eve.md) delivers a shared package
through Eve's existing extension system. It does not require Glade execution.
The proposed Eve backend would let Eve retain its authoring model while using
Glade for execution; that integration is separate from package adoption.

[Build an Agent Plugin →](../onboarding/agent-plugin.md)
