---
link: { title: Features }
category: None
children:
  Implementation status: ./features-status.md
---

# Features

Suppose your team builds Blob storage. You want coding assistants in VS Code, Vercel Agent, and v0 to help someone connect a store, give their app access, and check that uploads work. Your team already knows how to do those things; you should be able to share that knowledge without writing the integration again for every assistant.

A **feature** brings that reusable behavior together: guidance for the agent, requests it can perform, and the rules for carrying them out. Your team packages the feature once. Each product chooses which features its assistant offers, and its host supplies the person's account, app, approval interface, and execution facilities. A host can run that shared behavior on its own execution stack; Glade's durable runtime is an optional implementation of that host responsibility that adds recording and recovery without changing what the feature owns.

> For current API availability, read the [implementation status](features-status.md).

**A reusable part carries its declared requirements and rules with it.** When you include a part in a feature, you get its behavior without repeating the permissions, approval wording, or protocol it already knows. We will start with a Slack read and Blob setup, look inside their operations, sequences, and write rules, and then compose Blob into one-app and two-app preparation flows.

## A small feature: Slack research

Slack research gives an assistant guidance for reading discussions and a way to read a thread from its link. The feature puts those two pieces together:

```ts
export const slackResearch = defineFeature(
  { name: 'slack-research' },
  (feature) => {
    const read = feature.use(readDiscussionOperation)
    feature.guidance(slackGuidance, ({ offered }) => ({
      reading: offered(read),
    }))
    return { read }
  },
)
```

`feature.use` includes the operation and gives this use a reference, `read`. Returning `{ read }` makes it public: a product can choose to offer it as a model tool, or a larger feature can compose it into a broader flow. Constructing the feature does not read Slack or grant access to it.

The guidance is [an Agent Plugin](../onboarding/agent-plugin.md): an instruction and a skill. When the host prepares that guidance, `offered(read)` reports whether this particular read is available as a tool and what name the host gave it. The guidance therefore describes what this assistant actually offers.

The feature stays small because `readDiscussionOperation` already declares the Slack access it needs, its approval wording, and how to present its result. Including the operation brings those declarations along. The feature author states only the relationship between the read and the guidance, without listing permissions or pairing tool names by hand.

Slack needs no app and no multi-step workflow. If it can read only part of a thread, that partial result is still useful as long as its response says how much was read. We will [look inside the operation](#the-slack-read) after seeing how the same pattern grows to support Blob.

## Blob adds sequences

Connecting a store requires a decision: is this store already connected for Development, can it be connected, or is something preventing that? Verifying uploads in the app requires another sequence: check whether a test object is already there, upload one once if it is absent, and read it back from a fresh app process.

Unlike Slack, Blob acts on an app. The Blob team declares that requirement once at the feature boundary (`needs: { app: App }`) and writes its sequences without forwarding an app argument through every step:

```ts
export const blobSetup = defineFeature(
  { name: 'blob-setup', needs: { app: App } },
  (feature) => {
    const status = feature.use(blobStatus)
    const connect = feature.use(connectionWork)
    const check = feature.use(uploadCheckWork)

    const ready = feature.preparation({
      name: 'blob-access',
      resolve: connect,
      needs: blobAppRequirements(check),
    })

    feature.guidance(blobGuidance, ({ offered }) => ({
      status: offered(status),
      connect: offered(connect),
      check: offered(check),
    }))

    return { status, connect, check, ready }
  },
)
```

`blobStatus` is a single read operation. `connectionWork` and `uploadCheckWork` are sequences, each with its own request contract: `connectStore` and `checkUpload`. Including one returns a reference to that request for this use of the feature. The observations and actions inside the sequence remain private. A larger feature can use `connect` or `check` without assembling Blob's steps or supplying a completion callback.

`App` identifies the kind of subject this feature acts on—not a setup framework and not a demand for every host capability. Each leaf step still declares only the narrow app capability it actually uses: `blobStatus` and `connectionWork` need `App.project` (the linked project), while `uploadCheckWork` also needs `App.run` (launching the app). Because `blobSetup` declares one `App` slot, each internal step that needs an app capability uses that slot automatically. A host with project access and no app runner can still offer `status` and `connect`.

`feature.preparation` contributes Blob's setup and verification recipe for this use's app; `ready` refers to the resulting evidence that this particular use of Blob works there. Declaring it performs no setup, and if a consumer never adopts a development-setup coordinator, that contribution stays inactive while `status` and `connect` remain usable on their own. `blobGuidance` names only Blob's own requests. The [composition section below](#build-on-another-feature) shows how a parent coordinates Blob alongside sign-in and what `blobAppRequirements` contains.

The Blob team writes the product decisions and the order of steps once, and each step declares what it needs. The framework enforces the approval and execution rules around a state change, while the host supplies the person's account, app, and approval interface. The [details below](#the-blob-sequence) show where those responsibilities meet.

`blobStatus` combines current discovery, the host's record of earlier connection attempts, and `runtimeAuthentication: 'not-checked'`. Current state and past attempts answer different questions, and listing a connected store still does not establish that the app can actually use it. That requires delivering credentials to the app and checking an upload in the app itself.

## Inside the reusable parts

The feature examples stay concise because each part carries its own schemas, requirements, and execution rules. The sections below show what the feature team writes inside those parts and what the shared framework handles around them.

An operation defines what can be asked and what its answer means. Its implementation performs that work with access supplied by the host. Composition uses the answer to decide what comes next. A package can describe those relationships without choosing how its host runs or records them.

A native host can run this behavior with its own execution facilities. Glade's [Operations](../../src/durability/docs/operations.md), [Work](../../src/durability/docs/work.md), and [Resources](../../src/durability/docs/resources.md) guides separate the concerns these package declarations bring together: recorded operation contracts and their application, durable work reconstruction, and live resource attachments. Adopting that runtime is an optional host choice; durability lets a sequence survive its process, while approval, access checks, and the rules for uncertain sends remain responsibilities of every host.

For Blob, discovery is a read that the package implements, while connecting a store is a change that the host must approve and perform. The sequence uses both answers to build its report. A durable host retains the answers and reconstructs what follows them; a host running the sequence in memory uses the same decisions. Either host must uphold the connection action's rules about approval and uncertain attempts.

### The Slack read

The read operation combines its implementation with the declarations a host needs to offer and run it:

```ts
// Abridged
export const readDiscussionOperation = defineOperation({
  name: 'read_slack_discussion',
  description: 'Read a Slack thread from a link to one of its messages. …',
  input: z.strictObject({ url: z.string() }),
  output: discussionResultSchema,
  approval: {
    title: 'Read Slack thread',
    question: 'Read this Slack thread as you, through Kit?',
    subject: (input) => input.url,
  },
  requires: { slack },
  execute: ({ input }, { slack, signal }) =>
    readDiscussion(input, kitSlackThreads(slack), signal),
  present: describeResult,
  presentUnfinished: describeUnread,
})
```

`description` tells the model when to call the operation; `present` and `presentUnfinished` format completed and incomplete attempts for the model; `approval` supplies the person's prompt. `requires: { slack }` declares a connection limited to three Slack reads. At run time, `execute` receives a live read handle rather than a credential, and the host checks sign-in and permission before running it.

Because this operation is declared read-only and changes no external state, it can run again from the start if interrupted. A host may still record reads and their results (and when an observation feeds a larger workflow, replay uses the recorded output rather than re-reading). Partial thread reads remain useful as long as `present` reports how much was read.

During guidance preparation, `offered(read)` returns `available` with the host's tool name, `unavailable`, or `unknown` (for integrations, such as a prompt hook, that prepare guidance without inspecting every active tool). Guidance can therefore name the exact tool when available, omit tool instructions when unavailable, or describe the capability without promising a specific tool name when unknown. Because `offered(read)` refers to one configured use, two copies of the operation need not share a tool name. Tool availability only tells guidance what to describe; sign-in and authorization still govern whether a request can run.

### The Blob sequence

`connectStore` describes the request to connect a store and the result its caller receives. `connectionWork` declares the steps it can use, then returns a function describing one invocation:

```ts
const observeStores = defineObservation({
  name: 'blob.observe-stores',
  input: z.strictObject({}),
  outcome: blobDiscoverySchema,
  requires: { vercel: blobReads, project: App.project },
  execute: (_request, { vercel, project, signal }) =>
    discoverBlob(vercel, project.target, signal),
})

export const connectionWork = defineWork(connectStore, (work) => {
  const observe = work.use(observeStores)
  const connect = work.use(connectExistingBlob)

  return async asked => {
    const observed = await observe({})
    const decision = decideConnection(observed, asked)
    if (decision.kind !== 'act') return decision.result

    const { act } = decision
    const admitted = await connect(act)
    if (admitted.kind === 'admission-satisfied') {
      return reportObservedConnection(act, admitted.observed)
    }

    if (admitted.outcome.kind === 'not-started') {
      return reportConnection(act, admitted.outcome)
    }

    const after = await observe({})
    return reportConnection(act, admitted.outcome, after)
  }
})
```

`work.use` declares the available steps before an invocation starts. Their contracts can be inspected without reading stores or asking for approval. The returned function receives the store choice, `asked`. It computes each later value when its inputs are available: first the connection decision, then the report from the connection answer and, when needed, a fresh observation.

`observe` and `connect` are managed calls to declared work. Awaiting one lets the host carry it out under its execution rules and supply its answer. Returning a report completes this invocation. The body calculates with inputs and answers. Those calculations may run again during recovery, so live reads and changes belong to the declared operations and their host implementations.

The earlier values remain in scope: the final observation can use `act` and `admitted.outcome` when forming the report. Discovery needs neither value as its own input, so both reads use the same `observeStores` operation with `{}`. The action's fresh review uses that same declaration too, as shown below. These are separate calls: sharing the definition shares its schema and requirements, not a saved answer. Extracting a calculation into an ordinary helper keeps that relationship. Including a sequence through `work.use` additionally gives it its own declared child boundary.

The branches are Blob's product decisions. If admission finds the connection already present, the report uses that checked observation and no attempt is made. If nothing was sent, there is no reason to observe again. After an ordinary provider answer for a sent attempt, a fresh read can establish the Development connection; if it cannot, `reportConnection` preserves the uncertain outcome. A thrown or interrupted dispatch follows the host's separate uncertainty path, described below. Approval, fresh pre-send review, and attempt accounting stay with the host.

#### Reconstructing the values after an interruption

An in-memory host can follow these calls directly. A durable host also retains the accepted input and each step's input and answer. Suppose the connection has returned an answer, but its confirming read is still pending. Glade calls the entry function again with `asked`, supplies the retained first observation, then supplies the retained connection answer. That reconstructs the final read with `act` and `admitted.outcome` in scope, without sending the connection again.

The two reads remain separate calls even though they use the same definition and `{}` input. Reconstruction matches each call to its retained occurrence and checks that its step and input still agree. It does not find an answer by input equality or assume that a reused name makes changed code compatible with old records.

Entry and continuation functions may run again during reconstruction. They calculate from retained values and perform no external work. The host executes the requested operations according to their declared policies. Glade's [work application](../../src/durability/docs/work.md#execution-and-application) provides the underlying boundary: state changes and requested work publish together, and a failed application publishes neither.

`blobReads` declares the Vercel reads through Kit; `App.project` identifies the linked-project capability on this feature's app. The host restores access for that app and the accepted Kit caller. A different open app or signed-in account cannot silently replace either. Keeping those requirements on the read lets discovery serve the status request, the connection sequence, and the pre-send check.

### The rules around a change

`connectExistingBlob` describes the step that modifies the project. Blob knows the request to send and how to judge a fresh observation; the host holds the person's authority, presents approval, and records the attempt. The action refers to the `observeStores` operation already used by the sequence:

```ts
export const connectExistingBlob = kitAction({
  name: 'blob.connect-existing-store',
  service: 'vercel',
  capability: 'connectStorageStore',
  input: connectActSchema,
  observe: observeStores,
  attempt: connectOutcomeSchema,
  replay: 'never',
  answer: {
    notSent: { kind: 'not-started' },
    answered: { kind: 'unconfirmed' },
  },

  review(act, observed) {
    const review = reviewConnection(act, observed)
    if (review.kind === 'changed') return { kind: 'refused', reason: review.reason }

    return { kind: review.kind === 'already-connected' ? 'satisfied' : 'ready' }
  },

  describe: describeConnection,

  request: act => ({
    service: 'vercel',
    capability: 'connectStorageStore',
    input: {
      teamId: act.team.id,
      projectId: act.project.id,
      id: act.store.id,
      envVarEnvironments: act.environments,
    },
  }),

  effect: act => ({
    teamId: referenceValue(act.team.id),
    projectId: referenceValue(act.project.id),
    storeId: referenceValue(act.store.id),
    environment: act.environments[0],
  }),
})
```

The observation carries its result schema along with its `blobReads` and `App.project` requirements. The action uses that same schema for the value passed to `review` and for an answer that says the connection was already present. The author declares the shape of that evidence once. Both observations in the sequence and the action's fresh reading receive access for the same bound app and accepted caller. Here `observeStores` takes `{}`; the shared implementation supplies that empty input when it runs the action's reading.

Blob still decides whether the store, project, names and environment match what was approved. The small `review` function adapts Blob's `reviewConnection` decision into the action's three possibilities: ready, satisfied, or refused. Its `effect` identifies the connection another attempt could affect; it does not identify this invocation or choose a record or lock.

`kitAction` describes the Kit write capability the action needs. Its observation contributes its read and app requirements (`blobReads` and `App.project`). A host collects both for the request that uses the action; declaring either performs no reads, opens no connection, and asks for no approval.

#### The same composition for a note

Consider a small hypothetical notes service that stores one text note per project. Its observation reads the note for the bound project. Here `noteReads` is a Kit connection declaring only `notes:getNote`:

```ts
const noteSchema = z.strictObject({
  owner: z.string(),
  project: z.string(),
  text: z.string(),
})

const observeNote = defineObservation({
  name: 'notes.observe-note',
  input: z.strictObject({}),
  outcome: noteSchema,
  requires: { notes: noteReads, project: App.project },
  execute: async (_request, { notes, project }) => noteSchema.parse(
    await notes.read('getNote', {
      owner: project.target.teamId,
      project: project.target.projectId,
    }),
  ),
})

const setProjectNote = kitAction({
  name: 'notes.set-project-note',
  service: 'notes',
  capability: 'setNote',
  input: noteSchema,
  observe: observeNote,
  attempt: z.enum(['kept', 'accepted']),
  replay: 'never',
  answer: { notSent: 'kept', answered: 'accepted' },

  review(approved, observed) {
    if (observed.text.startsWith('locked')) return { kind: 'refused', reason: 'note-locked' }

    return { kind: observed.text === approved.text ? 'satisfied' : 'ready' }
  },

  describe: approved => ({
    change: `Set the note of ${approved.project} to “${approved.text}”.`,
    submits: [{ label: 'Project', value: approved.project }],
    separately: 'Nothing else about the project changes.',
  }),
  request: approved => ({ service: 'notes', capability: 'setNote', input: { ...approved } }),
  effect: approved => ({ owner: approved.owner, project: approved.project }),
})
```

The lock rule is specific to this example: a note beginning with `locked` cannot be replaced. The sequence uses the same observation before and after the action:

```ts
const noteWork = defineWork(setNote, work => {
  const observe = work.use(observeNote)
  const set = work.use(setProjectNote)

  return async asked => {
    const current = await observe({})
    if (current.text === asked.text) return { kind: 'unchanged' }

    const admitted = await set({ ...current, text: asked.text })
    if (admitted.kind === 'admission-satisfied') {
      return { kind: 'saved', text: admitted.observed.text }
    }
    if (admitted.outcome === 'kept') return { kind: 'not-saved' }

    const after = await observe({})
    return after.text === asked.text
      ? { kind: 'saved', text: after.text }
      : { kind: 'unverified' }
  }
})
```

`setNote` describes the public request for a new text and the report returned to its caller. The sequence's first read chooses whether to ask for a change; the action reads again before sending; a read after an ordinary acknowledgement checks what is there now. Each call has its own result even though all three use `observeNote`. `kept` means this call sent nothing, not that nobody else changed the note. A send without a usable answer stops at the host, before the final read.

Blob and notes supply different judgments, wording, payloads and effect identities. Neither supplies a call ID, cancellation listener, record path, or recovery callback. Reusing the declared observation also means neither author copies its schema or host requirements into the action.

#### Requirements follow the request

Construction lets a host inspect each request's requirements by following its declared steps, including an action's observation. It does not combine every capability mentioned anywhere in a feature into a prerequisite for all its requests.

| Request | What its declared work needs |
| --- | --- |
| Blob `connect` | The linked project, Blob discovery reads, and Kit's store-connection capability. |
| Blob `check` | Its upload-check steps, including running the app with access to the chosen store. |
| Notes `setNote` | The linked project, `notes:getNote`, and Kit's `notes:setNote` capability. |
| Development `prepare`, when it promises verified uploads | The requirements of the connection, configuration delivery, and upload check it includes. |

The host can offer `status` and `connect` without an app runner. Including `check` and a preparation contribution in the same feature does not change that. A `prepare` request that promises verified uploads does need a runner; omitting its check cannot produce a verified result. The shared app slot identifies which app each request concerns, while each step declares the part of that app it needs.

These requirements describe what a request can need, not permission to run it. Live access is borrowed only when a step runs, under the accepted app and caller, and writes still require approval.

#### Approval and the attempt

An action's answer distinguishes a desired state already found present from an outcome returned by an attempted send. A host refusal belongs to neither branch: declining approval or refusing a changed target does not manufacture a provider answer. When a host uses Glade's durable runtime, the action corresponds to a recorded [operation](../../src/durability/docs/operations.md) that retains its input, answer, and recovery policy (current Glade adapter status is tracked in [implementation status](features-status.md)). Another host can honor the same declaration using its own execution facilities.

Around a `kitAction`, the framework enforces four steps in order:

1. Show the person the exact proposed change.
2. For a new approved call, run the action's `observe` operation under the same accepted app and account, then run `review` to decide whether to send, skip an already-satisfied change, or refuse a changed situation.
3. Record the attempt before sending, then send at most once.
4. Save the transport answer before releasing it to the sequence. If no usable answer arrives, retain the attempt's uncertainty.

A recovered call checks its own attempt record before step 2. An unanswered earlier send stops from that record; running its observation again cannot resolve it. A genuinely new request can still finish from a fresh observation when no write is needed; that observation leaves the earlier attempt unresolved.

The framework owns this ordering. Blob owns the domain decisions: which connection is valid, how to compare a fresh observation with the approved change, and how to interpret the outcome. The attempt record describes what happened to the send. Blob's later observation describes whether the Development connection is present; the app's upload check establishes whether the app can use it. These are separate facts.

When the provider returns an ordinary answer after a send, the sequence calls `observe` again to confirm the live Development connection. When dispatch throws or is interrupted without a usable answer, the host retains that uncertainty and stops the request. There is no `answer` entry that could route an unanswered send into the sequence’s confirming-read branch. A connection seen later would show current state, not that this attempt caused it. `replay: 'never'` prevents resending the accepted attempt, and a parent receiving `unconfirmed` must not continue as though the connection were established.

Blob's `effect` conservatively guards against a later request for the same connection, including requests from separate feature uses targeting the same project and store. It is distinct from `replay: 'never'`, which prevents retrying one accepted attempt. The host's trusted binding validates the outgoing target and chooses how that effect is guarded.

Blob can identify its target connection before sending, because the store already exists. An action that creates a new resource may learn the resource's ID only after creation. Keep the accepted request, send attempt, and resulting change distinct: a provider's idempotency key may help relate them, whereas a resource name alone never establishes which request created it.

#### Access belongs to the call

The shared Kit implementation receives access to the app and account accepted for this call. A native host supplies that access through its provider; Glade records the same bindings as resource requirements and borrows them through an [access recipe](../../src/durability/docs/resources.md#select-access-for-a-connection). Construction describes the requirements; the runner obtains live access when execution is admitted.

Each resource binding gives an invocation its own view. Stopping one call ends that view without closing another call's connection. If the app link or sign-in changes, the provider refuses further use under the old binding. The provider's methods check their lifetime around asynchronous work and immediately before dispatch; the feature author does not pass cancellation signals through the sequence or assemble listeners around each step.

Approval remains a decision about one exact change. Acquiring a resource does not approve a write, and restoring access does not renew an expired approval. The trusted provider binding checks the request's target against the accepted app. If this exact call has no attempt to recover, the shared action implementation obtains a fresh observation and runs the action's review before claiming and sending an attempt.

#### Keep the answer before returning it

The provider owns a send through receipt recording. When it obtains a usable answer, it saves that evidence for the original call before releasing the answer through the caller's resource view. Cancellation may prevent that release, but cleanup can still finish saving what already happened. It cannot authorize another send or start the next step. Resource ownership holds the recording dependencies through cleanup; it does not make a reply held only in memory durable.

A process can still end before the receipt is saved, leaving the attempt unresolved. A missing receipt does not prove nothing was sent. If a matching receipt was saved before the workflow recorded its outcome, a durable host can recover that answer without sending again. It checks the original call, action, input and app/account binding before using the receipt, and checks current access before continuing.

An explicit Stop ends the invocation. The saved answer remains evidence; reopening does not silently override the Stop. Losing a worker or detaching a view is a different event, and the durable host applies the work's recovery policy. A native host that retains only the attempt journal prevents duplicate sends but cannot reconstruct an in-memory continuation after process loss.

## From a connected store to working uploads

The person using the assistant wants uploads to work in their app. Reaching that goal takes three steps, and each step acts under a different authority:

| Step | Acts as | Must know |
| --- | --- | --- |
| Connect the store | The person, through Kit | Which store they chose |
| Give the app access | The host, using a supported configuration provider | The chosen store, app, and Development environment |
| Check an upload | The app, with its own credential | The store and the project |

Blob declares that this app needs access to the chosen store. In a token-based Development environment, a provider supplies `BLOB_READ_WRITE_TOKEN`; a host can deliver it through an environment file or inject it when launching the app. A compatible provider can instead supply workload identity. Blob's application-access requirement stays the same across these delivery methods. Kit's authority to manage the store remains separate from the app's authority to use it. Each configuration change and test upload follows its declared approval rule. Approving the store connection alone does not authorize those later changes.

Because checking an upload reads, writes once when needed, and reads back from a fresh app process, Blob models `check` as an ordinary public request backed by its own work sequence. Its upload step follows [the rules around a change](#the-rules-around-a-change), and its steps declare that they need `App.run` with the app's Development environment. A host that cannot run the app simply does not offer `check`, just like any other request whose requirements it cannot satisfy.

The check takes a `DevelopmentStore`—the store, project, team, and Development environment identified by the connection—and returns a finding:

```ts
type UploadFinding =
  | { kind: 'holds'; store: DevelopmentStore; pathname: string }
  | { kind: 'not-configured' }
  | { kind: 'mismatch'; pathname: string }
  | { kind: 'unconfirmed'; pathname: string }
```

The check is also where the configured access is tied back to the chosen store. A provider reporting that configuration was delivered does not establish that the app can use that store. The check confirms access to the expected store before uploading. A `holds` finding proves that a fresh app process can read back the bytes the app uploaded to this store; it does not show that the app authorizes its own users.

The package also carries the team's troubleshooting knowledge for failures such as a store missing from the project list. Put short diagnostic explanations directly in a request's result text when they help interpret an outcome, and put longer diagnostic procedures in skill references. A small feature needs no separate troubleshooting file: Slack explains partial reads and failures directly in its result text.

## Build on another feature

An app with private user uploads needs Blob storage and sign-in to work together, plus an app-specific rule: one user must not be able to download another user's file.

### One app, shared across features

`privateUploads` declares one `App` slot. Blob, sign-in, and the development-setup feature each need one app, as does the work that checks private access. They all inherit that slot without an app argument at each inclusion:

```ts
export const privateUploads = defineFeature(
  { name: 'private-uploads', needs: { app: App } },
  (feature) => {
    const storage = feature.use(blobSetup, { id: 'storage' })
    const identity = feature.use(signIn, { id: 'identity' })
    const setup = feature.use(developmentSetup)

    const check = feature.use(privateUploadAccessWork, {
      storage: storage.ready,
      identity: identity.ready,
    })

    feature.guidance(uploadsGuide, ({ offered }) => ({
      prepare: offered(setup.prepare),
      check: offered(check),
    }))

    return { prepare: setup.prepare, status: setup.status, check }
  },
)
```

Automatic inheritance applies when the includer has **one app slot** and the included part needs **one app**. An app-free part needs no mapping. With multiple app roles, the inclusion must map the needed roles explicitly. These rules apply from the product through its features and work. Reusable features declare their app requirements at the boundary; internal work collects the narrow requirements declared by its steps.

Slot names are local names, never a global lookup. A feature that declares no `App` (like `slackResearch`) stays app-free; including an app-dependent child inside it fails at construction instead of silently changing its contract. A step needing `App.project` resolves through its work to the feature's declared app slot and then through the enclosing mappings to the product's app role.

Here the author makes three choices: which features the app uses (`blobSetup`, `signIn`), that `developmentSetup` coordinates their preparation on this app, and what additional behavior private uploads must satisfy. `developmentSetup` is a separate framework feature that collects preparation contributions for this app binding within the composition and exposes `setup.prepare` and `setup.status`. The author does not list credential names, pull variables, restart the app between features, or keep a table matching configuration completions to selected stores. A product still chooses which returned requests to offer as tools; including a feature grants no authority to execute them.

The `storage.ready` and `identity.ready` references identify the evidence this privacy check depends on. They are scoped to those configured feature uses and this app; they are not global booleans. `privateUploadAccessWork` declares those dependencies explicitly while inheriting the app slot. `setup.prepare` does not run the privacy check. When `check` is requested, it receives each requirement's finding for the selected subjects and the app's current configuration. If either finding is absent or no longer valid, `check` reports what is missing and tests nothing.

The private-uploads team still writes that check's application behavior: sign in as a test user, upload through the app's own upload path, verify that user can read the bytes, and verify that another test user is denied. The author supplies the app routes and ownership rules. Blob's low-level upload finding establishes that the app can read and write the store. User isolation requires this separate app-level check with an object whose ownership the app establishes. Composing two working dependencies does not itself prove privacy.

### Two apps and bound references

When a feature coordinates more than one app—such as a customer portal and a staff dashboard—there is no single app to inherit. The feature declares both `App` slots and maps each included use explicitly at that boundary:

```ts
export const twoApps = defineFeature(
  { name: 'two-apps', needs: { customer: App, staff: App } },
  (feature, { customer, staff }) => {
    const portal = feature.use(privateUploads, { id: 'portal', in: customer })
    const dashboard = feature.use(privateUploads, { id: 'dashboard', in: staff })
    return { portal, dashboard }
  },
)
```

`in` assigns each use to its app slot at the one place that knows there are two apps; nothing inside `privateUploads`, `blobSetup`, or `signIn` changes or forwards an app parameter. Omitting `in` when two `App` slots are in scope is a construction error, never resolved from editor focus or slot order. The same `privateUploads` definition produces two configured uses (`portal` and `dashboard`) with distinct request references, preparation state, and findings.

A bound feature is a configured use paired with a recorded app binding. Its request references keep that binding when passed to another part of the same composition. For example, inside `twoApps`' callback, after defining `portal` and `dashboard`, we could add:

```ts
const auditStaff = feature.use(staffAuditWork, {
  id: 'audit',
  in: staff,
  customerCheck: portal.check,
})
```

`staffAuditWork` checks staff configuration using its own `App.project` requirement and invokes the supplied customer check. Its local project reads use `staff`; `customerCheck` still checks `customer`. The audit also depends on what that check requires of the customer app. A host that cannot run the customer app does not offer the audit; before running it, both app roles must be filled. Receiving that reference does not give the audit direct access to the customer app or turn the result into evidence about staff. A part that accesses two apps directly declares two app requirements and maps both explicitly.

#### How each bound feature keeps its app

The app choice stays attached to a feature across separate requests. After `portal.prepare`, a later `portal.check` must use the same customer app, including after reopening. These relationships have different lifetimes:

- **Definition:** reusable code such as `privateUploads` or `blobSetup`.
- **Configured use:** a place in the composition, such as `portal/storage`.
- **App role:** the declared subject of that work, such as `customer`.
- **Recorded binding:** that role filled with one concrete app—in these examples, identified by its folder and linked project.
- **Live access:** temporary handles the host provides when a step needs them.

Construction assigns feature uses to app roles without selecting a physical app or doing external work. The host fills an unbound outer role before dependent work runs and records the binding. Each bound feature keeps that binding across `prepare`, later `check`, and reopening; the host does not select again for each request. Selections and findings belong to both the binding and the configured feature use, so they cannot be mistaken for results about another app.

Choosing another app never changes an existing binding or carries its selections and findings over. A bound request keeps its binding context when passed to another part; a new request must identify its binding through recorded context as well. A tool name or role name alone cannot choose between two bindings of that role, and the host never makes that choice from editor focus. If the recorded folder is now linked to another project, execution reports a mismatch. Temporary live access can be released and restored without changing the recorded target.

Configuration changes on the same app invalidate affected findings. Authority is checked separately: an accepted request retains its actor and approval requirements, and a change of sign-in cannot silently resume it as another person. Findings that depend on credentials or authority also need rechecking when those change.

Separate feature uses can share a physical app while keeping their selected stores, approvals, requests, attempts, and findings distinct. Two features trying to connect the same store to the same project still meet the same [rule against repeating that change](#the-rules-around-a-change).

### What Blob and sign-in contribute

A preparation contribution connects a package's target-selection work to the app access and verification that target requires. Blob's `resolve: connect` names its existing connection request. If it needs a store choice, the host presents that need; preparation does not pick a new store implicitly. Once connection completes, the package derives the remaining requirements from its recorded result:

```ts
function blobAppRequirements(check) {
  return (connection) => {
    if (connection.kind !== 'connected') return connection

    const store = connection.store
    return {
      kind: 'requirements',
      configure: blobAppAccess({ store }),
      verify: { request: check, input: { store } },
    }
  }
}
```

`blobAppAccess({ store })` is a declaration of the access the app needs. It contains the selected store's non-secret identity. Blob's provider adapters know how supported app-authentication methods meet that need, including the variable name required by the token-based method. Preparation continues only when the mapping returns `requirements`; it runs `verify` with the exact input shown. Any other result is reported as that contribution's incomplete outcome, without scheduling configuration or verification. A blocked or unconfirmed connection therefore cannot make Blob ready. An uncertain attempt remains unresolved when preparation resumes; it must not silently start a new connection request.

The sign-in package uses the same structure. It declares `needs: { app: App }` once at the feature boundary, while its registration step declares a narrow need for `App.address` (the app's callback URL) and its check declares `App.run`:

```ts
export const signIn = defineFeature(
  { name: 'sign-in', needs: { app: App } },
  (feature) => {
    const register = feature.use(registerSignInApplication)
    const check = feature.use(checkAppSignIn)

    const ready = feature.preparation({
      name: 'sign-in-access',
      resolve: register,
      needs(result) {
        if (result.kind !== 'registered') return result
        const application = result.application
        return {
          kind: 'requirements',
          configure: signInAppAccess({ application }),
          verify: { request: check, input: { application } },
        }
      },
    })

    feature.guidance(signInGuide, ({ offered }) => ({
      check: offered(check),
    }))
    return { ready, check }
  },
)
```

The sign-in team supplies `registerSignInApplication`, `signInAppAccess`, and `checkAppSignIn`, including their schemas, service rules, and useful failure reports. These names stand for product work the team writes. The framework supplies the common preparation sequence. `needs` is a pure translation of a recorded result into declarations; it neither fetches credentials nor changes the app. Just like `blobGuidance`, `signInGuide` names only sign-in's own requests; `developmentSetup` and the parent name `setup.prepare`.

Each contribution is scoped under its feature use: `storage/blob-access` and `identity/sign-in-access`. Including Blob twice creates two requirements with separate selected stores and findings. Sharing an app does not merge distinct store requirements. If two requirements demand incompatible values for the same configuration name, preparation reports the conflict. For example, two different stores cannot both supply `BLOB_READ_WRITE_TOKEN` to one process; the package, host, and app need an explicit supported mapping before proceeding.

### A host that injects configuration at launch

The host supplies providers for the access declarations and a way to run the app. This host uses approved credentials from a secret store and injects configuration when it launches a development process:

```ts
const development = developmentHost({
  access: [
    blobTokenAccess({ source: credentialVault }),
    signInClientAccess({ source: credentialVault }),
  ],
  runtime: processEnvironment({ runner: localAppRunner }),
})
```

`blobTokenAccess` implements `blobAppAccess` using the Blob package's token mapping; `signInClientAccess` implements `signInAppAccess` using the identity package's client configuration. The source must provide access bound to the selected subjects, under the appropriate authority. It cannot substitute whichever token happens to be available. The product maps its included features to its declared app roles, and the host fills those outer roles and supplies providers such as `development`. In a two-app product, `customer` and `staff` can use different delivery strategies without changing feature code.

The runtime combines the configuration for that app, checks for conflicts, and starts the process with the required values available only to that process. It does not pull a project's environment-variable set or write a dotenv file. The host keeps secret values out of model results and ordinary saved work records. Its runner must provide the same delivery method when a check starts a fresh app process.

A host can instead use a file-based runtime or a compatible workload-identity provider. The feature's access requirements and checks stay the same when the replacement satisfies their contracts. Hosts advertise which requirements they support; an unsupported method produces a concrete missing requirement. Service startup or client generation can also be preparation work when a feature declares it. The framework does not infer those dependencies from arbitrary code.

### Prepare together, report each result

Calling `setup.prepare` starts one recorded preparation for that bound app. Glade gathers the preparation contributions for that logical app binding within the composition, uses existing valid results, and runs missing work according to its declared dependencies. An earlier attempt that ended uncertain remains unresolved; calling `setup.prepare` again reports that outcome and starts no further work for that contribution.

For this example preparation resolves the Blob store and sign-in application, supplies their supported app access, and runs each package's check against the resulting environment. Required choices and approvals pause the appropriate work. A shared runner can arrange a single launch after compatible configuration is ready; combining requirements does not promise atomic changes across unrelated services.

The app's address (`App.address`) is also a dependency: sign-in registration must know its callback URL. A local runner can reserve that address before launching the process. If the host cannot supply it, sign-in reports that need rather than registering a guessed callback.

For example, `setup.status` can report:

| Part | What is established | What remains |
| --- | --- | --- |
| Blob | The chosen store is connected for Development; its access requirement is resolved. | Upload verification is waiting for the app to start. |
| Sign-in | The identity application is selected. | The person must authorize its callback configuration. |

This is useful progress, but preparation is not complete. After the callback step completes, preparation can continue from its saved results. If the host can run an independent Blob check earlier, its passing finding can appear separately; it is still not evidence that sign-in works. Once both packages are ready, the separate private-uploads check can be requested. Their readiness alone does not establish that users' files are private.

Findings apply to the subjects and environment actually checked. Changing the store, identity application, callback address, or relevant app configuration invalidates the findings that depend on the change. The framework must retain those dependencies so a later request cannot reuse a success for a different setup.

### Carry the chosen store into the next step

The preparation feature now owns the ordinary sequence from connection through app access to verification. The private-uploads author no longer writes that sequence, but preparation still needs a precise result to carry between its steps. A capability reference such as `storage.connect` identifies what can run; a particular result identifies the store it acted on.

#### Return the observed subject

A human-readable report might say “Uploads is connected,” but downstream steps cannot act safely on a display name alone. They need identifiers that remain valid after a pause and across steps acting under different authorities:

```ts
type DevelopmentStore = {
  teamId: string
  projectId: string
  storeId: string
  environment: 'development'
}

type ConnectionResult =
  | { kind: 'connected'; store: DevelopmentStore }
  | { kind: 'blocked'; reason: string }
  | { kind: 'unconfirmed'; store: DevelopmentStore }
```

The identifiers are the plain team, project, and store IDs beneath Kit's caller-bound reference. Plain IDs grant no authority on their own, and each variant gives downstream steps an explicit contract:

- **`connected`** means an observation established this store's connection to this project for Development. It does not claim that this request created it or that the app's credentials already work. The request's presentation function formats the short model report from this same data.
- **`blocked`** means the request could not proceed—including when a store is connected only for Preview or Production, which is not evidence about Development. Nothing configures the app from a blocked result.
- **`unconfirmed`** names the store from the attempted action so callers know which connection is uncertain. Downstream steps must not treat it as connected.

`DevelopmentStore` describes the service connection. The host retains which app the feature is bound to and restores its live access through a [resource](../../src/durability/docs/resources.md). Each step's provider retains and rechecks its own authority, comparing the result's team and project against that app before relying on them. This lets the steps agree on what they are configuring while using their own credentials.

#### Let preparation own the continuation

A product can offer individual connection and check requests when they are useful on their own. Its `setup.prepare` request carries the complete declared preparation across those steps, so the model need not call each tool in order or carry the selected store between them.

Preparation uses the same distinction as the [Blob sequence](#the-blob-sequence): declare the available steps, then compute what follows from their answers:

1. Resolve a contribution's selected subject and retain its successful result under that contribution's invocation. Blob supplies a `DevelopmentStore`; sign-in supplies its registered application. Stop that contribution on a blocked or uncertain outcome.
2. Derive its access requirements from the retained result. Match provider and runtime completions back to the same app, contribution, and invocation. A configuration receipt alone does not satisfy the package's verification requirement.
3. Run the declared verification request with its retained input and record the finding. Report readiness for each contribution and for the complete requested preparation. The app-specific privacy check uses those findings as prerequisites for its own work.

The preparation work includes the contribution resolver and configuration-and-check as children. The resolver works with the contributions collected for this app; it does not need to know which feature teams supplied them:

```ts
function appPreparation(parts) {
  return defineWork(prepareApp, work => {
    const resolve = work.use(resolveContributions(parts))
    const environment = work.use(configureAndCheck(parts))

    return async input => {
      const resolved = await resolve(input)
      if (resolved.kind !== 'ready') return incompletePreparation(resolved)

      const report = await environment(resolved.plans)
      return preparationReport(report)
    }
  })
}
```

`work.use(configureAndCheck(parts))` constructs a declared child. Its public contract describes the plans it accepts and the environment report it returns; its constructor declares the work inside it. Calling `environment(resolved.plans)` later requests one invocation of that child. Glade keeps its input, answers, and relationship to this caller. The preparation author works with the child's report without routing its configuration and check results.

The child author writes the sequence once:

```ts
function configureAndCheck(parts) {
  return defineWork(prepareEnvironment, work => {
    const configure = work.use(deliverAppAccess)
    const check = work.use(checkContributions(parts))

    return async plans => {
      const access = combineAccess(plans)
      if (access.kind !== 'ready') return stoppedReport({ plans, reason: access })

      const answer = await configure(access.declaration)
      const delivery = deliveredEnvironment(answer)
      if (!delivery) return stoppedReport({ plans, reason: answer })

      const checked = await check(checkInputs(plans, delivery))
      return environmentReport({ plans, delivery, checked })
    }
  })
}
```

`prepareEnvironment` declares the plans this work accepts and the report it returns. `parts` contains the included features' declared preparation contributions and bound check requests. Their concrete access plans arrive after resolution. `deliveredEnvironment` recognizes either a successful delivery or admission's observation that the configuration is already present. An uncertain answer supplies no delivery and schedules no check.

Construction can inspect the child and its declared steps without resolving a store, delivering configuration, or running a check. The steps' requirements belong to the feature's app role. Their concrete arguments become available later:

| Once this value exists | The author can calculate |
| --- | --- |
| Resolved plans | The combined app access requirements |
| Confirmed delivery | Check inputs for the delivered environment and selected subjects |
| Check findings | The environment report |

These are ordinary calculations. Earlier values remain in lexical scope, so discovery and checking do not need extra input fields merely to carry something to a later callback. The check's host separately confirms that its bound app access reaches the environment identified by the delivery.

Each invocation belongs to its declared child and caller. Portal and staff can use the same definition while retaining separate inputs, results, and app bindings. A host running in memory follows the same composition; a durable host additionally keeps the records needed to reconstruct it.

Reopening builds fresh objects for the declared work. Glade reconnects them to the recorded construction and checks the contracts and bindings before resuming. A new JavaScript object can represent the same child; an incompatible declaration cannot silently inherit its history. The host also retains which implementation version the work belongs to: matching declarations alone cannot establish that changed code means the same thing. Retained plans and the configuration answer rebuild the pending check without delivering configuration again. The author does not preserve object references or maintain a table of child identities.

The host records each step's input and outcome. After an interruption, it replays those recorded facts through the same handlers, restores each contribution's saved subject (such as Blob's `store`), and resumes without resending a completed connection or asking the model to pick a store again. Live access is reattached for the recorded app binding and checked against each accepted request's authority requirements; if the workspace's project link or authority no longer matches, the step stops rather than silently running against a different app or actor. Credentials stay in host and app access, never in saved results.

## What the product and host supply

A product includes a feature and chooses which of its public requests to offer as model tools. Its host fills the product's declared app roles and supplies the following facilities:

| The host supplies | The shared implementation uses it to |
| --- | --- |
| App and account resource providers | Restore the accepted bindings and borrow access for each call. |
| An approval interface and policy | Obtain permission for the exact proposed change. |
| Kit transport and trusted capability bindings | Check the target and send under the accepted authority. |
| Persistent attempt storage | Retain evidence for the original call and guard against duplicate sends. |
| An execution driver | Run the declared work and return its result to the caller. |

The execution adapter does not inspect Blob's action fields or interpret its connected report to settle the attempt. Blob supplies the product decisions and verification. The host also decides when to prepare guidance again as available tools or workspace facts change.

Glade provides the shared durable runtime for these execution rules, and a product can adopt the same feature package without adopting Glade's runtime as long as its own host upholds the declared rules. Package reuse does not require replacing an existing harness.

Composition collects declared requirements and relationships; it never infers side effects from arbitrary TypeScript. Each configured use keeps its own selections and findings, and uses the binding of its app role. Internal step inputs stay inside their work and are never handed to guidance callbacks, which receive only facts about offered tools. Saved operation identity is a compatibility boundary: moving code or renaming a public export does not by itself preserve the meaning of existing history.

[Plugin interfaces](../advanced/plugin-interfaces.md) describes the broader set of package contributions and host responsibilities. [Agent Plugins and hosts](../advanced/agent-plugins.md) follows a package across different hosts.
