# Changelog

## Release (2026-12-24)



#### :bug: Bug Fix
* [#74](https://github.com/gladeai/agent-plugins/pull/74) fix(board): use root message ID for hosted Board fleet status threads ([@wycats](https://github.com/wycats))

#### :house: Internal
* [#80](https://github.com/gladeai/agent-plugins/pull/80) Propose RFC 0003: Host-neutral change authoring DSL ([@wycats](https://github.com/wycats))
* [#79](https://github.com/gladeai/agent-plugins/pull/79) Capture durable-host and declared-skills Stage 0 invariants ([@wycats](https://github.com/wycats))
* [#77](https://github.com/gladeai/agent-plugins/pull/77) docs(rfc): withdraw stale RFC 0002, remove moved board idea, and capture host-neutral change DSL ([@wycats](https://github.com/wycats))
* [#76](https://github.com/gladeai/agent-plugins/pull/76) Remove glade-board coordinator, site, and Board RFCs extracted to gladeai/glade-board ([@wycats](https://github.com/wycats))
* [#74](https://github.com/gladeai/agent-plugins/pull/74) fix(board): use root message ID for hosted Board fleet status threads ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-17)

* @gladeai/agent-plugins-board 0.15.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#71](https://github.com/gladeai/agent-plugins/pull/71) fix(board): respect npm min-release-age policy across status, setup, update, and fleet ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-17)

* @gladeai/agent-plugins-board 0.15.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#68](https://github.com/gladeai/agent-plugins/pull/68) feat(board): managed self-update and owner-authenticated fleet update ([@wycats](https://github.com/wycats))

#### :memo: Documentation
* [#69](https://github.com/gladeai/agent-plugins/pull/69) docs(site): add standalone Geistdocs site for glade-board delegation ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-16)

* @gladeai/agent-plugins-board 0.14.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#32](https://github.com/gladeai/agent-plugins/pull/32) feat(board): add glade-board inspect with delegation thread projector ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins 0.6.0 (minor)
* @gladeai/agent-plugins-board 0.13.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#63](https://github.com/gladeai/agent-plugins/pull/63) Add origin provenance and reviewer ownership to glade.assignment@1 ([@wycats](https://github.com/wycats))
  * [#60](https://github.com/gladeai/agent-plugins/pull/60) fix(board): full verdict bodies, missing-workspace hold, AHP launch serialization, and CLI subcommands ([@wycats](https://github.com/wycats))

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#64](https://github.com/gladeai/agent-plugins/pull/64) fix(board): close remaining Round 2 review blockers (post-started fencing, reconciliation hold, CommonMark fences, atomic review) ([@wycats](https://github.com/wycats))
  * [#62](https://github.com/gladeai/agent-plugins/pull/62) fix(board): harden lease dispatch boundary, AHP uncertain/retry handling, fence repair, and review idempotency ([@wycats](https://github.com/wycats))

#### :memo: Documentation
* [#61](https://github.com/gladeai/agent-plugins/pull/61) docs(rfc): amend RFC 0003 for verdict prose projection, missing_workspace hold, and proven-unsent retries ([@wycats](https://github.com/wycats))

#### :house: Internal
* `@gladeai/agent-plugins-board`
  * [#65](https://github.com/gladeai/agent-plugins/pull/65) chore(board): bump default agent-delegation pin to v0.4.6 ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins 0.5.0 (minor)
* @gladeai/agent-plugins-board 0.12.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#58](https://github.com/gladeai/agent-plugins/pull/58) feat(board): add glade-board fetch and publish commands for worktree checkpoints ([@wycats](https://github.com/wycats))
  * [#54](https://github.com/gladeai/agent-plugins/pull/54) Drain active worker turns cleanly on supervisor restart ([@wycats](https://github.com/wycats))
  * [#53](https://github.com/gladeai/agent-plugins/pull/53) Add friendly machine display names and widen colleague summary layout ([@wycats](https://github.com/wycats))
  * [#52](https://github.com/gladeai/agent-plugins/pull/52) Extract typed BoardCoordinator service with caller-stable idempotency ([@wycats](https://github.com/wycats))
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#57](https://github.com/gladeai/agent-plugins/pull/57) feat(board): runtime-managed worktrees and thin Git bundle checkpoints ([@wycats](https://github.com/wycats))
  * [#56](https://github.com/gladeai/agent-plugins/pull/56) Add portable Board attachment support to BoardHandle and @vercel/board adapter ([@wycats](https://github.com/wycats))

#### :memo: Documentation
* [#55](https://github.com/gladeai/agent-plugins/pull/55) RFC 0005: Runtime-Managed Worktrees and Board Checkpoints (Stage 1) ([@wycats](https://github.com/wycats))

#### :house: Internal
* `@gladeai/agent-plugins-board`
  * [#51](https://github.com/gladeai/agent-plugins/pull/51) Split executor.ts into focused preparation and provider runner modules ([@wycats](https://github.com/wycats))
  * [#50](https://github.com/gladeai/agent-plugins/pull/50) Extract Board worker supervisor into dedicated supervisor.ts module ([@wycats](https://github.com/wycats))
  * [#49](https://github.com/gladeai/agent-plugins/pull/49) Unify machine-context CLI resolution and billing domain classification ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins-board 0.11.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#47](https://github.com/gladeai/agent-plugins/pull/47) Harden Windows setup, bsdtar extraction, supervisor logs, and starter policy seeding ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins-board 0.11.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#45](https://github.com/gladeai/agent-plugins/pull/45) Add board_list_threads and ambient cross-machine project overlap awareness ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins 0.4.0 (minor)
* @gladeai/agent-plugins-board 0.10.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#42](https://github.com/gladeai/agent-plugins/pull/42) Add workspaceMode: none, presence versions, and glade-board update ([@wycats](https://github.com/wycats))

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#43](https://github.com/gladeai/agent-plugins/pull/43) Resume Codex follow-ups on the original Board thread ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins-board 0.9.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#40](https://github.com/gladeai/agent-plugins/pull/40) Sync organization billing policies across machines via Board ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins-board 0.8.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#37](https://github.com/gladeai/agent-plugins/pull/37) Refine setup/status CLI spacing, usage wording, and narrow-width header ([@wycats](https://github.com/wycats))

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#38](https://github.com/gladeai/agent-plugins/pull/38) Fail closed on missing, empty, or malformed project policies ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-15)

* @gladeai/agent-plugins-board 0.7.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#35](https://github.com/gladeai/agent-plugins/pull/35) Pin agent-delegation v0.4.3 and clarify usage label ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins 0.3.1 (patch)
* @gladeai/agent-plugins-board 0.7.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#33](https://github.com/gladeai/agent-plugins/pull/33) Polish setup/status CLI with responsive cliui layout and Windows service restart ([@wycats](https://github.com/wycats))

#### :house: Internal
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#31](https://github.com/gladeai/agent-plugins/pull/31) Add windows-latest CI matrix and stateful schema upgrade test ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.6.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#29](https://github.com/gladeai/agent-plugins/pull/29) Treat already-registered glade.*@1 schemas as satisfied during setup ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins 0.3.0 (minor)
* @gladeai/agent-plugins-board 0.6.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#26](https://github.com/gladeai/agent-plugins/pull/26) Add first-class machine identity, opaque run refs, and unified worker supervision ([@wycats](https://github.com/wycats))
  * [#25](https://github.com/gladeai/agent-plugins/pull/25) Harden replay: never, lease fencing, worker domain policy, and supervisor reconcile ([@wycats](https://github.com/wycats))

#### :memo: Documentation
* [#27](https://github.com/gladeai/agent-plugins/pull/27) Reconcile RFC 0003, RFC 0004, Plan-Board Stage 0 RFC, and canon docs ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.5.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#22](https://github.com/gladeai/agent-plugins/pull/22) Add worker-side workspace binding and presence TTL heartbeats ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.4.2 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#20](https://github.com/gladeai/agent-plugins/pull/20) Compact glade-board setup/status output and pin agent-delegation v0.4.2 ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins 0.2.1 (patch)
* @gladeai/agent-plugins-board 0.4.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#18](https://github.com/gladeai/agent-plugins/pull/18) Harden supervisor resilience, opt-in --align, version-checked provisioning, and 10k verdict fence closure ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.4.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#16](https://github.com/gladeai/agent-plugins/pull/16) Polish glade-board setup/status output, auto-align targets, and display usage limits ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.3.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#14](https://github.com/gladeai/agent-plugins/pull/14) Auto-run npx vercel login on not_logged_in, preserve [board] team, and format CLI errors cleanly ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.2.2 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#12](https://github.com/gladeai/agent-plugins/pull/12) Fix Windows setup: zero-admin Startup launcher and Vercel CLI config path ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-14)

* @gladeai/agent-plugins-board 0.2.1 (patch)

#### :bug: Bug Fix
* `@gladeai/agent-plugins-board`
  * [#10](https://github.com/gladeai/agent-plugins/pull/10) Support win32/arm64 in glade-board setup ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

## Release (2026-12-13)

* @gladeai/agent-plugins 0.2.0 (minor)
* @gladeai/agent-plugins-board 0.2.0 (minor)

#### :rocket: Enhancement
* `@gladeai/agent-plugins-board`
  * [#6](https://github.com/gladeai/agent-plugins/pull/6) Add one-command glade-board setup (auto-provision binary, [board] config, login service) ([@wycats](https://github.com/wycats))
  * [#5](https://github.com/gladeai/agent-plugins/pull/5) Support hosted Vercel team boards via GLADE_BOARD_TEAM ([@wycats](https://github.com/wycats))
  * [#2](https://github.com/gladeai/agent-plugins/pull/2) Harden Board delegation preflight, AHP continuation, TOML policies, and Stage 0 Plan-Board RFC ([@wycats](https://github.com/wycats))
* `@gladeai/agent-plugins`
  * [#3](https://github.com/gladeai/agent-plugins/pull/3) Add RFC 0004 multi-seat design review protocol (@gladeai/agent-plugins/panel) ([@wycats](https://github.com/wycats))

#### :memo: Documentation
* [#4](https://github.com/gladeai/agent-plugins/pull/4) Update board-mediation canon for @gladeai/agent-plugins/panel and Board CLI features ([@wycats](https://github.com/wycats))

#### :house: Internal
* `@gladeai/agent-plugins-board`, `@gladeai/agent-plugins`
  * [#9](https://github.com/gladeai/agent-plugins/pull/9) Scrub unreleased model codenames and internal mentions before 0.2.0 ([@wycats](https://github.com/wycats))
* Other
  * [#7](https://github.com/gladeai/agent-plugins/pull/7) Add root CHANGELOG.md for release-plan ([@wycats](https://github.com/wycats))

#### Committers: 1
- Yehuda Katz ([@wycats](https://github.com/wycats))

All notable changes to `@gladeai/agent-plugins` and `@gladeai/agent-plugins-board` are documented in this file.
