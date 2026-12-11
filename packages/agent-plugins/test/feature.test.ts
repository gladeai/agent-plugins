import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import {
  App,
  defineAgentPlugin,
  defineFeature,
  defineInstruction,
  defineOperation,
  isAppProject,
  type FeatureBuilder,
  type OfferedCapability,
} from '../src/index.ts'
import { connection, kitAction } from '../src/kit/index.ts'
import { defineObservation, defineRequest, defineWork } from '../src/work.ts'

const textBytes = (value: string) => new TextEncoder().encode(value)

test('defineFeature declares operations, work, and guidance without executing side effects', () => {
  let executed = false
  let configured = 0

  const slackReads = connection('slack', {
    label: 'Slack',
    access: ['conversations.replies'],
  })

  const readDiscussion = defineOperation({
    name: 'read_slack_discussion',
    description: 'Read a Slack thread.',
    input: z.strictObject({ url: z.string() }),
    output: z.strictObject({ text: z.string() }),
    approval: {
      title: 'Read Slack thread',
      progress: 'Reading Slack thread',
      question: 'Read this Slack thread?',
      subject: (input) => input.url,
    },
    requires: { slack: slackReads },
    execute: async () => {
      executed = true
      return { text: 'thread' }
    },
    present: (out) => out.text,
    presentUnfinished: (reason) => reason,
  })

  const slackRule = defineInstruction<{ reading: OfferedCapability }>({
    name: 'slack',
    files: [
      { path: 'slack.md', content: textBytes('Use the Slack read tool.') },
    ],
    prepare: (source, input) =>
      input.reading.available
        ? `${source.text} (${input.reading.toolName ?? 'unnamed'})`
        : null,
  })

  const slackGuidance = defineAgentPlugin({
    manifest: { name: 'slack-research' },
    instructions: [slackRule],
    configure: (input: { reading: OfferedCapability }) => {
      configured += 1
      return [slackRule.with(input)]
    },
  })

  const slackResearch = defineFeature({ name: 'slack-research' }, (feature) => {
    const read = feature.use(readDiscussion)
    feature.guidance(slackGuidance, ({ offered }) => ({
      reading: offered(read),
    }))
    return { read }
  })

  assert.equal(executed, false)
  assert.equal(configured, 0)
  assert.equal(slackResearch.name, 'slack-research')
  assert.equal(slackResearch.capabilities.length, 1)
  assert.equal(slackResearch.guidances.length, 1)
  assert.equal(slackResearch.exports.read.entry, readDiscussion)
  assert.equal(slackResearch.exports.read.requirements.slack, slackReads)

  const binding = slackResearch.guidances[0]!
  const config = binding.configure({
    offered: (ref) =>
      ref === slackResearch.exports.read
        ? { available: true, toolName: 'slack_read' }
        : { available: false },
  })
  assert.deepEqual(config, {
    reading: { available: true, toolName: 'slack_read' },
  })
})

test('defineFeature collects App.project and Kit requirements from work definitions', () => {
  const blobReads = connection('vercel', {
    label: 'Vercel Blob',
    access: ['getBlobStores'],
  })

  const observeStores = defineObservation({
    name: 'blob.observe-stores',
    input: z.strictObject({}),
    outcome: z.strictObject({ count: z.number() }),
    requires: { vercel: blobReads, project: App.project },
    execute: async () => ({ count: 0 }),
  })

  const connectAction = kitAction({
    name: 'blob.connect',
    service: 'vercel',
    capability: 'connectStorageStore',
    input: z.strictObject({ storeId: z.string() }),
    observe: observeStores,
    attempt: z.enum(['not-started', 'unconfirmed']),
    replay: 'never',
    answer: { notSent: 'not-started', answered: 'unconfirmed' },
    review: () => ({ kind: 'ready' }),
    describe: () => ({
      change: 'Connect Blob store',
      submits: [],
      separately: 'Nothing else changes.',
    }),
    request: (input) => ({
      service: 'vercel',
      capability: 'connectStorageStore',
      input,
    }),
    effect: (input) => ({ storeId: input.storeId }),
  })

  const connectRequest = defineRequest({
    name: 'blob.connect-store',
    input: z.strictObject({ storeId: z.string() }),
    result: z.strictObject({ connected: z.boolean() }),
  })

  const connectionWork = defineWork(connectRequest, (work) => {
    const observe = work.use(observeStores)
    const connect = work.use(connectAction)
    return (asked) =>
      observe({}).after(() => connect(asked).after(() => ({ connected: true })))
  })

  const blobFeature = defineFeature(
    { name: 'blob-setup', needs: { project: App.project } },
    (feature) => {
      const connect = feature.use(connectionWork)
      return { connect }
    },
  )

  assert.equal(isAppProject(blobFeature.needs.project), true)
  assert.equal(blobFeature.exports.connect.requirements.vercel, blobReads)
  assert.equal(blobFeature.exports.connect.requirements.project, App.project)
})

test('defineFeature rejects closed builder calls, invalid names, and reserved signal needs', () => {
  let leakedBuilder: FeatureBuilder | undefined
  const req = defineRequest({
    name: 'noop',
    input: z.strictObject({}),
    result: z.strictObject({}),
  })

  defineFeature({ name: 'valid' }, (feature) => {
    leakedBuilder = feature
    return {}
  })

  assert.throws(() => leakedBuilder!.use(req), /only inside defineFeature/)
  assert.throws(
    () => leakedBuilder!.guidance({}, () => ({})),
    /only inside defineFeature/,
  )
  assert.throws(
    () => defineFeature({ name: '   ' }, () => ({})),
    /non-empty name/,
  )
  assert.throws(
    () =>
      defineFeature(
        { name: 'bad', needs: { signal: App.project } },
        () => ({}),
      ),
    /names a requirement `signal`/,
  )
})
