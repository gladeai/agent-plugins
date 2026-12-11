---
stage: idea
---

# RFC: Browser-Safe Core Entrypoints (`node=[]`)

## Summary

Keep Node-specific APIs (`node:crypto`, `node:path`, `node:fs`, `Buffer`) strictly inside `@gladeai/agent-plugins/node` (and build-time entrypoints `./build`, `./rolldown`) so `.`, `./kit`, and `./work` run cleanly in browser, Worker, and `@eve/core` (`node=[]`) environments.

## Motivation

`@eve/core` (`vercel/eve#7407`, `#7448`) is sealed browser-safe (`node=[]`, CI-guarded by Rolldown). Today `@gladeai/agent-plugins@0.1.0` root still imports Node `crypto`/`path`/`Buffer` for snapshot hashing and path normalization, which prevents `@eve/core` hosts (browser, Durable Objects, Workers) from importing the plugin core directly without polyfills.

## Unresolved Questions

- Should `contentDigest` / `artifactDigest` switch to Web Crypto (`crypto.subtle`) or a tiny pure-JS SHA-256 implementation so hashing stays synchronous?
- Should we add a Rolldown `platform: "browser"` CI guard mirroring `pnpm guard:eve-core`?
