# CLAUDE.md — Ligo

Ligo is a league platform for esports competitions: a Discord bot, a website, a league engine
(schedules, standings, brackets) and replay-based stats. First user: LFR (French Rainbow Six Siege
league, Ligue 1 and Ligue 2; 10 and 12 teams in Season 3, and a division's size is data, never a
constant), run by the organisation **MLB Group** (MLB, not MBL). Later: other leagues (Benelux
R6, LFV Valorant, LFRL Rocket League, FRFL FACEIT mixed R6) on the same instance.

The full specification is `docs/design.md` (the design document). **Read the relevant section
before starting any task.** If this file and the design document disagree, the design document wins;
point out the conflict instead of guessing.

## How we work

The maintainer manages, designs and reviews. You write the code. The process is:

1. **Plan first.** For any task bigger than a small fix, reply with a plan before writing code:
   files to create or change, schema changes, new dependencies, tests, and open questions.
   Wait for approval.
2. **One phase, one feature at a time.** Work only on the roadmap phase or feature you were given
   (design doc section 15). Don't build ahead, don't add "while I'm here" features.
3. **Small changes.** Aim for diffs a human can read in one sitting (roughly under 400 lines,
   excluding generated migrations and fixtures). Split larger work into steps.
4. **Tests first in `packages/core`.** Write or update the tests, show them, then implement.
5. **Ask, don't invent.** League rules come from the design doc and the LFR rulebook. If a rule is
   missing or ambiguous (`docs/open-questions.md` lists the open questions), stop and ask, and add
   the question to that file. Never invent a rule. When a rule is decided, update
   `docs/rules-season-4.md` too: it is the draft of the next rulebook, in French, and says how
   Ligo enforces each rule.
6. **Finish with a check.** End every task by running `pnpm typecheck`, `pnpm lint` and `pnpm test`,
   and report the results honestly, including failures.

## Stack

- TypeScript (strict) on the current Node LTS, pnpm workspaces.
- Discord: discord.js. HTTP: Hono with server-rendered `html` templates (no JSX); htmx for forms and the
  stat grid (M-39); a small Preact island only for the replay uploader.
- Database: SQLite (WAL) with better-sqlite3 and Drizzle ORM; migrations via drizzle-kit.
- Validation: zod everywhere data crosses a boundary (HTTP input, JSON columns, parser output).
- Images: Satori + @resvg/resvg-js. Storage: Cloudflare R2 via @aws-sdk/client-s3 (presigned URLs).
- Replay parsing: each title's parser compiled to WebAssembly, run in a Web Worker in the browser
  and in a Node worker thread on the server. R6 = the maintainer's r6-dissect fork (Go → WASM).
- Tests: Vitest, fast-check for property tests.
- Deployment: Docker Compose (caddy, server, worker, litestream) on one VPS.

Do not add a dependency without saying why in the plan. Prefer the standard library and the
packages above.

## Repository layout

```
packages/core      pure league logic: round robin, standings, tie-breakers, forfeits, brackets,
                   promotion, veto, stitching, stat formulas. NO I/O.
packages/titles    one folder per title: metric schema, ruleset defaults, consistency checks,
                   replay normaliser
packages/parsers   ParserModule interface + WASM loaders (browser and Node)
packages/storage   where files live: R2, a folder on disk without R2, memory in tests
packages/uploader  the replay uploader's browser code (Preact island, parser Web Worker), bundled
                   by the server with esbuild when it starts
packages/db        Drizzle schema, migrations, query helpers
packages/render    Satori templates, fonts, resvg wrapper
apps/server        discord.js client + Hono site/API + reconciler (one process)
apps/worker        job runner: verify replays, stitch, render images
parsers/r6         r6-dissect fork (git submodule) + cmd/wasm + build script
deploy/            compose.yml, Caddyfile, litestream.yml, restore.sh
docs/design.md     the design document
patch-notes/       what teams are told of each version (French), one file per version: see "Patch notes"
docs/rules-season-4.md  the draft Season 4 rulebook (French): every decided rule and how Ligo enforces it
```

### Dependency rules (enforced in review)

- `packages/core` and `packages/titles` import nothing that does I/O: no database, no Discord,
  no fetch, no filesystem, no `Date.now()` (pass time in as a parameter).
- Apps depend on packages; packages never import apps.
- Discord commands and HTTP routes are thin adapters. Logic lives in service functions under
  `apps/server/src/services/`, which both adapters call. Never put logic in a command handler.
- Website first: the website is the main tool, the bot is quick access inside Discord. Every bot
  action also gets a website page, or the plan says why it waits (design doc section 3).
- Only `apps/server` talks to Discord.

## Commands

```
pnpm install
pnpm dev            # server with watch mode, against the staging Discord server
pnpm worker         # job worker
pnpm sandbox        # a test league on the home network, to try replays (no Discord; --new starts another)
pnpm test           # all tests
pnpm test:core      # packages/core only
pnpm typecheck
pnpm lint           # ESLint, then Prettier in check mode
pnpm format         # Prettier: rewrite files in place
pnpm db:generate    # drizzle-kit: create a migration from schema changes
pnpm db:migrate     # apply migrations to the local database
pnpm seed           # load fixture data (LFR teams, Season 3 fixtures/results)
pnpm seed:lfv       # load LFV's Season 2 once (teams, schedule, results so far), after pnpm seed
pnpm fixtures:score7    # history only: rewrites the *.score7.csv snapshots (score7 is no longer kept up to date)
pnpm assets:logos       # turn data/assets/logos into 128 px PNGs for the images (needs ImageMagick)
pnpm render:examples    # every kind of match picture, drawn from made-up matches, into design-proposals/screenshots/match-cards
pnpm discord:register   # slash commands now, on the staging guild (--global: everywhere); the server also does it at start
pnpm parsers:build      # build the R6 parser (parsers/r6) to WebAssembly in parsers/dist (Go, or its Docker image)
pnpm parsers:compare    # every replay through the WebAssembly build and the native CLI: must be identical
pnpm fixtures:replays   # download the real replays of the golden tests into fixtures/replays (about 1 GB)
```

Keep this list in sync with `package.json` when scripts change.

## Domain rules you must not get wrong

These are summaries; the design doc (sections 4, 5, 8, 9) has the details.

- **Standings are computed, never stored or hand-edited.** From matches with status `validated` or
  `forfeit`, plus `sanction` point deltas. LFR: points per win are a setting (3 in Season 3), no draws, F = rounds won,
  C = rounds lost, D = F − C, ranking by points then D, then the `unresolved_tie` setting.
- **Results count once validated.** In LFR the opponent's confirmation validates
  (`result_validation: 'opponent'`, since 14 November 2026); a disputed result waits for staff.
  Other leagues may need staff for every result (`'staff'`). A result needs a screenshot
  `evidence` row, and, where `moss.required` is on (LFR), every player's MOSS file uploaded on
  the website: only staff may validate without one, with a reason (M-47, phase 5).
- **Only staff can record a forfeit.** Forfeit score is a season setting (7–0 in LFR).
  Exclusion applies the 50% rule (design doc section 5).
- **Every staff mutation writes `audit_log` in the same transaction.**
- **Results are never hard-deleted**; use status `void`.
- **R6 players are identified by Ubisoft `profileID`, never by username.** Teams in replays are
  resolved from players' `profileID`s against lineups, never from team names.
- **R6 kill-feed order is feed order.** `timeInSeconds` is a countdown clock that resets after a
  plant; never sort events by it. Derive `elapsed_s`.
- **Handle `Death` and `PlayerLeave` events**, not only `Kill`.
- **Replays never decide a result on their own**; they add stats and cross-check the score.
  Browser-parsed JSON is untrusted until the server re-parses the raw file and it matches.
- **Stats are additive.** Store totals, sum first, divide last. Never average per-match ratios.
- **Players without stats consent** appear in rosters and results, but not on stat pages or
  leaderboards. A match's scoreboard (its page and pictures) is part of its result and shows
  every player's figures, consent or not (M-36).
- **Discord objects are found by stored ID, never by name.** All channel/role changes go through
  the reconciler.
- **Avoid set in stone rules.** Whenever possible, as long as it doesn't overly complexify the
  server, propose a way to turn a rules into multiple settings so that different league kinds
  can exist.

## Code conventions

- TypeScript `strict`, no `any` (use `unknown` + zod). No non-null assertions without a comment
  explaining why it's safe.
- Pure functions in `packages/core` take plain data and return plain data. Return a result object
  for expected failures (`{ ok: false, error }`); throw only for programmer errors.
- Timestamps are Unix milliseconds UTC in storage; display in Europe/Paris.
- IDs: integer primary keys; URL slugs for teams, players, competitions.
- Configuration that a league might change (points, tie-breakers, veto sequences, map pool,
  forfeit score, scheduling) lives in competition/season settings validated by zod, not in code.
- User-facing text goes through a message catalog (French first, English second); no hard-coded
  strings in templates or bot replies.
- Names in code are English; comments explain _why_, not _what_.

## Testing expectations

- `packages/core`: every rule has tests. Use fast-check for the round robin and the veto state
  machine. Include the edge cases listed in design doc section 14 (three-way ties, the 50% rule,
  re-host stitching cases).
- Standings must reproduce real LFR tables (Season 2 example; Season 3 matched score7 from week 5).
- `fixtures/lfr-s3-matches.csv` is the only source of truth for Season 3's matches (maintainer,
  19 November 2026): score7 is no longer kept up to date, and no test compares with it.
- R6 normaliser: golden-file tests on real replays in `fixtures/replays/` (git LFS or a download
  script; never commit large binaries directly).
- Discord and R2 are behind interfaces with in-memory fakes; unit tests never hit the network.
- Don't weaken or delete a failing test to make a change pass. Report it.

## Patch notes

`patch-notes/<version>.md` tells teams, players and league staff what changed (maintainer,
10 December 2026). When the server starts, the bot posts each version a league has not had yet in
the channel that league chose; `/patch-notes` lists them all. A version is posted once: editing
its file afterwards changes the page, never the post.

- **Every task that changes what users see adds a line**, in the same commit: a new feature, a
  change in how something works, a fix they could have noticed. Refactors, tests, docs and
  changes only the maintainer sees get none.
- **Which file:** run `git fetch` then `git ls-tree --name-only origin/main patch-notes/`. If the
  latest version is already there, it may be posted: never edit it, and start the next one
  (0.1.1 after 0.1.0). Otherwise add to it. The last number goes up by default; the maintainer
  decides the others.
- **Tone:** polite and straightforward (maintainer, 10 December 2026). Never "tu": prefer an
  impersonal sentence ("Chaque équipe peut…"), "vous" where one is needed. No familiarity, no
  enthusiasm, no attempt to sound close to the reader.
- **How:** in French, for someone who plays, not a developer. Start with `# Ligo <version>`, then
  `## Nouveautés`, `## Améliorations` and `## Corrections`, only those with something in them. One
  short line each: what they can do now, and where. Keep a version under 4000 characters: the
  bot posts it as one Discord embed (maintainer, 12 December 2026). No links (Discord adds a
  preview to each) and no names of people or teams.
- A security fix says nothing that helps anyone use the hole on a server not yet updated.

## Security

Review these areas line by line and flag anything uncertain in your summary:

- Discord OAuth callback, sessions (signed `httpOnly` `SameSite=Lax` cookies), CSRF tokens on POST.
- Permission checks happen server-side on every command, button click and route, re-reading the
  current state from the database. Discord's own visibility settings are cosmetic.
- Presigned R2 URLs: short expiry, exact key and size, PUT only, rate-limited per user and match.
- Uploaded files are untrusted: size limits, `sha256` dedupe, parsing in a worker thread with a
  memory cap and timeout.
- Never log tokens, cookies, or presigned URLs. Secrets come from environment variables only;
  never commit `.env`.
- MOSS files and other staff-only evidence are never served publicly.

## Hosting and domain: notify the maintainer

The domain is **`ligoleague.eu`** (bought on Porkbun, 18 November 2026). The server will be a
**netcup VPS**, which the maintainer gets access to soon (19 November 2026). Until it is set up,
nothing is served on the domain; development runs on localhost. Its deployment is planned
(design doc section 13): Docker Compose built on the VPS by `deploy/update.sh`, a production
Discord application separate from the staging one, the staging server first, database backups
to R2 with Litestream.

In every task, check whether the work reaches one of the triggers below. If it does, **say so
explicitly at the start of your plan**, before anything else: which trigger, why a public website
or VPS is now useful or necessary, and the cheapest option that covers it. Never assume
hosting exists, and never bury this in the middle of a plan.

Triggers:

- Discord OAuth login needs a stable public redirect URL (not localhost) for real users (phase 3).
- Teams or staff outside the maintainer's machine need to open pages, e.g. to test registration or
  the veto.
- Browser uploads to R2 need a fixed origin for CORS (phase 5).
- The bot must run 24/7, not only while the maintainer's PC is on (before Season 4, or any shadow
  run with real teams).
- The league announcement, where a public address appears on social media.

Until a trigger is reached:

- Prefer local development: localhost, the staging Discord server, a local SQLite file.
- When something must be reachable briefly, prefer a free temporary option, such as a free
  Cloudflare quick tunnel (`cloudflared tunnel --url http://localhost:3000`). Its address changes
  on every run, so it suits a test session, not a redirect URL stored in Discord.

Known cheap options to suggest:

- Domain: `ligoleague.eu` is owned; use it (or a subdomain) for anything public. `ligo.gg` later
  if the league grows.
- Server: the netcup VPS (maintainer, 19 November 2026; design doc section 13).

When no trigger applies, one line in the plan is enough: "Hosting: nothing needed for this task."

## After phase 3: the look

Once phase 3 is done, the work puts everything together into a complete-looking website based
on `design-proposals/` (proposal E, the merged one), and makes the images the bot posts in
Discord or for social media look like the website (maintainer, 19 November 2026). The images page
(`manual` mode) and the `/embed/...` widgets for other websites come with it (M-43).

**Tell the maintainer** as soon as Ligo has enough features to build the website's appearance
from the proposals: say so explicitly at the end of the task where that becomes true, with what
the proposals cover that exists and what does not yet.

## Don't

- **Never delete, reset or recreate a database (the local `data/ligo.db`, staging or
  production) without asking the maintainer first, every time.** This holds even when a reset
  looks like the simplest fix; propose it and wait for an explicit yes. A past permission does
  not carry over.
- Don't change the database schema without a migration and a note in the plan.
- Don't redraw a published week under way; schedule changes are audited match edits. Only a
  late team's draft may reroll the weeks nothing has started in (M-68).
- Don't add features from later roadmap phases.
- Don't introduce a SPA framework, an ORM other than Drizzle, Redis, or Postgres without approval.
- Don't call external APIs (Riot, FACEIT, ballchasing) unless the task is about that integration.
- Don't touch `parsers/r6` (the fork) unless the task says so.
- Don't guess league rules. Ask.

## When you finish a task

Reply with:

1. What changed (files, schema, behaviour), in a few lines.
2. Test, typecheck and lint results.
3. Anything you're unsure about, especially security or league rules.
4. What's left for the phase, if anything.
