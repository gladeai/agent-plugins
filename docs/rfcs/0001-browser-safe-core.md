---
stage: available
---

# RFC 0001: Browser-Safe Core Entrypoints

## Summary

Remove Node built-ins and globals from the runtime core of `@gladeai/agent-plugins` (`.`, `./kit`, and `./work`), keeping Node-only code strictly inside `./node`, `./build`, and `./rolldown`.

The runtime core then runs in browsers, Workers, Durable Objects, and Node without polyfills, while keeping the synchronous 0.1.0 API unchanged.

## Motivation

Agent harnesses no longer run only in Node. Eve's `@eve/core` kernel, for example, is sealed as browser-safe in CI so programmatic hosts can run in browsers, Workers, and Durable Objects as well as Node.

In 0.1.0, the `@gladeai/agent-plugins` runtime core breaks that portability for incidental reasons. Only four core modules touch Node built-ins:

| Module | Node import | Used for |
| --- | --- | --- |
| `src/snapshot.ts` | `node:crypto`, `node:path` | SHA-256 digests and relative paths |
| `src/artifact.ts` | `node:crypto` | Artifact SHA-256 digest |
| `src/plugin.ts` | `node:path` | Skill directory validation |
| `src/serialization.ts` | `node:buffer` | UTF-8 byte length and base64 |

Because the root entrypoint re-exports all four, any non-Node host that imports `@gladeai/agent-plugins` fails to bundle or has to wire up Node polyfills just for hashing, relative paths, and base64.

The package already puts filesystem reads in `./node` and bundling in `./build` and `./rolldown`. Cleaning up these four modules finishes that boundary.

## Guide-Level Explanation

Nothing changes about how authors write plugins or how hosts call the library. Any standard JavaScript runtime can import the runtime core directly with no polyfills:

```ts
import {
  PackageSnapshot,
  encodePackageSnapshot,
  decodePackageSnapshot,
  loadPlugin,
} from '@gladeai/agent-plugins'

const snapshot = new PackageSnapshot([
  ['SKILL.md', '---\nname: review\ndescription: Review changes.\n---\n'],
])
const bytes = encodePackageSnapshot(snapshot, 64 * 1024)
const restored = decodePackageSnapshot(bytes, snapshot.digest, 64 * 1024)
const plugin = loadPlugin(restored)
```

Every call stays synchronous, and every digest and `agent-plugin-bytes/1` output is byte-for-byte identical to 0.1.0. Hosts that read plugins from disk or build artifacts continue to opt into Node through `./node`, `./build`, and `./rolldown`.

To keep the boundary from regressing, `pnpm verify` now runs a browser-bundle guard over `.`, `./kit`, and `./work` and fails if any Node built-in or Node global leaks back in.

## Reference-Level Explanation

### Hashing

`contentDigest` and `artifactDigest` switch from Node's `createHash('sha256')` to `@noble/hashes/sha2.js` and `@noble/hashes/utils.js`, using `TextEncoder` for string inputs.

- `contentDigest` still returns a 64-character lowercase hex digest.
- `artifactDigest` delegates to `contentDigest` with the `sha256:` prefix.
- `@noble/hashes` is pinned at `2.5.0` (MIT, zero transitive dependencies), and `scripts/qualify.ts` allows its two subpath imports in packed `dist/` files while continuing to forbid transitive dependencies.

### Relative package paths

`src/snapshot.ts` and `src/plugin.ts` replace `node:path`'s `posix` helpers with an internal pure-TypeScript module (`src/posix-path.ts`) implementing `isAbsolute`, `normalize`, `join`, `dirname`, and `basename`.

Each helper matches POSIX semantics for package-relative paths, preserving all existing `PackageError` checks in `assertPackagePath` and `resolvePackagePath`.

### Snapshot serialization

`src/serialization.ts` replaces `Buffer` with `TextEncoder`, `TextDecoder`, and strict pure-TypeScript base64 over `Uint8Array`.

- `encodePackageSnapshot` returns a `Uint8Array` with identical UTF-8 JSON bytes and the same pre-allocation `maxBytes` checks.
- `decodePackageSnapshot` rejects non-canonical base64 (wrong length, whitespace, invalid padding, non-zero trailing bits) with `PackageError`.

### Browser-seal guard

`pnpm guard:browser` (`scripts/guard-browser-core.ts`, wired into `pnpm verify`) bundles `src/index.ts`, `src/kit/index.ts`, and `src/work.ts` with `esbuild` using `platform: 'browser'`, `format: 'esm'`, and `target: 'es2023'`.

Only `@standard-schema/spec`, `yaml`, and the two `@noble/hashes` subpaths may stay external. Any `node:*` import, bare Node built-in, or free reference to `Buffer`, `process`, `__dirname`, `__filename`, `require`, `setImmediate`, or `global` fails the build.

## Drawbacks

This adds one runtime dependency (`@noble/hashes`), moving the core from two dependencies to three. Pure-JavaScript SHA-256 is also slower than native OpenSSL on multi-megabyte buffers, though plugin snapshots are typically kilobytes.

`encodePackageSnapshot` also returns a plain `Uint8Array` instead of a Node `Buffer`. The TypeScript type has always been `Uint8Array`, so typed callers are unaffected, but untyped Node callers relying on `Buffer`-only methods will need `TextDecoder` or `Buffer.from(...)`.

## Rationale and Alternatives

### Synchronous `@noble/hashes` vs. async Web Crypto

`PackageSnapshot`, `loadPlugin`, `selectSkills`, `prepareAgentPlugin`, and `projectAgentPluginFiles` are all intentionally synchronous pure transforms.

Hosts rely on that synchronicity to run preparation inside pure turn-shaping stages (such as Eve's `tools` and `instructions` stages). Switching digests to async `crypto.subtle.digest` would force a breaking async cascade across the whole library.

### `@noble/hashes` vs. hand-rolled SHA-256

`@noble/hashes` is audited, zero-dependency, tree-shakeable ESM, and already in Eve's dependency graph. Maintaining a custom SHA-256 implementation in-tree to avoid one tiny audited dependency is a worse tradeoff.

### `esbuild` vs. `rolldown` for the guard

`esbuild` is already an optional peer and dev dependency of `@gladeai/agent-plugins`. Using it with `platform: 'browser'` enforces the same zero-Node guarantee as Eve's `guard:eve-core` without adding another bundler dependency.

## Unresolved Questions

None blocking Stage 2 or Stage 3. All 197 existing tests, the browser guard, and fresh-consumer qualification verify the change directly.

## Future Possibilities

If multi-hundred-megabyte plugin snapshots ever become common, we can add an optional streaming or async digest helper without changing the synchronous core API.
