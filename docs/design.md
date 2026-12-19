# LFR League Platform — Design Document

Nov 12, 2026 · @Higginson Julien

## 1. Scope and glossary

The platform runs LFR's competitions end to end: schedule, Discord match channels, results, standings, stat pages and images. It replaces score7. Replays add detailed stats wherever a parser exists (R6, Rocket League on PC); everything else uses manual entry.

**What Ligo is, and is not** (maintainer, 14 November 2026)

Ligo is the operating system of a league, and a tool that helps teams get the data they find useful out of their own matches. It is league first: seasons, divisions, promotion and relegation, rosters and the mercato, sanctions, staff validation, the weekly work in each league's Discord. Tournaments and cups come second, as a stage inside a league's season (the Coupe de France), not as a product of their own.

| Ligo is                                                                                         | Ligo is not                                                                       |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| The tool that runs a league's season, end to end, with its own rules as settings                | A hub of open tournaments for anyone, with entry fees                             |
| Discord-native: the bot works inside each league's own server                                   | A pro-scene database (schedules, world rankings, pro leaderboards)                |
| Several titles for one group of leagues (R6, Valorant, Rocket League, mixed-team FRFL)          | A copy of a feature that a free tool already does well for one title              |
| Team improvement measured against the team's own division, from scrims and official matches   | A heavy desktop client: the companion app (section 19) is a light tray app that only reads the files the game writes |
| Free, non-profit, readable by anyone in their own language: French and English today, then Dutch, German and Luxembourgish for the Benelux leagues, and in the long run every European language | A business that takes a cut of what teams pay                                     |

**Before adding a feature,** check that it helps run a league or helps a team learn from its own data. A feature that mostly serves open tournaments, the pro scene or players outside any league is out of scope, unless a partnered league needs it to run its season.

**Other platforms** (November 2026; strave.gg refuses automated reads, so this comes from search results and the maintainer's visit)

| Platform                            | What it does                                                                                                                                                                                                                                                                                       | What it means for Ligo                                                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [Strave](https://strave.gg/about)   | R6 only, English, EMEA. Open tournaments (registration, multi-stage brackets, check-in, live scoring, map ban), a pro-scene database with replay stats, player stat pages, a Windows client that syncs match data, a 2D replay viewer, a public API. Organisation plans from €0 to €25 a month; takes 15%, 10% or 6% of the entry fees it collects ([pricing](https://strave.gg/pricing)). Benelux Siege Hub runs its cups there. Most LFR teams already play other tournaments on it, and the Rainbow Class System (RCS) ranks teams from it. The Master Six League runs on it behind its own website. **Strave's answers (7 December 2026) and its OpenAPI document (Strave Public API 2.0.0, read 8 December 2026):** every match belongs to a Strave event between Strave teams; an organiser's application (OAuth 2, client credentials) can create events and stages (round robin, single or double elimination, Swiss, best-of), schedule matches, report, accept and dispute map results, add point adjustments, change lineups, and read matches, standings, rich stats (per round and player, rating, KOST) and teams' RCS classes; signed webhooks and a live-score SSE stream; stats of others' events need the Professional plan. Since 9 December 2026 the API also runs the veto, sets results, closes disputes, reads who sent their MOSS file and approves roster changes; MOSS files, raw replays, LFR's forfeit scores, exclusions and promotion are not in it. API documentation at [strave.gg/docs/api](https://strave.gg/docs/api). | Do not compete on open tournaments, pro stats or the R6 replay viewer. No promotion and relegation across seasons, exclusion rules, cross-game league or Discord server run by the league found; that is Ligo's ground. **Decided (maintainer, 10 December 2026; M-63):** an R6 league plays its matches on Ligo, Season 4 included. Strave is optional, at most a source of stats later. |
| [r6tv](https://r6tv.online/about)   | A free 2D R6 replay viewer: upload a `.rec` file and watch it from above; also a library of pro rounds                                                                                                                                                                                              | An R6 replay viewer in Ligo is not worth building or charging for; link to r6tv instead                                   |
| score7                              | LFR's current tool for fixtures and standings                                                                                                                                                                                                                                                      | What Ligo replaces first (phase 1)                                                                                         |

**In scope, in priority order**

1. LFR (R6) results and standings: Ligue 1 and Ligue 2 (10 and 12 teams in Season 3, round robin, BO1), the regional National leagues (BO3), promotion, relegation and barrages, and the Coupe de France knockout cup.
2. A Discord bot in each league's own server: slash commands, match channels, reminders, standings and stat images.
3. Website: public standings, fixtures, brackets and stats; Discord login; team registration with rules acceptance; mercato; replay, MOSS and screenshot uploads; manual stat entry; staff validation and sanctions.
4. R6 replays parsed in the player's browser (WebAssembly), producing per-round stats, with the same parser on the server for verification.
5. The group's other leagues: LFV (Valorant), LFRL (Rocket League) and FRFL (FACEIT mixed-team R6), with manual stats wherever no replay route exists.
6. Team development tools, R6 first: a private practice book for scrims and friendlies, a playbook, team reports, scouting, a recruitment board, external results, a team level and awards (section 17).
7. Other organisations, much later.

**Out of scope for v1:** public self-service signup for other leagues, reading the running game's memory or network (the companion app of section 19 only reads the files the game writes, and comes in phase 11), mobile apps, fantasy or betting features, and the Valorant API before Riot grants a production key. A paid tier for organisers is an idea for later (section 18).

**Glossary**

| Term           | Meaning                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Org            | The group running the leagues (LFR, LFV, LFRL, FRFL); the tenant every record belongs to                                        |
| Title          | The video game: `r6`, `valorant`, `rocket_league`; `lol` and `cs` are reserved for later                                        |
| Competition    | One league in one title (LFR, LFV, LFRL, FRFL) with its own rules and its own Discord server                                    |
| Season         | A time-boxed edition of a competition (LFR Season 3 started 19 October 2026)                                                    |
| Division       | A tier or region inside a season: Ligue 1, Ligue 2, a National region                                                           |
| Slot           | The rulebook's SLOT: a team's sporting and administrative place in a division; it can be transferred with staff approval        |
| Stage          | A phase with one format: round robin, National playoffs, barrage, Coupe de France                                               |
| Barrage        | A play-off between a higher-tier and a lower-tier team for a place in the higher tier                                           |
| Match          | A fixture between two lineups                                                                                                   |
| Game           | One map (R6, Valorant) or one game of a series (Rocket League) inside a match                                                   |
| Lineup         | The players who played for one side of one match; linked to a team in team leagues, standalone in mixed leagues                 |
| Segment        | The replays of one lobby, identified by r6-dissect's `matchID`; a re-hosted map has several                                     |
| Round facts    | Per-player, per-round stats derived from R6 replays                                                                             |
| Stitch plan    | The mapping from segment rounds to a game's official round list                                                                 |
| MOSS           | Anti-cheat capture file each team must submit for every match                                                                   |
| Mercato        | A transfer window; the only time rosters may change                                                                             |
| Practice match | A scrim, friendly or cross-league match a team records for itself; private to that team and outside every standing (section 17) |
| Workspace      | A team's private pages: practice book, playbook and team report                                                                 |
| Strat          | A named plan in a team's playbook, tagged on rounds to get its win rate                                                         |

## 2. Constraints and verified facts

Five facts drive most decisions: replays are far too large for Discord, team names inside replays are unreliable, usernames change, the budget is about €5–10 a month, and non-R6 titles need manual stats.

| Fact                    | Value                                                                                                                                                                                                                                                                                               | Consequence                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| R6 round file size      | 6.4–14.4 MB per `.rec` (measured on r6-dissect's test replays); zip saves about 5%                                                                                                                                                                                                                  | A 12-round map is about 100–170 MB. Parse in the browser; upload raw files in the background, straight to object storage |
| R6 local replay storage | The game deletes replays in its folder when they exceed 12 ([source](https://rainbowsix.fandom.com/wiki/File:Match_Replay_Overview_-_6News_-_Rainbow_Six_Siege))                                                                                                                                    | Upload right after the match; never rely on asking for a file weeks later                                                |
| Discord upload limit    | 20 MB per file for free accounts since August 2026; 50 MB at Boost Level 2, 100 MB at Level 3 ([source](https://neowin.net/news/discord-raises-file-size-upload-limit-for-its-non-subscribers/))                                                                                                    | Discord carries links, screenshots and images, never replays                                                             |
| Parsed replay size      | 6–8 KB of JSON per round                                                                                                                                                                                                                                                                            | Keep parsed data forever                                                                                                 |
| Team names in replays   | Typed by the lobby host in custom games (test replay: "JAY" vs "GOHLY"); "YOUR TEAM" / "OPPONENTS" in ranked                                                                                                                                                                                        | Identify teams from players' `profileID`s against lineups, never from names                                              |
| R6 player identity      | `profileID` (Ubisoft account UUID) is in every round header; usernames change                                                                                                                                                                                                                       | Key R6 players by `profileID`                                                                                            |
| Kill-feed clock         | `timeInSeconds` is the in-game clock counting down (feed order 154, 122, 121, 110…); it switches to the defuser countdown after a plant                                                                                                                                                             | Order events by feed position, never by clock value; derive an elapsed time                                              |
| Re-hosts                | A new lobby gets a new `matchID` and folder; round numbers and in-lobby score restart; team indices can swap. The rulebook keeps the score from before the restart                                                                                                                                  | A stitching step rebuilds each map's round list (section 8)                                                              |
| Browser parsing         | Client-side output can be forged                                                                                                                                                                                                                                                                    | Results stay screenshot-backed and staff-validated; raw files are re-parsed on the server (section 8)                    |
| Discord modals          | At most 5 inputs per modal                                                                                                                                                                                                                                                                          | Registration, mercato forms and stat sheets live on the website                                                          |
| Discord channels        | 500 per server, 50 per category                                                                                                                                                                                                                                                                     | One category per week; archive and delete at season end                                                                  |
| Discord servers         | One per league: LFR, LFV, FRFL, LFRL                                                                                                                                                                                                                                                                | One bot instance; each server maps to one competition                                                                    |
| Budget                  | About €5–10 per month                                                                                                                                                                                                                                                                               | One small VPS plus Cloudflare R2 (section 13)                                                                            |
| Valorant replays        | Added in patch 11.06; they expire when the game updates ([Riot](https://support.riotgames.com/ms-my/valorant/gameplay/replays-faq-pro-tips)); custom-game coverage is reported as missing as of November 2026 ([source](https://insights.gg/blog/valorant-replay-system-how-to-watch-save-replays)) | Valorant stats stay manual for league matches                                                                            |
| Valorant API            | Personal and development keys get no VALORANT access; a production key is required ([source](https://www.riotgames.com/en/DevRel/valorant-api-launch))                                                                                                                                              | Apply later with a tournament use case                                                                                   |
| Rocket League replays   | PC only; consoles give no access to replay files ([source](https://ballchasing.com/doc/faq))                                                                                                                                                                                                        | Browser parsing for PC players, manual entry otherwise                                                                   |
| Overwolf game events (R6) | Match start and end, map, `match_id`, score per round, round and match outcome, and a 10-player roster with a `player_id` UUID, team and operator; `CUSTOM` is a playlist value, but nothing says the events fire in custom games ([source](https://dev.overwolf.com/ow-native/live-game-data-gep/supported-games/rainbow-six-siege)) | Enough for a companion app to report a result: teams resolved from `player_id` against lineups, as with replays. To test in a real custom game first; the `player_id` may be the Ubisoft `profileID`, unverified |
| Overwolf game events (Valorant, Rocket League) | Valorant: score, outcome, roster and scoreboard, but "match_end does not work on custom matches" ([source](https://dev.overwolf.com/ow-native/live-game-data-gep/supported-games/valorant)). Rocket League: score, goals, saves, shots, MVP per player, a `Private` match type ([source](https://dev.overwolf.com/ow-native/live-game-data-gep/supported-games/rocket-league)) | Valorant also needs Riot's approval, a production key and player opt-in, so it waits like the Riot API; Rocket League looks usable, custom games untested |
| Overwolf rules          | Windows only. Apps are listed only in Overwolf's app store, after Overwolf approves the idea. Native apps need no code-signing certificate of their own. Since 1 November 2026 every app must carry Overwolf ads or Tebex subscriptions (Overwolf keeps 30% of ads, 15% of subscriptions) ([source](https://dev.overwolf.com/ow-native/monetization/overview)). Ubisoft's rules limit what an app shows about a player's profile ([source](https://dev.overwolf.com/ow-native/guides/game-compliance/rainbow-6-siege)) | A companion app (section 1, out of scope) cannot be free of ads or subscriptions; that clashes with "free, non-profit" and needs a decision before it is built. Client data can be forged, so a result from the app is still confirmed by the opponent and validated by staff |

## 3. Architecture

One TypeScript server process runs the bot, the website and the league engine. A separate worker process verifies replays and renders images. SQLite holds all state; Cloudflare R2 holds raw replays and database backups.

&#91;embedded content: system architecture · 2 processes, 1 database, R2\]

The server is the only process that talks to Discord. The worker and the server share the SQLite database, and the job table is the only interface between them. The companion app (section 19, phase 11) runs on players' PCs and is one more client of the server's API, like the browser: it never reaches the database, R2 or Discord except through the server.

**Processes**

- **server**: the discord.js gateway client (one bot in every league's Discord server), the Hono HTTP server (pages, JSON API, upload signing, Discord OAuth), the league engine and the image renderer. It is the only process that talks to Discord.
- **worker**: polls the `job` table; re-parses raw replay files with the same WebAssembly parsers the browser used, to verify submitted JSON; stitches games; renders images. It is separate so a slow or crashing parse never stalls the bot.
- **caddy**: TLS and reverse proxy in front of the server.
- **litestream**: streams the SQLite write-ahead log to R2 continuously.

Replays are parsed in the uploader's browser by WebAssembly builds of each title's parser. The browser sends compact JSON to the server and uploads the raw files straight to R2 with presigned URLs, so the VPS never receives the 100–170 MB per map.

**Stack**

| Concern               | Choice                                                                                                    | Why                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Language and runtime  | TypeScript on the current Node LTS                                                                        | Best Discord library, Satori is JavaScript-only, one language for bot, web, engine and stats |
| Discord               | discord.js                                                                                                | Most complete coverage of slash commands, buttons, modals, permissions                       |
| HTTP                  | Hono with server-rendered `html` tagged templates (M-07: Node runs TypeScript directly, without JSX)      | Small, fast, one process with the bot                                                        |
| Browser interactivity | htmx for forms and the stat grid (with a small paste script); a small Preact island for the replay uploader | No SPA framework to maintain                                                                 |
| Replay parsing        | Each title's parser compiled to WebAssembly, run in a Web Worker in the browser and in Node on the server | One parser build, two places; no native binaries on the server                               |
| Database              | SQLite in WAL mode, better-sqlite3, Drizzle ORM and drizzle-kit migrations                                | Zero-ops, fast, typed schema                                                                 |
| Validation            | zod                                                                                                       | One schema for API input, JSON columns, parser output and stat sheets                        |
| Images                | Satori (layout to SVG) and @resvg/resvg-js (SVG to PNG)                                                   | No headless browser; runs on x86 and ARM                                                     |
| Object storage        | Cloudflare R2 through @aws-sdk/client-s3 and its presigner                                                | S3-compatible, 10 GB free, no egress fees                                                    |
| Ratings (mixed mode)  | openskill                                                                                                 | Team-aware rating without TrueSkill licensing questions                                      |
| Tests                 | Vitest and fast-check                                                                                     | Unit and property tests                                                                      |
| Monorepo              | pnpm workspaces                                                                                           | Shared packages without publishing                                                           |
| Deployment            | Docker Compose                                                                                            | The same file runs on any VPS                                                                |

**Repository layout**

```
lfr-league/
  packages/
    core/        pure TS: round robin, standings, tie-breakers, brackets, forfeits, promotion, stitching (no I/O)
    titles/      one folder per title: metric schema, ruleset defaults, consistency checks, replay normalizer
    parsers/     ParserModule interface + loaders for the WASM builds (browser Web Worker and Node)
    db/          Drizzle schema, migrations, query helpers
    render/      Satori templates, fonts, resvg wrapper
  apps/
    server/      discord.js client + Hono site/API + reconciler, one entry point
    worker/      job runner: verify replays, stitch, render
  parsers/
    r6/          your r6-dissect fork (git submodule) + cmd/wasm entry point + build script
    rocket-league/  boxcars or subtr-actor WASM build (later)
  deploy/        compose.yml, Caddyfile, litestream.yml, restore.sh
```

**Dependency rules**

- `packages/core` and `packages/titles` import nothing with I/O. Every rule of the league is testable without a database or Discord.
- Apps depend on packages, never the reverse.
- Bot commands and website routes call the same service functions in `apps/server/services/`. No logic lives in a command handler.

**Website first, the bot mostly a getter** (maintainer, 16 November 2026; replaces the rule of 13 November)

- The website is where everything is done: every action has a page, with room for more fields, uploads, replays and explanations. Discord is not an ergonomic place to manage a league.
- The bot is quick access inside Discord. It does five things:
  - **Notifies:** match times, reminders, results reported, validated or refused, staff queue posts, mercato moves, exclusions. Each post links to its page.
  - **Answers its own notifications in one click:** accept or decline a time, confirm or contest a result, staff validate or refuse a report or a team request (a refusal asks its reason in a modal).
  - **Reports a result** from the voice call right after the match: `/match report` with the score and the screenshot, answered with the link to the match page.
  - **Runs the Discord server:** match channels, roles, permissions, the reconciler, the league's channels (`/league channel`) and the league side of moderation. Actions that change Discord itself stay commands.
  - **Gets:** lookups that render an image (`/standings`, later `/stats`, `/leaderboard`) or a short answer, with the page's link added under it, written so Discord shows no embed for it.
- Everything else is on the website only, with no command: team officials and requests, proposing a time, the veto, the captain for one match, staff result entry, forfeits, sanctions, exclusions and match times, registration, the mercato, uploads and the stat grid. A command has to make sense in Discord and be a simple, quick action; changing a team's officials is not one.
- A new feature gets a page, and a Discord notification when people need to know. It gets a command only when it is a getter, changes Discord itself, or answers a notification.
- Bot commands and pages still call the same services. The commands built before this rule that it drops are deleted, not turned into links, to keep the command list short (phase 3f).

## 4. Domain model and database schema

Everything hangs off org → competition → season → division → stage → match → game. Matches are played between lineups, stats are one narrow table for every title, and R6 replay detail lives in its own tables attached to a game.

**Conventions**

- Primary keys are `INTEGER` autoincrement; teams, players and competitions also get a URL `slug`.
- Timestamps are `INTEGER` Unix milliseconds in UTC; display in Europe/Paris. Calendar dates (`starts_on`, `ends_on`) are `TEXT` `YYYY-MM-DD`.
- Discord IDs are `TEXT`: snowflakes exceed JavaScript's safe integers.
- `*_json` columns are `TEXT` validated by a zod schema on every read and write.
- Top-level entities carry `org_id`; children reach it through their parent.
- Results are never hard-deleted: a match or game gets `status = 'void'`.

**Clubs and rosters** (maintainer, 14 November 2026)

A team is a club, the team's organisation, with one or more rosters: Not Scam has Katsuki and Valkyr, W Mates has W Mates and Spectrum. A roster is what plays: it holds a slot in a division, plays the matches and has a line in the standings. Season 3 already has clubs with two rosters: Greed in Ligue 1 (Greed Esport and GREED Academy), Nova in Ligue 2 (Nova 1 and Nova 2), and W Mates in both leagues. Each roster has its own name and tag; the club's logo and colours are the default, and a roster may have its own (Nova 2's colours differ). In Ligo "organisation" (`org`) already names the group that runs the leagues, such as MLB Group, so a team's organisation is called a **club** in the code and these documents. The club holds the city, legal status, socials, team Discord and the default logo and colours; a roster has its own name and tag, may have its own logo and colours, and is shown under its own name. A club belongs to the group and may have rosters in several titles: a main roster and an academy per game is common (M-21). Several rosters of one club may play in the same division, with a limit as a setting; moves of players between a club's rosters are settings of the mercato (section 7, M-22), and loans of an academy player for some matches come later. In a match between two rosters of one club, club officials act for neither side: each roster's own officials and captain do.

**Players across games** (maintainer, 16 November 2026)

A player is one person on Ligo, whatever they play: one Discord account, one `player`, one `game_account` per title. The same player may be on an R6 roster in the LFR and a Valorant roster in the LFV; each roster belongs to one title, and a club holds one roster per title (or more). The player page shows the person once and each game in its own tab (section 7), and each game's stats come from that title's metric schema (sections 9 and 12).

**Ranks by queue** (maintainer, 16 November 2026). A title declares its ranked queues (section 12): R6 has Solo/Duo and Flex from Season 4, League of Legends the same two, Rocket League one per playlist, Valorant one. A player fills any of them on `/me`, all optional, and picks the one their profile and recruitment listings show. Ranks stay self-declared; Ligo looks none up (M-28). At registration the shown rank is copied onto the season's `roster_entry`, so a league keeps the rank a player registered with. Which queue a league reads, if any, is a league setting (O-34). This replaces `game_account.rank` and `rank_at_registration` of schema v1, already built in phase 3: `game_account.ranks_json` (`{ queue: rank }`, zod-checked against the title's queues), `shown_queue`, and `roster_entry.rank_at_registration`; a migration when the work is planned.

**Who acts, by level** (maintainer, 14 November 2026)

- **Teams, two levels:** roster officials act for one roster; club officials act for every roster of their club and manage the club itself.
- **Leagues, three levels:** tier (division) staff, competition staff, and group staff (the whole `org`, for example MLB Group with LFR, LFV and LFRL). Each level can do what the levels below it can. Competition staff hold the staff role of the competition's Discord server. Group staff is the organisation's **owner**: the Ligo account that created it, stored in Ligo as its Discord user ID (`org.owner_discord_user_id`), not read from Discord, since an organisation spans several servers (maintainer, 19 November 2026; M-20). Tier staff come with phase 4: a division's staff role is an existing role of the competition's server that staff pick on the division's admin page (`division.staff_role_id`, optional); its holders act for that division's matches, results, forfeits, times, sanctions and team requests, and competition staff keep the competition's settings, seasons, registrations and mercato windows (maintainer, 20 November 2026; M-05).

**Schema v1**

```
-- tenancy, people, teams
org            id, name, slug, locale, settings_json
league_guild   guild_id PK, org_id, competition_id, staff_role_id, alerts_channel_id NULL,
               results_channel_id NULL, mercato_channel_id NULL, patch_notes_channel_id NULL
patch_note_post competition_id, version, channel_id, message_id NULL, posted_at,
               PRIMARY KEY (competition_id, version)  -- the patch notes a league has had (0047)
player         id, org_id, slug, display_name, discord_user_id UNIQUE NULL, nationality NULL,
               stats_consent_at NULL, created_at
game_account   id, player_id, title, external_id, display_name, rank_at_registration NULL, verified,
               UNIQUE(title, external_id)
               -- r6: profileID UUID; valorant: Riot ID; rocket_league: platform:id
club           id, org_id, name, slug, city NULL, legal_status NULL, colors_json, logo_key NULL,
               socials_json, discord_url NULL                          -- phase 3d, M-21
team           id, org_id, club_id, title, name, tag, slug, colors_json NULL, logo_key NULL,
               can_stream, stream_url NULL, description NULL, socials_json, renamed_at NULL,
               discord_role_id NULL, UNIQUE(org_id, title, tag)
               -- a roster; colours and logo NULL fall back to the club's (phase 3d)
               -- stream_url, description, renamed_at: its settings page (M-54, migration 0043);
               -- socials_json: its own accounts, before its club's (migration 0046)
slug_alias     id, org_id, entity ('team'|'club'), entity_id, slug, until,
               UNIQUE(org_id, entity, slug)
               -- a renamed team's or club's old slug, redirecting for 30 days or until another
               -- team or club takes it (M-54)
club_staff     club_id, player_id, role ('owner'|'manager'), since, until NULL   -- phase 3d
team_staff     team_id, player_id, role ('owner'|'manager'|'coach'), since, until NULL
               -- 1 owner; managers and coaches up to ruleset.team_roles (3 and 1)
               -- since 0011 the owner is in club_staff; 'owner' rows left here are history
org_ban        id, org_id, player_id NULL, external_account NULL, reason, decided_by, at
               -- cheat list shared by every league of the group
accreditation  id, competition_id, player_id, kind ('commentator'), granted_by, granted_at, revoked_at NULL
               -- per competition; one active accreditation per player and kind

-- rules, and what teams ask of the league
rules_version  id, competition_id, version, markdown, voted_at NULL, effective_from, published_by, published_at
               (never edited: a change is a new version; the one in force is the latest whose effective_from has passed)
request        id, competition_id, season_id NULL, team_id NULL, kind, payload_json,
               approval ('auto'|'staff'), status ('pending'|'approved'|'rejected'|'withdrawn'),
               note NULL, requested_by, requested_at, decided_by NULL, decided_at NULL,
               reason NULL, reminded_at NULL
               -- kinds: team_owner, team_member_add, team_member_remove (phase 2); registration,
               -- roster_move, slot_transfer, team details (phase 3, replacing their own tables)

-- competition structure
competition    id, org_id, title, name, slug, participant_mode ('team'|'mixed'),
               ruleset_json, points_json, tiebreak_json, scheduling_json, stat_schema_version, theme_json
season         id, competition_id, name, starts_on, ends_on, settings_json, status ('registration'|'active'|'cup'|'closed')
division       id, season_id, name, kind ('league'|'regional'), level, region NULL, category_prefix,
               results_channel_id NULL, staff_role_id NULL   -- staff_role_id: phase 4, M-05
slot           id, division_id, team_id, status ('active'|'frozen'|'withdrawn'|'excluded'),
               forfeits, excluded_at NULL
reserved_place id, season_id, division_id, team_id, from_slot_id NULL, outcome, status ('reserved'|'taken'|'released'),
               slot_id NULL, released_reason NULL, created_at
               -- phase 6 (O-43, 0050): a returning team's place in the new season, its slot once registered
roster_entry   id, season_id, team_id, player_id, role ('player'|'sub'), captain, valid_from, valid_to NULL
               -- phase 3: the coach moved to team_staff; one captain, a player
mercato_window id, season_id, opens_at, closes_at, max_moves_per_team NULL, lock_hours,
               created_by, created_at, closed_early_at NULL
stage          id, season_id, division_id NULL, ord,
               kind ('round_robin'|'single_elim'|'double_elim'|'barrage'|'ladder'),
               config_json, status ('draft'|'published'|'closed')
               -- round robin config_json: seed, legs (1|2), weeks_off (play weeks skip them; M-45),
               -- opened_weeks (play weeks whose channels staff opened early, phase 4)
stage_entry    id, stage_id, slot_id NULL, player_id NULL, seed   -- match_slot.source_ref points at id

-- matches and results
match          id, stage_id, week NULL, bracket_node NULL, best_of, host_side NULL, side_chooser NULL, ot_side_chooser NULL,
               status ('scheduled'|'reported'|'confirmed'|'disputed'|'validated'|'forfeit'|'void'),
               window_start, window_end, scheduled_at NULL, auto_scheduled, channel_id NULL,
               reported_by NULL, confirmed_by NULL, validated_by NULL, validated_at NULL,
               veto_json NULL, veto_started_at NULL, veto_channel_id NULL, veto_message_id NULL,
               control_message_id NULL
               -- channel_id and control_message_id: the match channel's pinned control message
               -- (phase 4, migration 0030); posted again when the channel is made anew.
               -- validated_at: when the result counted, an annulment included (the archive's clock)
               -- moss_held_at, moss_held_by, moss_hold_reason NULL: staff hold the match's MOSS files
               -- during an investigation (M-47; migration 0033)
match_slot     match_id, side ('a'|'b'), source_kind ('entry'|'seed'|'winner_of'|'loser_of'), source_ref
lineup         id, match_id, side ('a'|'b'), team_id NULL
lineup_member  lineup_id, player_id, role ('starter'|'sub')
match_captain  match_id, side ('a'|'b'), player_id, named_by, named_at   -- the captain for one match (O-30b); one per side
veto_step      match_id, seq, side NULL ('a'|'b'; NULL for the decider), action ('ban'|'pick'|'decider'|'side'|'ot_side'),
               map NULL, start_side NULL, game_n NULL, at, by_player_id NULL, timed_out
game           id, match_id, n, map NULL, bans_json, score_a, score_b, overtime, forfeit_side NULL ('a'|'b'|'both'),
               status ('pending'|'final'|'void'), stats_source ('none'|'manual'|'replay'|'api'),
               stitch_status ('none'|'auto'|'needs_review'|'staff'), stitch_checks_json NULL
               -- which team called each re-host is on its lobby (replay_segment.rehost_called_by, O-14);
               -- rehosts_a and rehosts_b were dropped (migration 0033)
broadcast      id, competition_id UNIQUE, match_id NULL, settings_json, live_json, created_at, updated_at
               -- one per competition; the on-air match and live score are separate from the official result
broadcast_link id, competition_id, player_id, nonce, created_at, revoked_at NULL
               -- an OBS address is derived from its ID and nonce, never stored; active only while its owner is league staff
evidence       id, match_id, game_id NULL, kind ('score_screenshot'|'moss'|'vod_link'|'other'),
               object_key NULL, url NULL, uploaded_by, player_id NULL (a MOSS file's player),
               moss_side NULL, moss_slot NULL (a slot's MOSS file instead: kind moss needs a player
               or both), sha256 NULL (a slot file's, to refuse the same file twice; 0042),
               deleted_at NULL (stored file deleted, row kept), visibility
               ('staff'|'teams'|'public'), at
dispute        id, match_id, evidence_id, reason, details NULL, raised_by, at, resolution NULL
               ('validated'|'rejected'|'voided'|'result_entered'|'forfeit'), resolved_by NULL,
               resolved_at NULL
sanction       id, season_id, target_kind ('slot'|'team'|'player'|'staff'), target_id,
               kind ('warning'|'admin_defeat'|'points'|'forfeit'|'suspension'|'exclusion'|'slot_freeze'
                     |'slot_withdrawal'|'accreditation_removal'|'league_ban'),
               points_delta NULL, match_id NULL, starts_at, ends_at NULL, reason, decided_by

-- stats, level 1 (every title)
stat           game_id, player_id, metric, value REAL, source ('manual'|'replay'|'api'),
               entered_by NULL, verified, PRIMARY KEY (game_id, player_id, metric)

-- replays (title-agnostic envelope) and R6 detail (level 2)
-- (migration 0033, 5-5)
replay_file    id, match_id, uploader_player_id, title, file_name, size, sha256 UNIQUE,
               lobby_id, unit_number, recorded_side NULL ('a'|'b'), parser_version, parsed_json,
               raw_status ('none'|'uploading'|'stored'|'deleted'), raw_key NULL (set once stored),
               verified ('unverified'|'verified'|'mismatch'), created_at
replay_segment id, match_id, game_id NULL, lobby_id, started_at, team_map_json NULL,
               rehost_called_by NULL ('a'|'b'), status ('ok'|'unassigned'|'ignored'),
               issue NULL ('unknown_map'|'ambiguous_map'|'teams_unresolved'|'teams_differ'),
               UNIQUE(match_id, lobby_id); 'ok' exactly when in a game with its team map
segment_round  segment_id, local_n, canonical_file_id, complete, winner_idx NULL, win_condition NULL,
               attacker_idx, site NULL, planted (from the win condition, M-50), pov_count,
               PRIMARY KEY (segment_id, local_n)
round_player   segment_id, local_n, idx (the player's place in the canonical unit), account NULL,
               player_id NULL, name, side_idx, operator, operator_swaps_json NULL, kills, died, assists,
               headshots, opening_kill, opening_death, trade_kills, traded, survived, left, kost,
               clutch_vs, clutch_won, PRIMARY KEY (segment_id, local_n, idx)
               -- operator is the one played at round end; operator_swaps_json lists the swaps
               -- (maintainer, 16 November 2026); plant and defuse wait for M-50
kill_event     segment_id, local_n, seq, kind ('kill'|'death'|'leave'), elapsed_s NULL, actor_idx NULL,
               target_idx NULL, headshot, team_kill, trade, PRIMARY KEY (segment_id, local_n, seq)
game_round     id, game_id, n NULL (1, 2, … when counted), kind ('replay'|'awarded'|'void'),
               segment_id NULL, local_n NULL, winner_side NULL, reason NULL, decided_by NULL

-- mixed-team mode (FRFL)
player_rating  competition_id, player_id, mu, sigma, games

-- operations
job            id, kind ('verify_replay'|'stitch_game'|'render_images'|'reparse_game'), payload_json,
               status ('queued'|'running'|'done'|'failed'), attempts, run_after, locked_until NULL,
               last_error NULL, created_at, finished_at NULL (migration 0033),
               alerted_at NULL (staff told of its failure, migration 0034)
audit_log      id, actor_player_id NULL, actor_kind ('user'|'bot'|'system'), action, entity, entity_id,
               before_json NULL, after_json NULL, at
queue_post     id, entity ('request'|'match'|'dispute'), entity_id, channel_id, message_id, posted_at
               -- the bot's posts in the staff queue, to mark them handled from Discord or the website
discord_object guild_id, kind ('team_role'|'week_category'|'archive_category'|'match_channel'),
               key, discord_id, created_by_ligo, created_at, UNIQUE(guild_id, kind, key)
               -- every role, category and channel the reconciler manages, found by its stored ID;
               -- created_by_ligo is false for a role staff linked (M-46): Ligo never deletes those;
               -- name_managed: a linked role whose name Ligo took over at a rename (M-54);
               -- MOSS kinds were dropped (M-47, migration 0031)
               -- (phase 4)
match_transcript id, guild_id, match_id, channel_id, storage_key, message_count, saved_at,
               UNIQUE(guild_id, match_id)
               -- a match channel saved at season end; the reconciler deletes a channel only once
               -- its row exists (phase 4)
image_cache    key PK, object_key, created_at
```

**Invariants**

- Standings are never stored. They are computed from `validated` and `forfeit` matches plus `sanction` point deltas, then cached by a version counter.
- `game.score_a` and `score_b` are the official score. For replay games they equal the count of `game_round` winners per side.
- In LFR a result counts as soon as the opponent confirms it: both teams agree it is right, so staff are not needed (maintainer, 14 November 2026; the Season 3 rulebook had the administration validate). A disputed result waits for staff. `ruleset_json.result_validation` is `'opponent'` in LFR; a league that wants staff to validate every result sets `'staff'`. When the confirmation validates, the report's post in the staff queue is marked as needing nothing.
- **MOSS before validation** (maintainer, 20 November 2026; M-47; phase 5). When `ruleset_json.moss.required` is on (LFR; off by default), a result cannot be validated until every player who played the match (from its lineup, substitutes who came in included) has a MOSS file on the website (`evidence` kind `moss`). Who played is a setting, `moss.players_from` (maintainer, 24 November 2026): `lineup` by default, the players each team announced for the match on its page (its roster's starters until it names others, until the result is reported; staff at any time, among everyone the roster had this season, M-64); or `replays`, only where replays are required (LFR), the players each side's recordings show by Ubisoft profile ID, normally 5 per team plus a substitute who came in. Only they may send a MOSS file, a zip, so nobody else uploads a stand-in. A side with fewer than 5 such players cannot be checked yet, and the result waits. The opponent's confirmation then waits for the last file: the match stays `confirmed`, and Ligo validates it by itself when the last file arrives (5-10); the teams can never validate without them. League staff may validate anyway with a written reason (a file lost in a crash), audited, and sanction the team apart. A forfeit needs none. A season may take the files in slots instead, `season.settings_json.moss_files` (`players` by default, or `slots`; maintainer, 2 December 2026, for Season 3 and its cup, whose players are mostly not on Ligo): each side owes 5 files tied to no one, one per numbered slot, sent by its officials, its captain or staff on the replays page; the lineup and `players_from` then play no part. The only check is that the files are all different: the server reads each one's SHA-256 from storage once uploaded and refuses a file already in another slot of the match (a changed byte gets past it; nothing reads inside the zip). A file sent to a filled slot replaces it. Season 4 keeps `players`.
    - **Reminders** (M-66, maintainer, 12 December 2026). A reported, confirmed or disputed result whose required files are missing is reminded by the bot in the match's own channel, never by private message: `moss.remind_after_hours` after the report (0, at once), then every `moss.remind_every_hours` (12), `moss.reminders_max` times at most (3; 0, none). It mentions the players whose file is missing, users only; where a side's replays are missing (`players_from: replays`), or in slot mode, its captain and officials (owner, club managers, managers; `moss.remind_missing_replays`, on). It counts from `match.reported_at`, kept since migration 0049: results reported before have none and are left out unless `moss.remind_older_results`. A match with no channel has its reminders counted all the same. Always, one interval after the last reminder (after the report when there are none), one line in the league's staff queue if files are still missing (`match.moss_staff_alerted_at`). The clock marks each before posting it (`runMossReminderTick`), so none is posted twice. The website's to-do lists show the same: a player's own file on `/me`, a roster's missing replays or files on its settings and on the staff page.
- **Replays before validation** (maintainer, 23 November 2026; M-49; phase 5). When `ruleset_json.replays.required` is on (LFR; off by default), each team uploads its own recording of every map it played, within `replays.deadline_hours` of the match (24). A result cannot be validated until both teams' replays are there; the teams can never validate without them. League staff may validate anyway with a written reason, audited, which also waives a replay that cannot exist (a game crash, files lost). A forfeit needs none. The other replay settings (`ruleset_json.replays`, 5-5): `rehosts_per_team`, re-hosts each team may call in each game (1; O-14, maintainer 24 November 2026), beyond which the game's replays wait for staff approval on the website; `min_known_players`, players a lobby side needs in a lineup to be that team (3; one recognised side is enough); `accept`, which rounds teams may send (`any`, `match` or `known`), and `linked_by`, who links the replays' accounts to players (`teams` or `staff`), both in section 8 (M-64); `trade_window_s`, W of section 9 (10). MOSS: `ruleset_json.moss.required` and `moss.retention_days` (null).
- Only staff can record a forfeit. A team can never claim a forfeit win itself.
- A player can be on one roster per competition at a time, and staff members cannot be on any roster in a competition they staff.
- Every staff mutation writes `audit_log` in the same transaction.
- Every stored metric is additive. Averages such as Valorant ACS are converted to totals at entry (ACS × rounds = combat score).
- Sharing a player's stats is part of Ligo's Privacy Policy and terms of use, which every account accepts before using the platform (maintainer, 16 November 2026; a hard Privacy Policy requirement, not a per-player choice). `stats_consent_at` records that acceptance. Players without it appear in rosters and results, but their stat pages and leaderboard rows stay hidden; which players can still lack it is M-36. A match's own scoreboard is not gated (maintainer, 3 December 2026; M-36): each player's figures in one match are part of its result, shown on the match page and the match's pictures for everyone in the lineup.

The team development tools add tables and change three existing ones (practice matches, playbook, listings, external results, awards). Those additions are listed in section 17 and are not part of schema v1.

## 5. League engine

`packages/core` is pure TypeScript: schedules, standings, forfeits, promotion and brackets are functions of their inputs, with no database or Discord access. The LFR rules below come from the Season 3 rulebook, in force since 19 October 2026; anything it leaves open is listed in section 16.

**LFR structure (Season 3)**

| Part             | Teams                 | Format                                                                                                      | Match format                                                                                          | Moves at season end                                                                                                          |
| ---------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Ligue 1          | 10                    | Round robin, 1 match per week over 9 weeks                                                                  | BO1, one map after bans                                                                               | 1st: Ligue 1 star. Last 2: down to L2. The one above them: barrage against L2 3rd (format to confirm)                       |
| Ligue 2          | 12 in Season 3        | Same as Ligue 1                                                                                             | BO1                                                                                                   | 1st–2nd: up to L1. 3rd: barrage against L1's barrage team. Nobody goes down while no league exists below                    |
| National (later) | Per region            | Regional round robin, 1 match per week; small regions can be merged. Not needed until the owner launches it | BO3                                                                                                   | Region winners go to playoffs (single elimination, BO5); semi-final winners up to L2                                         |
| Coupe de France | Every LFR team, Ligue 1 and Ligue 2; single elimination seeded by league and final rank; BO1 before the round of 16, BO3 for the round of 16 and quarter-finals, BO5 for semi-finals and final | Rulebook, you |

**Points and standings**

Every scoring rule belongs to the season (maintainer, 19 November 2026; M-40): `season.settings_json` holds its own `points` and `tiebreak`, copied from the competition's `points_json` and `tiebreak_json` when the season is created (migration 0025 copied them into the existing seasons). Standings read the season's, so changing the competition's only changes the seasons created afterwards, and a season's own stay as they are once a result counts in it (section 7, the scoring lock). Season 2's 1 point per win and Season 3's 3 can live side by side.

`season.settings_json.points` (and the competition's `points_json`, its default):

```json
{
    "outcomes": { "win": 3, "loss": 0 },
    "forfeit": { "winner": 3, "loser": 0, "counts_as_played": true }
}
```

`outcomes.overtime_win` and `outcomes.overtime_loss` (optional, M-48, maintainer, 23 November 2026) are the points of a match won or lost in overtime; absent or null, `win` and `loss` apply. A one-map match is overtime when its map went past `game_score.win_at` (8-6 or 8-7 in R6); a series when every map was played (2-1 in a BO3, 3-2 in a BO5); a forfeit never. Without `game_score` (Rocket League goals), only a series can be. League standings take one-map matches only today. Example: LFR may later give 1 point to a team that loses 6-8.

`season.settings_json.tiebreak` (and the competition's `tiebreak_json`):

```json
{ "criteria": ["points", "diff"], "unresolved_tie": "shared" }
```

`season.settings_json`:

```json
{
  "forfeit_score": { "winner": [7, 3], "loser": [0, 7] },
  "exclusion_forfeit_score": null,
  "map_pool": [],
  "moss_files": "players"
}
```

- Each win is worth 3 points in Season 3, as score7 is set (Season 2 gave 1). There are no draws in R6 competitive settings, so score7's N column is not shown.
- **A forfeit in the table** follows `forfeit.counts_as_played` (default true): a match played for both teams, a win for the opponent and a loss for the team that forfeited. score7 shows its walkovers (W.O.) this way, and they are imported as forfeits.
- score7 shows one Season 3 match as a 0–0 draw worth a point each (Nightwolves against Outsouki, week 5). Neither team showed up, and score7 cannot record a forfeit by both sides, so staff typed a draw. Ligo's fixture records it as a forfeit by both (`forfeit_by` = `BOTH`, maintainer, 19 November 2026). Both teams had been excluded at their third forfeit, and the teams file marks them so (its `excluded` column, with RPV, which left the league), so the 50% rule makes their match count for neither (O-01). When two teams that are not excluded both fail to show up, staff record a forfeit by both: each gets a forfeit loss (no points, the losing side of the forfeit score, a match played, a forfeit towards its own warning and exclusion), and nobody wins (O-28).
- F counts rounds won, C rounds lost, and D = F − C. Columns: J, V, D, F, C, D, PTS.
- Ranking: points, then D. Season 2 shows it: Vaevictis and Origin's Esport both have 8 points; D 23 beats D 21.
- **Forfeit score** is a season setting, `forfeit_score`: the rounds for and against of each side, `winner` and `loser`, which need not mirror each other. LFR Season 4: `{ "winner": [7, 3], "loser": [0, 7] }`, so the team that receives a forfeit gets +4 (Season 3's average difference of a played match, 4.05 over 39 matches) and the team that forfeits −7, and forfeiting is never better than losing (O-36, maintainer, 19 November 2026). When both teams forfeit, each gets `loser`. Ligo previews it on Season 3, which really counted 7–0 (`{ "winner": [7, 0], "loser": [0, 7] }`, maintainer, 14 November 2026; score7 counted 0–0): Ligo is not official yet. It feeds F and C, so it changes D; summed over a table, D is no longer zero.
- A forfeit the 50% rule creates for an excluded team scores `exclusion_forfeit_score`; `null` (the default) means the same as `forfeit_score`. Whether LFR wants a different score there is O-27.
- **Unresolved ties** (same points and same D) follow `unresolved_tie`:
    - `shared`: both teams show the same rank (default);
    - `tiebreak_match`: when the tie touches a place that matters (title, promotion, barrage, relegation, cup seeding), the engine creates a BO1 tie-break match after the last week;
    - `staff_decision`: a recorded manual order.
- BO3 and BO5 appear only in knockout stages, where nothing is ranked by rounds. A future National league phase in BO3 will need its own F/C rule.
- Staff corrections are audited result edits or `sanction` rows, never hand-edited tables.
- For other leagues the engine keeps the generic criteria: `h2h_points`, `h2h_diff`, `score_for`, `wins`, `staff_decision`. Head-to-head is computed only among the tied teams and restarts when a tie partly splits.

**Scheduling (`scheduling_json`)**

1. **Round robin by the circle method.** Shuffle with a stored seed; pair position i with n − 1 − i; keep position 0 fixed and rotate the rest each round. `rounds_per_week: 1` gives 9 weeks for 10 teams. The rulebook's "4 weeks, 2 matches per week" is a Season 2 leftover to correct for Season 4.
    - An odd count adds a rest: one team rests each round, and gets no match and no channel that week. Sides alternate so each team is side A about half the time (A and B are only an order: sides, host and bans come from the ranks, item 6).
    - `legs` (1, or 2 for home and away) repeats the rounds with the sides swapped.
    - **Weeks follow rounds** (maintainer, 20 November 2026; M-45). Each play week holds `rounds_per_week` rounds. On the draft, staff mark weeks off (a holiday break), kept in the stage's `config_json`; play weeks skip them and are numbered in order (`w1`, `w2`, …), each one's window coming from the season's first day (`weekWindow`). The last week follows; when it passes the season's `ends_on`, Ligo warns and staff move the dates or give a week two rounds.
    - Staff generate a draft per division on the season's schedule page (preview, reshuffle with a new seed, weeks off), then publish it: the stage becomes `published` and its matches are created, audited. A week under way is never generated again; changes are audited match edits. The one exception is a team that joins late (item 6): its draft may reroll the weeks nothing has started in.
2. **Date negotiation.** Teams agree a date and time on the match page; the bot posts the proposal and the other team accepts or declines with a button, in Discord or on the page (`match_proposal`). A time must fall in the match's week or its extension; staff can set any time from the match page's staff panel. A team's new proposal replaces its pending one.
3. **Extension and auto-scheduling.** When the planned week ends without an agreed time, the bot grants the extension and at once sets the match to Sunday 21:00 of the extension week (`auto_scheduled = true`), announcing both in the schedule channel. A time the teams agree afterwards replaces it. If the bot was off past that Sunday slot, it sets nothing and staff decide. (Confirmed for Season 4 by the maintainer, 14 November 2026: O-13. The announcement says the teams can still agree another time.)
4. **Settings** (`scheduling_json`): `rounds_per_week` (1), `legs` (1, or 2 for home and away), `time_zone` (`Europe/Paris`), `extension_weeks` (1), `auto_slot` (`{ "weekday": 7, "time": "21:00" }`, or null for none). A round robin's draft keeps its `seed`, `weeks_off` and `extra_round_weeks` (days inside those weeks) in `stage.config_json`. `packages/core/scheduling.ts` computes the period; a clock in the server checks every minute.
5. **Coupe de France.** Each round has its days; the teams have `agree_days` (3) from its start to agree a time, with no extension and no automatic time: staff set it afterwards. The grand final has a set time. A team that doesn't show is disqualified; if neither shows, both are, and the next-round opponent gets a bye.
6. **A team that joins late** (maintainer, 12 December 2026; M-68, not built yet). Staff may add a team to a division whose schedule is published, for a week up to ⌈W/2⌉ of its W play weeks (week 6 of 11); with two legs, up to the week off between them. It meets every opponent once: its matches of the weeks already played are **catch-up matches** (`match.catch_up`), placed in the weeks left, the opponent resting that week first, then spread evenly, at most `late_entry.max_per_week` a week for the new team (2; LFV 3 in its current season) and `late_entry.opponent_extra_per_week` (1) extra for any opponent. When they do not fit, staff may add up to `late_entry.max_added_weeks` (1) weeks, and reroll the matches of the **untouched weeks** (no channel open, no time agreed, no veto started, nothing reported) together with the new team's, so that its matches do not pile up at the end; a week under way is never redrawn, and every moved match is audited. Staff see the drafts (add only, add a week, add a week and reroll), reshuffle, then publish. These are season settings (`settings_json.late_entry`; `latest_start_week` overrides ⌈W/2⌉).
    - **Taking over a slot:** a team may take the slot of a team withdrawn or excluded (an exclusion counts as a withdrawal) before mid-season. Every result of the team that left becomes void, its forfeits and those of the 50% rule included, and the new team plays every match of the season: those to come as scheduled, those of the weeks played as catch-up matches. Every team of the division thus meets the same team in that slot, the new team carries nothing it did not play, and it agrees with the 50% rule, which already turns a team that left before mid-season into forfeits for everyone. The team that left keeps its exclusion in its sanctions; void results stay in the match history.
    - **Refusing a catch-up match:** only the opponent of a catch-up match may ask, for a serious reason from `ruleset.late_entry.cancel_reasons`, a near-closed list staff set (by default: fewer than five eligible players on every date left, force majeure, a lasting outage of the game, and `other` with details), through a team request staff answer. Accepted, the match is postponed if the opponent agrees to another date (an audited staff match edit), or else cancelled: it becomes `void` with its reason, so it gives no points and counts neither for the 50% rule nor towards exclusion.
6. **Sides and host.**
    - League, different ranks: the lower-ranked team at match time has side selection and bans first; the other team picks the overtime side; the higher-ranked team hosts.
    - Cup: the lower seed has side selection and bans first, the other team picks the overtime side, the higher seed hosts (O-17, maintainer, 2 December 2026).
    - The bot freezes `side_chooser`, `ot_side_chooser` and `host_side` when the veto starts.
    - League, equal ranks (week 1, or a shared rank): BLAST's coin toss ([BLAST R6 global rulebook 2025](https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/53GxmEddEWemHwz8BBbJpZ/96a6decc0ca03defc9c1ae9e06bd0809/BLASTR6_GLOBALRULEBOOK_SEASON_2025.pdf), section 5.1.3.2). The bot tosses the coin, says so in the veto message and records it in the audit log. In a BO1 the winner chooses either side selection or who bans first, and the other team makes the other choice; in a BO3 or BO5 the winner chooses who bans first. Ligo names no host: the teams agree on it (maintainer, 14 November 2026, O-11 and O-12).

**Map veto**

The veto runs on the website at `/matches/:id/veto`, linked from the match page and, later, from the match channel's control message. It uses the official competitive map pool and the standard competitive ban sequences. The veto is on the website only (maintainer, 16 November 2026; the `/match veto` command and its map buttons of phase 2 are removed): the two sides (officials and captain), the players of their season lineup and league staff follow it; a side, its lineup's players where `ruleset.veto.players_can_act` is on, or staff starts it and takes the choices (staff for whichever team's turn it is, unless they play in the match or act for one of its teams; M-71), and the bot posts its link in the schedule channel (M-32), then its outcome (maps and sides) when it ends. The page asks the server every 3 seconds (htmx) and gets nothing back (204) until the veto moves; it stops asking once the veto is over. League or division staff may reset a veto, finished or not, while the match is `scheduled` and nothing is uploaded for it, with a reason: its steps, games and frozen sides are cleared, and a new start works them out again from that day's standings (M-53).

- **Map pool:** stored per season in `season.settings_json`; staff update it when Ubisoft rotates maps. The current pool has 9 maps.
- **Team A** is the team that bans first. Without a coin toss it is also the team with side selection; after a coin toss in a BO1 the two can differ (section above).
- **Sequences** are data, not code, so staff can follow a rule change without a release:

| Format | Sequence (9-map pool)                                                                    | Sides                                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| BO1    | A ban, B ban, A ban, B ban, A ban, B ban, A ban, B ban, remaining map played             | The team with side selection picks the starting side, the other the overtime side                                                                    |
| BO3    | A ban, B ban, A ban, B ban, A pick, B pick, A ban, B ban, remaining map is the decider   | The opponent of the picker picks the starting side, the picker the overtime side; a new coin toss gives side selection on the decider                |
| BO5    | A ban, B ban, A pick, B pick, A ban, B ban, A pick, B pick, remaining map is the decider | Same side rules as BO3                                                                                                                               |

These are the sequences of the [BLAST R6 global rulebook 2025](https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/53GxmEddEWemHwz8BBbJpZ/96a6decc0ca03defc9c1ae9e06bd0809/BLASTR6_GLOBALRULEBOOK_SEASON_2025.pdf), section 5.1.3.2, which LFR follows (O-11). On any map, the team without side selection picks the overtime side.

- **No veto:** `competition.ruleset_json.veto = null` turns the veto off, and the match pages have no Veto tab. The default comes from the title (section 12): a title without maps, such as Rocket League, has none; a title with maps has one, and a competition may still turn it off (maintainer, 16 November 2026).
- **Settings** (`competition.ruleset_json.veto`): `formats`, by best-of (`bo1`, `bo3`, `bo5`), each a `sequence` of `A_ban`, `B_ban`, `A_pick`, `B_pick` and a `decider_side` (`team_a`, `coin`, or `round_difference`; `coin` for BO3 and BO5 by default); `step_seconds` (240); `players_can_act` (true), read at each click rather than frozen. The defaults are the table above (O-11).
- **Engine:** `packages/core/veto.ts` is a state machine: given format, pool and team A, it returns the next step and the valid choices. Each step is stored as a `veto_step` row; the decider is stored too, with no team, since nobody picks it. A side step follows each pick: the picker's opponent picks the starting side, then the picker the overtime side.
- **Frozen at the start:** the format, the pool and the timer are copied into `match.veto_json`, so a settings change mid-veto cannot break it.
- **Timer:** 4 minutes per step by default (the Six Invitational's value). A timed-out ban picks a random remaining map and is marked `timed_out`. Steps are timed only from `timer_minutes_before` (60 by default; null: from the start) minutes before the match, and never while the match has no time, so a veto started days ahead runs through the week as the teams like (M-59, maintainer, 6 December 2026; two teams asked). `packages/core/veto-timer.ts` gives the step's deadline; the server's clock notes in `match.veto_json` when it first sees the timer due (`timer_armed_at`), so a time agreed late gives the step under way its full time, and clears it if the match moves later. The setting is frozen at the start with the rest; a veto started before it existed times every step.
- **Start:** the page asks before starting ("Lancer le veto maintenant ?", with the match's time), without JavaScript (M-59).
- **On the match page:** the veto once, in its own order (bans, picks, bans, decider, as it ran), and each game its own map, picked by whom or the decider; a game whose veto did not run on Ligo shows its stored bans. Staff reset a veto from the match page's staff panel too (M-59).
- **Live view:** both teams and staff watch the same page, updated by htmx polling every 2 seconds.
- **Result:** the bot posts the final maps and sides in the match channel and fills `game.map` and `bans_json`; `/match report` then fills that game's score.
- **Later:** the same state machine can drive Discord select menus in the match channel.

**Result lifecycle (LFR)**

1. `scheduled`: channel created, window and deadline set.
2. `reported`: an official or the captain of a team runs `/match report` with the score and a screenshot of the final scoreboard (required `evidence`), or reports on the match page with the screenshot uploaded (phase 3e; same checks: PNG, JPEG or WebP by the file's own bytes, 20 MB at most, kept by the server before anything is stored). A series (BO3, BO5) is reported on the website only, map by map, with **one screenshot per map played** on its row (maintainer, 7 December 2026): each is its own `evidence` row on its map's game, map 1's naming the report (its buttons, its disputes; `latestScoreEvidence`), the others written with it (same uploader, same time; `reportScreenshots`). Every post of the report, in the staff queue and in public, carries all of them; the form's body limit is 20 MB per map of the match's best-of. Where the veto did not run on Ligo, the series' games have no map: the reporting team then chooses each map played from the season's `map_pool`, required, so that the replays find their game (section 8); the other team's confirmation checks the names as it checks the score, and a map the veto named keeps its name. The bot posts the report in public, pings the other side's officials and captain, and posts it in the staff queue channel. From the website, the public post goes to the league's schedule channel (M-32). The public post's place is kept on the `evidence` row (`post_channel_id`, `post_message_id`), so an answer edits it wherever it was given.
3. The opponent confirms (`confirmed`) or disputes (`disputed`, staff alerted), with the buttons under the report or on the match page. Disputing opens a form: a reason from the competition's `dispute_reasons` setting or "other", and details (up to 1,000 characters, required for "other"). The reason and details go to the staff queue only, never to the public message, since a reason can accuse a player. Each dispute is a `dispute` row; the staff action that ends it (validate, reject, void, a direct result or a forfeit) records its resolution in the same transaction.
4. Staff validate (`validated`) with the button in the queue, on Discord or on `/staff`. Only now does the result count; it is announced in the results channel. Staff can instead reject the report: the match goes back to `scheduled`.
5. Staff can set any result, forfeit or void directly, from the match page's staff panel; everything is audited. The panel (phase 3f) shows league staff only: the report waiting with Validate and Refuse, the result entry (with an optional screenshot, one per map in a series, kept by the server like a team's, visible to staff only; in a series, staff may also name the maps the veto did not, optionally), the forfeit with each team's count and the season's thresholds, and the annulment with its reason, and every score screenshot of the match, whatever became of its report (maintainer, 7 December 2026: staff check a result after it counted). An entry or a forfeit made while a report or a dispute is open closes their Discord posts, as a validation does.

- The steps, and who may take each, are one table in `packages/core` (`match-lifecycle.ts`). With `result_validation: 'opponent'`, the opponent's confirmation validates.
- Staff may validate before the opponent answers; whether they should is an open question (O-06).
- The server keeps its own copy of each score screenshot (maintainer, 14 November 2026), from `/match report` and the website's reports and staff entries, so the website can show it: the address Discord gives for an upload expires within a day. Its key is `evidence/<match_id>/<sha256>.<ext>` in `evidence.object_key`, on disk under `STORAGE_DIR` until R2 (phase 5) with the same keys. Only PNG, JPEG and WebP are kept, recognised by the file's own bytes, not the type Discord declares. `GET /evidence/:id` serves it to league staff and to the match's two teams (officials and captain) unless the row is marked for staff, never publicly or from a cache. The bot's post in the staff queue stays the Discord-side copy, and `evidence.url` links to it; a report whose copy could not be stored still stands on that post.
- A button belongs to one report: its ID carries the `evidence` row of that report, so a button under an older report is refused.

**Game score**

Which scores one game (a map) can end on is a competition setting, so an impossible result is refused whatever the title.

`competition.ruleset_json`:

```json
{
    "result_validation": "opponent",
    "game_score": { "win_at": 7, "overtime_rounds": 3 }
}
```

- `win_at` is the number of rounds that wins the game in regulation.
- Overtime starts when both teams are one round short of `win_at`. It is played in periods of `overtime_rounds`; a period is won by taking more than half of its rounds, and an even period that ends level is followed by another.

| Title         | `win_at` | `overtime_rounds` | A game ends                                         |
| ------------- | -------- | ----------------- | --------------------------------------------------- |
| R6            | 7        | 3                 | 7–0 to 7–5, or 8–6, 8–7                             |
| Valorant      | 13       | 2                 | 13–0 to 13–11, or 14–12, 15–13 and so on (win by 2) |
| CS2           | 13       | 6                 | 13–0 to 13–11, or 16–12 to 16–14, 19–15 and so on   |
| Rocket League | none     | none              | Any score with a winner (`game_score: null`)        |

- A single deciding round at 6–6 is `overtime_rounds: 1`, which allows 7–6.
- `isPossibleGameScore` in `packages/core` applies the rule. Staff result entry uses it now; team reports, the stat grid and stitching will use the same function.
- Each title's default lives in `packages/titles` (R6: 7 and 3); a league may set its own.
- An import from score7 is not refused on this rule: the shadow run has to mirror score7. A test checks that every Season 3 fixture score is possible.

**Re-hosts**

A restart keeps the score from before the crash. Each team may call one re-host per map, recorded with `/match rehost` in `rehosts_a`/`rehosts_b`; staff can order more and decide when teams disagree. Stitching (section 8) rebuilds the round list from the replays.

**Forfeits and exclusion**

- Only staff record a forfeit, from the match page's staff panel.
- A team's forfeits are counted from its forfeit matches of the stage, never stored, so an annulled forfeit stops counting. The `slot.forfeits` column is therefore unused.
- `season.settings_json.forfeits` holds the thresholds, `{ "warning_at": 2, "exclusion_at": 3 }` in LFR; either can be null. Reaching `warning_at` adds a `warning` sanction automatically.
- **Automatic exclusion** (maintainer, 13 November 2026, O-05): the forfeit that reaches `exclusion_at` excludes the team in the same transaction: `slot.status = 'excluded'`, an `exclusion` sanction, the audit entry. The team's manager and staff get a direct message with the reason and how to appeal; the results channel announces it without the reason; the staff queue is told, with any direct message that could not be delivered.
- **Appeal:** staff reverse an exclusion on `/staff/sanctions` with a reason: the slot is active again and the sanction gets its end date.
- **Exemption:** staff switch the automatic exclusion off for one team on `/staff/sanctions`, always with a reason (`slot.auto_exclusion_off_*`), and back on. Reaching the threshold then only alerts the staff queue. Staff can still exclude any team there, for forfeits or another reason of the rulebook.
- **The 50% rule** (maintainer, 13 November 2026, O-04), which a withdrawn team follows like an excluded one (maintainer, 16 December 2026), applied by `packages/core/exclusion.ts` when standings are computed, never written into results, so a reinstatement restores every match:
    - only matches really played (validated, with a score) count as played; forfeits do not, whoever forfeited. Counting them would let a team that forfeits often pass the threshold and keep its results, the opposite of the rule's aim;
    - half of all the team's matches of the regular season, void ones aside; "at least half" is played × 2 ≥ total;
    - at least half played: its validated results stand, and every match not yet validated becomes a forfeit win for the opponent;
    - less than half: every match of the team becomes a forfeit win for the opponent, so every opponent gets the same result from it, except a match the opponent itself forfeited, which stays its loss and still counts in its forfeits; a match between two excluded teams counts for neither;
    - the excluded team is listed last, marked "Exclue" ("Retirée" when it withdrew; rank "EX" in the text table). The calendar shows each match it will not play as its forfeit, or as void between two teams that left. Its remaining matches can no longer be reported, scheduled or vetoed, and the clocks skip them. Losing the slot for next season belongs to `closeSeason()` (phase 6).

**Sanctions**

The rulebook's list maps to `sanction.kind`: warning, administrative defeat, points removal, imposed forfeit, suspension of a player or staff member, team exclusion, slot freeze or withdrawal, accreditation removal, LFR exclusion.

- Point deltas feed standings.
- Suspensions block lineups through the eligibility check.
- A cheating ban goes into `org_ban` and blocks the player in every league of the group (LFR, LFV, LFRL).

**Promotion, relegation and barrages**

`closeSeason()` reads final standings and produces next season's slots. The rule, from the maintainer (13 November 2026), replaces the rulebook's fixed ranks; every number is a setting in `competition.ruleset_json.promotion`:

- `relegated` (2): the last 2 teams of a division that has a lower division go down at the end of the regular season, and the lower division's first 2 go up. A division with no lower one sends nobody down.
- `relegation_barrage` (1): the team just above the relegated ones plays a barrage against the lower division's team at `barrage_opponent_place` (3). The winner takes the higher-division place.
- Places count from each end of the table, so they follow a division's size: with 10 teams in Ligue 1, the 9th and 10th go down and the 8th plays the barrage against Ligue 2's 3rd.
- Teams that left (O-43, maintainer, 12 December 2026): an excluded or withdrawn team counts as relegated. Ranked below every team that played to the end, it fills the last places, the barrage place included, and gets no place in the next season; when a barrage's team is gone, the other team wins it. A season may skip its barrages (a season setting, with a reason, audited; Season 3 does); the upper division's team then keeps its place (`promotion.barrage_skipped`: `upper_stays` in LFR, or `lower_goes_up`, or `staff` to place both). Places left free go to staff (O-38), who can change every place with a reason.
- The season's "Saison suivante" page (`/admin/:org/:comp/seasons/:id/next`) shows the plan, computed from the tables on every visit; staff skip the barrages there, then create the next season: it copies the divisions and reserves each decided team's place (`reserved_place`), and the plan no longer changes. While regular-season matches are unplayed, staff confirm that the tables count as they stand (O-43, question 5). A barrage cannot be scheduled on Ligo yet: a played one waits for staff, who place its teams on the page, as they do for ties and free places (with the lower division's next teams suggested, O-38). The cup may still be under way.
- Ligue 2 relegates nobody while no division exists below it. If the National leagues start (O-18), their own way up (regional playoffs) needs its own rule.

**Brackets**

- A bracket is a graph of matches; each side is a `match_slot` fed by `entry`, `seed(n)`, `winner_of(match)` or `loser_of(match)`.
- Generators: single elimination (byes to top seeds when the count is not a power of two), double elimination, GSL. `best_of` is set per round, so the cup's BO1 → BO3 → BO5 progression is configuration.
- `advance(match)` fills downstream slots when a bracket match is validated.
- National playoffs are seeded from region winners. The Coupe de France is seeded by staff on the season's cup page, prefilled with each division's official table (top division first, excluded teams left out); a team without a division place can be invited (`stage_entry.team_id`, migration 0037). Each round's format, days, days to agree and optional set time live in `stage.config_json.rounds` (O-17, maintainer, 1 and 2 December 2026).

**Mixed-team mode (FRFL)**

- Lineups are created per match, drafted by staff or proposed by the bot.
- Balanced proposal: try all 126 splits of 10 players into two teams of 5 and keep the one minimising the difference in summed OpenSkill `mu`.
- Ratings update after every validated match.
- Player standings: every member of a winning lineup gets the win points; ties go to win %, then score difference per game, then games played; a minimum games count is required.

**Team officials**

Who acts for a team (maintainer, 13 November 2026), in `team_staff`:

- **Owner:** one, answerable to the league. Hands the team over, removes its officials.
- **Managers:** up to `ruleset.team_roles.managers_max` (3, the rulebook's three staff).
- **Coach:** up to `coaches_max` (1, as R6 lobbies have one coach slot per team).
- **Captain and players** come with rosters in phase 3: one captain, who must be a player. The captain acts in matches like the officials (propose and accept a time, run the veto, report and confirm a result); it is the captain's job by default, and the officials can always do it too (M-19). The captaincy counts in the matches of its roster entry's season only, and gives no say over the team's officials (the requests of `/teams/:slug/manage`). The captain is mentioned with the officials when a time is proposed, a result reported or a veto started.

Owner, managers and coach all act in matches (propose a time, run the veto, report and confirm a result). Lineup players run the veto too where the competition lets them, and nothing else (M-71). One person may be an official of several teams.

From phase 3d these become two levels (section 4, "Who acts, by level"): the club's owner and managers act for every roster of the club; a roster's managers and coach act for that roster only.

**Team requests**

Teams run themselves; the league only approves what its rules restrict (maintainer, 13 November 2026). With 20 or more teams, staff no longer make every change by hand: a team files a request, staff accept or refuse it, and everything is kept in `request`.

- **Who asks:** the owner and managers ask to add a manager or a coach; only the club's owner and managers ask for a club manager; only the owner hands the club over or removes an official; anyone but the owner may leave. The coach asks for nothing. A request is filed through one of the club's rosters, in the competition of the server where it is filed, and that competition's staff answer it (M-27).
- **Club managers:** at most `org.settings_json.club_roles.managers_max` (3 by default, like a roster's managers), a setting of the group since a club spans its competitions.
- **Who answers**, per kind, in `ruleset.requests.approval`: `staff` (approve, or refuse with a reason the team reads) or `auto` (applied at once and recorded). Defaults: adding someone and handing the team over wait for staff; removing someone applies at once, since what a team does with its own officials is its business. Leaving always applies at once: nobody is kept on a team against their will.
- **Approval re-checks the team**: a limit reached or a member who left since the request makes it fail, and staff refuse it with that reason. The change itself is the same audited edit as a staff change, with the request's ID.
- **Deadline:** staff answer within `answer_within_hours` (24) and are reminded `remind_before_hours` (6) before, pinging the staff role. Nothing happens on its own at the deadline: the request shows as late.
- **Withdrawal:** whoever asked, or the owner, may take back a request still waiting.
- **Staff act directly** too, with the same commands, when they are already in the discussion or to correct a mistake; this is audited and needs no request.
- **Phase 3** adds the other kinds: registration, roster moves (players need `/link` for their Ubisoft account) and slot transfers; a mercato window's limit counts its approved `roster_move` requests.
- **A team's details are no request** (maintainer, 3 December 2026; M-54): its owner and managers, and league staff, change its name, tag, colours, logo, description and stream channel at once, in a competition too; a coach does not. League staff get a notice in their queue channel when a team is renamed. A league may space renames out with `ruleset.team_identity.rename_cooldown_days` (0, no limit, by default and for LFR), counted from the last change of name or tag (`team.renamed_at`); colours and logo are never held, a team in two competitions waits for the longer, and staff are never held. A new name moves the team's address (`slug_alias`). Staff approval of these changes, as a setting, is left for later (M-55).
- Every post in the staff queue is kept in `queue_post` (requests, result reports, disputes), so the website's queue page can mark the Discord post as handled when staff decide there.

## 6. Discord bot

One bot instance joins every league's Discord server (LFR, LFV, FRFL, LFRL). Each server maps to one competition through `league_guild`, so commands never ask which league. The bot is the quick-access side of the platform, mostly a getter (section 3, maintainer, 16 November 2026): it notifies, answers its own notifications, reports results, runs the server and looks things up; everything else is a website page. Commands call the same services as the website, and all channel and role changes go through one reconciler. Discord limits a command's description to one short sentence, so `/help` explains each command in full, and ends with the website's help page (M-58). The server registers the slash commands each time it starts, per `DISCORD_COMMANDS`: `global` in production, so every server the bot joins has them; `guild` in development, on each server the bot is in and on each one it is added to, since guild commands change at once. Each mode clears the other's copies, which Discord would otherwise list twice (maintainer, 1 December 2026). Commands are offered in servers only: a league is found by its server.

**Who can do what**

- **Staff:** the staff role configured per server. Staff commands also set `default_member_permissions` so Discord hides them from others. Discord hides a whole command, never one subcommand, so team actions and staff actions are separate commands: `/match` for teams, `/staff` for staff.
- **Team officials:** from `team_staff`: the owner, managers and coach (section 5, "Team officials"), who act for the team; its owner and managers file its requests.
- **Players:** any Discord user linked to a `player` row.
- **Commentators:** players holding a `commentator` accreditation.
- Every permission is re-checked server-side; Discord's own visibility settings are only cosmetic.

**Commands**

| Command                                          | Who                     | Does                                                                                                    |
| ------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `/help [command]`                                | everyone                | What each command does, who may use it and how; staff commands are listed for staff only                |
| `/standings [division]`                          | everyone                | Standings image for the current season                                                                  |
| `/fixtures [week]`                               | everyone                | The week's matches with times, host, side choice and results                                            |
| `/stats player:<autocomplete>`                   | everyone                | Player card image (consenting players only)                                                             |
| `/stats team:<autocomplete>`                     | everyone                | Team card image                                                                                         |
| `/leaderboard metric:<choice>`                   | everyone                | Top 10 for one metric, with coverage                                                                    |
| `/rules [section]`                               | everyone                | Link to the current rulebook version on the website                                                     |
| `/link`                                          | players                 | Opens the website to link Ubisoft, Riot or Epic accounts                                                |
| `/match report match score_a score_b screenshot` | team officials, captains and staff | Reports a BO1 result; the screenshot becomes `evidence`; the reply links to the match page. A score per map comes with series |
| `/register`, `/mercato`                          | team officials          | Links to the website forms                                                                              |
| `/stream title match:<autocomplete>`             | commentators            | Returns the mandatory title, e.g. "LFR Ligue 1 – RCK Esport VS Greed Esport"                            |
| `/league channel`, `/league channels`            | staff                   | Staff queue, schedule, results, mercato and patch notes channels, results also per division; the list   |
| `/league week week:<n>` | staff | Opens that week's match channels now instead of `open_days_before_week` days before it (also on the schedule page; phase 4) |
| `/accreditation grant\|revoke`                   | staff                   | Commentator accreditations                                                                              |
| `/league sync [dry_run]` | staff | Runs the reconciler now; `dry_run` only shows what would change (a subcommand of `/league`, which already runs the server) |

Not commands (maintainer, 16 November 2026, section 3): proposing a time, the veto, re-hosts, the captain for one match, team officials and requests, staff result entry, forfeits, voids, match times, sanctions, exclusions, season setup and replay re-parsing are website pages. The bot posts their notifications with a link, and keeps the buttons that answer a notification (a time proposal, a result report, a staff queue post). `/accreditation` stays only if an accreditation gives a Discord role; otherwise it moves to the website too (decided when built).

**Interaction rules**

- Answer within 3 seconds or defer. Defer every reply that renders an image or touches R2.
- Errors and private information go in ephemeral replies.
- A page's link under a reply or a post is written `<https://…>`, so Discord shows no embed for it (maintainer, 16 November 2026).
- Button `custom_id` format: `action:entityId:nonce`. The server re-checks permissions and the entity's current state on every click.

**Match channel lifecycle**

What Ligo manages in a league's server is `ruleset_json.discord`, off by default (`manage: false`): a league turns it on once its server is ready, on the competition's admin page, after the sync page's dry run has shown what it would create. It holds the team role name (`team_role_template`, `{name}` or `{tag}`; `team_roles_mentionable`), `open_days_before_week` (2), `archive_hours_after_result` (48), and the name templates below: `channel_template`, `category_template`, `archive_category_template` (`Archives · {division}`). A template using a placeholder it may not is refused (phase 4).

A cup match (the Coupe de France) gets its channel **as soon as both its teams are known**, whatever the date, since the teams have only the round's first days to agree a time (maintainer, 2 December 2026): the first round's at once, a later round's when the result before it fills the match. It goes in its round's category, `cup_category_template` (`Coupe · {round}`), named from `cup_channel_template` (`{round}-{tagA}-{tagB}`), and is archived like any other into `cup_archive_category_template` (`Archives · Coupe`). `{round}` is the round's short name in the organisation's language (`Huitièmes`, `Quarts`, `Demies`, `Finale`; `Préliminaire` for a first round with byes). A cup has no division, so only the league's staff role is let in with the two teams. Its categories reuse the `week_category` and `archive_category` kinds under keys of their own (`cup:<stage>:round:<n>:<i>`, `cup:<stage>:<i>`). Its control message shows the round's days, the last day to agree a time (or the set time of a round that has one) and the sides from the seeds, with no extension.


1. **Publish.** A match's channel opens `open_days_before_week` days before its week starts (default 2), or as soon as staff open the week early (`/league week`, or the schedule page; kept in the stage's `opened_weeks`). The reconciler's check every 30 seconds notices the moment. It creates the week's category if missing, named from `category_template` (default `{division} · Semaine {week}`), and one channel per match named from `channel_template` (default `w{week}-{tagA}-{tagB}`). Both templates are format strings stored in the competition's settings, so a league may drop the week (`{tagA}-{tagB}`); the placeholders are `{week}`, `{tagA}`, `{tagB}` and `{division}` (the division's category prefix). A channel name follows Discord's rules (lower case, at most 100 characters). Ligo finds every channel by its stored ID, never by name (M-44, maintainer, 19 November 2026). A category template without `{week}` (for example `Organisation {division}`, as LFR's server is laid out today) gives one category per division; a category holds 50 channels at most, so when one is full Ligo adds the next, numbered (`Organisation Ligue 1 (2)`).
2. **Permissions.** @everyone is denied View Channel; team role A, team role B, the staff role and the bot are allowed, with the roles the league adds to every match channel, such as its commentators (M-60, maintainer, 7 December 2026): chosen on the league's Discord page with the staff role, kept in `league_guild.match_channel_role_ids_json` (a server's role IDs, so a move to another server starts with none), they get what the teams get. A staff role, @everyone or a team's role is never added twice, and a role chosen there cannot be linked to a team.
3. **Control message**, pinned:
    - fixture, play window and deadline;
    - host team and side chooser, from live standings;
    - what the teams must do, step by step: agree a time, run the veto, report the result;
    - link buttons to the match's pages: propose a time, map veto, report the result, upload replays and MOSS, enter stats (maintainer, 16 November 2026: these are website actions, section 3). Replays and MOSS join with phase 5.
    - It mentions the two team roles, and is posted by the reconciler's clock within 30 seconds of the channel's creation; the host and side chooser it shows are a forecast from that day's standings, fixed when the veto starts. It is not edited afterwards.
    - Once match channels exist, the notifications of a match (time proposals, the veto opening and its outcome, reports) are posted in the match's own channel, so the two teams answer where only they and staff can read, and have a place to discuss the match (maintainer, 13 November 2026). Until then they go to the league's schedule channel.
4. **Deadlines.** At the end of the planned week with no agreed time, the bot posts the one-week extension. At the end of the extension it posts the automatic Sunday 21:00 slot.
5. **Result.** Once validated (by the opponent's confirmation in LFR, or by staff), the bot posts the result card in the channel and in the results channel.
6. **Archive.** `archive_hours_after_result` hours after the result counts (validated, forfeit or annulled, from `match.validated_at`, which an annulment sets too; default 48), the team roles lose Send Messages, keep reading, and the channel moves to an archive category. A channel never closes by the calendar: extra time granted by staff, the extension week, a new time or a disputed result keep it open until the result counts (M-44). A match whose result counted before Ligo ever opened its channel (history, or a server managed late) gets none. Overwrites: teams, the league's staff role, the division's staff role and the bot (by its user ID) get View Channel, Send Messages, Read Message History, Attach Files and Embed Links; the bot also Pin Messages; Add Reactions is left out, since the bot is not invited with it and Discord refuses an overwrite granting what the bot does not hold. Archived, the teams and the roles added to every match channel keep View Channel and Read Message History and are denied Send Messages. A category holds 50 channels at most, so archive categories are added as they fill.
7. **Season end.** Once staff close the season, the reconciler's next run (within 30 seconds) saves each of its match channels as JSON, then deletes the channel, and the archive category once empty; the team roles go at the same time. The file, `transcripts/<season_id>/<match_id>.json` in the storage folder (copied to R2 each night; written to R2 directly from phase 5), holds every message, oldest first: author (ID, username, bot or not), text, times, pins, embeds' titles and text, and each attachment's name, size and type. Attachments themselves are not kept: Discord's links to them are signed and expire, and score screenshots are already evidence. A channel is deleted only once its transcript is recorded (`match_transcript`); one Discord refuses to read stays and is tried again on the next run. Nothing serves transcripts: staff ask the maintainer for one if a dispute needs it.

**Other managed channels**

- No MOSS channel (maintainer, 20 November 2026; M-47): the rulebook's "Moss-\[équipe\]" channel is replaced by uploads on the website, since Discord's attachment limit is below a usual MOSS file.
- **Team channels** (maintainer, 12 December 2026; M-69, built 13 December 2026): one channel per team taking part in a season left open, teams invited to the cup alone included, which only the team's role, the league's staff role, its division's staff role and the bot see; the team talks there and reaches staff directly. It replaces LFR's hand-made `moss-<team>` channels. Named from `team_channel_template` (`{tag}`), in `team_category_template` (`Équipes · {division}`, `{division}` the division's prefix) for a team with a place (its latest season's), `team_cup_category_template` (`Équipes · Coupe`) for a team in the cup alone, its next season's division for a team with only a place kept there (whose team role, and so access, comes back once its registration is approved), and `team_archive_category_template` (`Archives · Équipes`) once it has left (withdrawn or excluded: it loses its team role, so only staff read it). The key is `team:<team id>` (`team_channel`), and categories are keyed by the division's level and region (`team_category`, `division:<level>[:<region>]:<i>`, `cup:<i>`, `archive:<i>`, 50 channels each), so both last from season to season. Once its team takes part in no season left open, the channel is saved like a match channel, under `transcripts/teams/<team id>/<channel id>.json` (`team_channel_transcript`, one row per Discord channel), then deleted; a team that comes back later gets a new one. `team_channels` (on by default) turned off makes no more and deletes none.
- `#mercato`: the bot posts each approved transfer using the rulebook's form fields, with its `roster-move` image. One such channel per league; these posts mention nobody, since a mercato can bring many moves.
- Results channel: every result that counts (validated reports, staff entries and corrections, forfeits). A division can have its own (`division.results_channel_id`), else the league's applies; several divisions may share one. A new season copies each division's channel from the previous season's division of the same level (phase 4).
- Patch notes (maintainer, 10 December 2026): optional, one channel per league (`league_guild.patch_notes_channel_id`; no channel, no post). Ligo's changes for teams are written in `patch-notes/<version>.md`, shipped with the server. Within a minute of starting, the bot posts every version newer than the last one the league had, oldest first, mentioning nobody; a league that just chose its channel gets the latest only. A version is posted once, by its number: `patch_note_post` is written before the post, so a crash loses it rather than repeat it, an edited file is not posted again, and a post Discord refuses is tried again when the server next starts. Each version is posted as an embed (maintainer, 12 December 2026): its `# Ligo x.y.z` heading as the title, its sections' headings in bold, up to 4096 characters, a longer text cut into several embeds. The website lists every version at `/patch-notes`, linked from the footer.
- Mixed-team matches (FRFL): each lineup member is allowed individually, and the channel is named `m{n}-{yyyy-mm-dd}`.

**Reconciler**

- **Desired state** comes from the database: team roles, role membership (rostered players and team staff with linked accounts), categories, match channels with their permission overwrites, archive state.
- **Actual state** is fetched from the guild. The diff produces ordered operations: create roles, categories and channels, edit overwrites, add or remove member roles, move or archive channels.
- It runs once the bot is connected, then every 10 minutes, and through `/league sync`. Between those runs, a check every 30 seconds reads only the database: a league whose desired state changed since its last sync (a lineup, an official, a linked role, whichever page or command made the change) is synced then; the website's sync page (`/admin/:org/:comp/discord/sync`) shows the same diff as a dry run before applying it. Only for a league that turned `ruleset.discord.manage` on; one run at a time per server.
- It makes the changes one by one and stores each created object's ID at once, so a refusal halfway (a role above the bot's, a missing permission) leaves nothing unknown: what needed the missing object is reported, and the next run finishes. Each run that changes something writes one `audit_log` row with its counts (actor `bot`, or the staff member who asked).
- Every created object's ID is stored in `discord_object` and names are never used for lookup, so manual renames or deletions are repaired on the next run.
- **Team roles** (maintainer, 20 November 2026; M-46): Ligo creates a role for each roster that has none in the server, named and coloured after it. Staff may link an existing role to a roster instead, on the admin page; Ligo then manages who holds it. Holders are the season lineup's players and the roster's officials with a Discord account. A roster has a role while it holds an active or frozen slot in a season that is not closed (a team withdrawn or excluded loses it, and every team at season close). A roster invited to the season's cup without a slot (`stage_entry.team_id`) has one too, until the season closes, so it sees its cup match channels; having no season lineup, its roster's current players hold it (`roster_player`), with its officials (maintainer, 2 December 2026). `team_roles_remove_members` (on by default) lets Ligo take a team role from anyone it does not count as a holder; off, Ligo only gives team roles and never takes one away, so players not yet in Ligo keep theirs and still see their match channels (maintainer, 2 December 2026: LFR's Season 3, whose rosters are mostly not in Ligo; without it, turning management on took 17 roles from 116 members on 1 December). Its club's officials hold it too, as they act for every roster of the club. Its colour is the roster's first, or its club's. A linked role keeps its name, colour and mention setting, but when the team changes its name or tag Ligo takes over its name, and only its name, from the league's template from then on (`discord_object.name_managed`, M-54, maintainer, 3 December 2026); linking a role again gives its name back to staff. Linking a role over one Ligo made deletes Ligo's; unlinking leaves the role as it is, and the next sync makes one. The key is `team:<team id>`; `team.discord_role_id` (from schema v1) is unused, since a role belongs to one server and a roster may play in several competitions. Temporary, Season 3 only (M-52): linking a role invites its holders to the roster's lineup of the season (`role_invite`); they keep the role until they accept, decline, or the invitation expires. The roster's officials (its club's owner and managers, its own managers and coaches) are not invited: they hold the role as officials, playing or not, and adding themselves to the lineup is theirs to do (maintainer, 3 December 2026). Roles linked before that existed (LFR's 17, restored on 1 December) get the same invitations from a button on the sync page, for one roster or every linked role; someone with an open invitation keeps it, someone who declined is not asked again, and an expired invitation gives way to a new one. A roster invited to the cup is invited the same way: accepting puts the player in the season's lineup, which its cup matches read (maintainer, 2 December 2026). The invited answer on `/me`: the bot sent each a direct message with Accept and Decline until 3 December 2026, when about a hundred at once got it reported to Discord for spam; it sends none now (the buttons of those already sent still answer), and the website's login uses a separate Discord application with no bot (`DISCORD_CLIENT_ID`), so a review of the bot cannot stop anyone logging in. Messages to many people go in a league channel, never in direct messages.
- **League roles** (maintainer, 12 December 2026; M-69, built 13 December 2026): besides team roles, Ligo creates and manages, each turned on or off, named and coloured by staff in the competition's settings (`discord.league_roles`): a **division** role per division (the lineup players and officials of its teams), a **cup** role (everyone of every team of the cup, an invited team's current roster included, until every match of the bracket has a settled result or staff close the stage; a team knocked out keeps it; no role in a season without a cup), a **captain** role (each team's usual captain, `roster_entry.captain`), an **owner** role (the clubs' owners) and a **team staff** role (every official: clubs' owners and managers, teams' managers and coaches). Holders come from the season the roles follow: the latest that has left registration and is not closed, else the latest in registration (maintainer, 13 December 2026), so they move to the next season's teams once the last one closes. Keys: `division:<level>[:<region>]`, `cup`, `captain`, `owner`, `team_staff`, under their own kind `league_role`, so a division's role lasts from season to season. Defaults follow LFR's server: `Équipes {division}` (`{division}` the division's name) in `#3498db` for level 1 and `#607d8b` for level 2, `Équipes Coupe` `#f1c40f`, `Capitaines` `#1abc9c`, `Propriétaires` `#9b59b6`, `Staff Équipe` `#ffffff`; `league_roles_mentionable` on. Ligo never moves a role in the list (a member shows their highest role's colour), never offers a league role as a team's linked role, and follows `team_roles_remove_members` for them too. A **caster** role (maintainer, 13 December 2026; key `caster`) is held by the league's active `commentator` accreditations, whatever the season; it is off and unnamed by default, and staff name it before turning it on. It is the one league role taken away whatever `team_roles_remove_members` says, since only Ligo's accreditations decide who holds it: a revoked accreditation loses it at the next sync. They let staff single people out and mention them; LFR's hand-made "Équipes Ligue 1", "Équipe Ligue 2" and "Staff Equipe" become these, deleted by LFR's staff since Ligo never deletes what it did not make.
- **Never deletes what it did not create.** The diff only touches objects in `discord_object`; a linked role is never deleted, and channels and categories made by hand are left alone. It deletes a role or a category it made once nothing needs it (a category only when nothing else is inside), but a channel only once released, when its transcript is saved (season end): a mistake in the desired state can never erase a conversation. An overwrite made by hand stays; one for a Ligo team role that no longer belongs on the channel (a slot handed over) is removed.
- **One Ligo per server.** Two Ligo instances (local development and production) managing one server would fight over it; local development uses its own test server (`docs/setup.md`).

**Bot setup**

- Permissions: Manage Channels, Manage Roles, View Channels, Send Messages, Embed Links, Attach Files, Read Message History, Pin Messages (a separate permission since 23 February 2026; Manage Messages no longer allows pinning).
- Gateway intents: Guilds and Guild Members. Guild Members is privileged: enable it in the Developer Portal so the reconciler can read role membership.
- The bot's role must sit above every team role in each server.

**Notifications**

- Reminders in the match channel when no time is agreed by mid-week, and 24 h before the deadline.
- A staff alerts channel per server receives results waiting for validation, disputes, team requests with Approve and Refuse (and their reminder before the deadline, pinging the staff role), replay mismatches, stitch reviews, unregistered players in replays and reconciler errors.

## 7. Website

The website is the main tool of the platform (section 3): the public face of every league (standings, fixtures, brackets, stats, rules), the workbench for everything Discord can't carry (registration, mercato, uploads, stat sheets), and a second way to do every action the bot offers, such as reporting and confirming a result, validation, forfeits, sanctions, team staff and league channels.

**Authentication**

- Discord OAuth2, scope `identify`. The callback maps the Discord user ID to `player.discord_user_id`, creating the player if needed.
- Session: signed, `httpOnly`, `SameSite=Lax` cookie holding the player ID; 30-day expiry. POST forms also carry a CSRF token.
- Roles are read on the server, never taken from the client. Team roles come from the database (`team_staff`, roster entries). League staff are the members holding the staff role in the league's Discord server: the server asks the bot, and caches the answer for about a minute, so Discord stays the only staff list and the website and the bot always agree (maintainer, 14 November 2026).

**A platform, not one group's site** (maintainer, 16 November 2026)

Ligo is a tool for esport leagues with divisions that happens to host MLB Group and its four leagues first; other organisations, leagues and teams that only record scrims will use the same instance. The website is built for that from the start:

- `/` is Ligo's home: one tab per game, each listing its running public competitions and today's and live matches; a logged-in user also sees their own teams and matches at the top. A game's home lists running competitions (organisation, status, size), today's and live matches, latest results and recruitment; it ranks no teams across leagues.
- The game is an entry point and a filter, not a level of the hierarchy: breadcrumbs read Ligo › organisation › competition › season › division › match, with the game shown as a label.
- Competition routes carry the organisation, `/:org/:comp/:season`, since two groups may pick the same competition slug; a custom domain later drops the `/:org` part. Clubs, teams and players stay global (`/clubs/:slug`, `/teams/:slug`, `/players/:slug`): a club may play in several groups' leagues, or in none. The website moved to this form in phase 3f-5 (18 November 2026): the old `/c/:comp/...` addresses redirect for good (301) to the first competition with that slug, and the seed's organisation became MBL Group (`mbl-group`, migration 0022), so LFR's pages are under `/mbl-group/lfr`. The name was a typo: phase 3h renames it **MLB Group** (`mlb-group`, migration 0026), and `/mbl-group/...` redirects there for good. The season route takes any third word, so it is registered after every other route, and an organisation cannot take a slug the site's own routes start with (`RESERVED_ORG_SLUGS`: `matches`, `teams`, `staff`, the game homes and the others; checked when organisations are created in phase 3h, and a test keeps the list complete).
- Every competition belongs to an organisation; a league on its own is an organisation with one competition. Creating a league only asks for the organisation's name, logo and description.
- Every public competition is listed, ordered by activity; a "verified" mark for organisations comes later.
- Ligo's logo is at the top left of every page and its name and logo are always in the footer. A competition's identity (logo, theme colours) shows in its own bar; custom domains and themes (section 18) come later.
- The global header holds the game switcher, search, today's matches, recruitment, language and login. Side columns show only what belongs to the page they sit on.
- **Light and dark** (maintainer, 12 December 2026; M-65): the website follows the system's setting by default, and anyone, logged in or not, can choose light or dark by hand. The images for Discord and social media came in both looks until 17 December 2026; they now all have the stream's (section 11). A team or a club may add a logo for dark backgrounds; without one, its logo is shown as it is. Nothing is ever drawn behind a logo: one that would vanish on the background, dark or light, is adapted instead (maintainer, 15 December 2026; it was a light tile until then).
    - As built (step 1, 12 December 2026): every colour of `site.css` that changes holds both looks in one token, `light-dark(light, dark)`, and `color-scheme` picks one. A league's colour used as a line or text goes through `--league-ink`, lightened in the dark look. A test checks that every colour token has a dark value unless it is the same in both on purpose, and the contrast of text and state colours in both looks.
    - As built (step 2, 12 December 2026): a switch in the top bar (same as the device, light, dark), hidden until `static/theme.js` runs. A choice is kept in the `ligo_theme` cookie (`light` or `dark`, a year, `SameSite=Lax`), with no form, so it works logged out; the server reads it and sets `data-theme` on `<html>`, so the page is drawn in that look from the start, and ignores any other value. Pages are sent `no-store`, so a page drawn for one viewer's choice is never cached for another.
    - As built (step 3, 12 December 2026): `team.logo_dark_key` and `club.logo_dark_key` (migration 0048), sent on the team's or club's settings, by whoever may change its logo, audited (`team.logo_dark`, `club.logo_dark`). A team's dark version needs a logo of its own (else it shows its club's, whose dark version the club gives); it is removed when the logo it belongs to changes. Pages carry both images (`/logos/x.png` and `/logos/dark/x.png`, the hidden one lazy, so not loaded) and the stylesheet hides the other look's. `/logos/dark/x.png` answers with the dark version of whoever has logo `x`, or else logo `x` itself, so no page query needs the dark key.
    - As built (step 4, 12 December 2026): `DARK_THEME` in `@ligo/render`, from the website's dark tokens; an image input's `look` picks it. In the dark look a league keeps only its own colour (`accent`, `onAccent`): its other colours were chosen for the light look. `accentInk`, the league colour as text or a line (points, labels, the champion's zone), is the accent in the light look and lightened in the dark one; Ligo's mark turns to a white square with a charcoal L, as the website's footer. Light pictures are drawn exactly as before. `loadLogos` takes the database for a dark picture: each logo's dark version, else the logo itself; the league's own logo has no dark version yet (planned, maintainer, 12 December 2026). The images page has a light/dark switch (`?look=`, the league's setting by default); `theme_json.look` (light by default, in the competition's settings) is the look of the pictures the bot posts by itself (a result, `/standings`). Replaced on 17 December 2026 by the stream's look, the only one (section 11): the switch, the setting and the light pictures are gone, and a stored `theme_json.look` is ignored.
    - Logos without a tile (15 December 2026): `logoOn` in `@ligo/render` measures what a look's background hides of a logo. Most logos come back untouched, as does a picture that fills its own rectangle. When at least 35% of a logo vanishes, its lost parts take the opposite tone if they are one flat black, grey or white (W Mates' white W turns charcoal on a light page); otherwise the logo keeps its colours and those parts get a thin outline. White enclosed in colours, such as the band of LFR's flag, stays white. `/logos/light/x.png` and `/logos/dark/x.png` serve the result to pages and stream scenes, `loadLogos` gives it to the pictures, and it is kept in memory by look and logo key. `/logos/x.png` stays the file as sent.
- **A player in several games** (maintainer, 16 November 2026): one page per person, one tab per game (`/players/vexo/r6`, `/players/vexo/valorant`). The header and the career are shared; each tab shows only its game's teams, matches and stats. A game the player never played officially has no tab.
- **Only what a game has:** pages show a section only when the title declares it (section 12). A Rocket League match has no Veto tab, no map card and no character table; its player tab is goals and assists per game and per season.
- **What a player page shows** (maintainer, 19 November 2026; M-42): every account has a page, even an empty one; addresses are unique across Ligo (migration 0028). It shows each game account's in-game name and rank, marked as declared unless verified, never the Ubisoft profile ID, birth date, Discord ID or email. The career lists the player's season lineups (game, competition, season, team, division, rank). Matches are only those a stat sheet, later a replay, names the player in, so a game gets its tab once the player has such a match; a player without stats consent has their matches and team results listed with no figures on this page, while each match's page still shows them (a match's scoreboard is part of its result; M-36).
- **Player photos:** optional, uploaded by the player on `/me`, shown on the player page and rosters; a default image stands in otherwise. Only Ligo's own staff remove a photo; a league's staff cannot, but anyone can report one to Ligo's staff.
- **Game art:** Ubisoft allows its map and operator images on a site that reports matches, paid or not; it forbids them on merchandise sold and for AI training (checked by the maintainer, 16 November 2026). R6 uses them for map cards in the veto, the map banner of a played match, operator icons in rounds, and the player and team pages; each title supplies its images in `packages/titles`, with a text fallback.

**Pages**

| Route                          | Who                     | Content                                                                                                                        |
| ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `/`                            | everyone                | One tab per game: the game last chosen (a cookie), else the first with a running season (12 December 2026)                    |
| `/r6`, `/valorant`             | everyone                | A game's home: its competitions with their current season, its latest results; the header's game switcher leads here          |
| `/:org/:comp/:season`          | everyone                | Standings per division and region, fixtures by week, latest results                                                            |
| `/:org/:comp/:season/bracket`  | everyone                | National playoffs, barrages, Coupe de France                                                                                   |
| `/:org/:comp/:season/leaders`  | everyone                | Leaderboards per metric, with coverage                                                                                         |
| `/:org/:comp/rules`            | everyone                | Current rulebook version, with history; its staff publish a new version from `/:org/:comp/rules/new` (Markdown, raw HTML shown as text) |
| `/teams/:slug`                 | everyone                | Roster, staff, results, team stats                                                                                             |
| `/teams/:slug/history`         | everyone                | Every change of the team, its players and staff, latest first; the team page shows the latest 10                                         |
| `/players/:slug`               | everyone                | The person once (photo, clubs and teams in every game, game accounts and declared ranks, career, awards), then one tab per game played; opens the game of the latest official match (phase 3i; photos and awards later) |
| `/players/:slug/:title`        | everyone                | One game's matches and stats, built from the title's metric schema: season totals, game log, splits the title has (map, side, character); figures for consenting players only. `:title` is `r6`, `valorant`, `rocket-league`, `lol` or `cs` (phase 3i; sides and characters with replays) |
| `/matches/:id`                 | everyone                | Score per game, scoreboards, round timeline when replays exist                                                                 |
| `/register`                    | team owners             | Team registration form, filed as a request                                                                                     |
| `/teams/:slug/manage`          | team officials and staff | The team's settings in tabs (M-54): identity (name, tag, colours, logo, description, stream channel; owner, managers and staff change them, a coach sees them), players (`/players`), officials (`/officials`, handing the club over and leaving at the bottom) and requests (`/requests`, not for a roster in no competition). A Settings button on `/teams/:slug` leads there for its owner and managers. Every tab shows what the roster still has to do in its season under way (M-58) |
| `/clubs/:slug/manage`          | club owner and managers, the group's admins | The club's name, city, legal status, links, team Discord, default colours and logo (M-54); a Settings button on `/clubs/:slug` leads there |
| `/teams/:slug/mercato`         | officials who manage the players, staff | The season's lineup (blocked players shown), role and captain changes at once, mercato moves filed and withdrawn, with the moves counted and the limit; staff apply exceptions there (phase 3f) |
| `/matches/:id/upload`          | match players and staff | Replay uploader (browser parsing), MOSS and screenshot uploads; the map veto lives next to it at /matches/:id/veto             |
| `/matches/:id/stats`           | team staff and staff    | Manual stat grid                                                                                                               |
| `/matches/:id/games/:n/stitch` | team staff and staff    | Re-host review                                                                                                                 |
| `/help`                        | everyone                | The frequent questions (getting started, running a team, matches), then each league's rules as its settings say: result validation, lineup, officials, mercato, times and extension, points and forfeit score, stats consent, MOSS, replays, with its rulebook and Discord invitation; linked from the header, the to-do lists and the bot's `/help` (M-58) |
| `/me`                          | logged-in player        | Linked accounts, nationality, stats consent; on top, what the player and the rosters they act for still have to do (M-58) |
| `/staff/*`                     | staff                   | Validation queue, requests waiting (registrations, mercato, team officials), sanctions, forfeits, accreditations, unknown players, jobs, rules versions; on `/staff`, the rosters to remind, by what each still has to do (M-58) |
| `/staff/sanctions`             | staff                   | Each team's status, forfeits and automatic exclusion, the season's sanctions; give a sanction, exclude, reinstate on appeal, switch the automatic exclusion (phase 3f) |
| `/staff/moves/:id/approve\|reject` | staff                | A mercato move waiting, listed on `/staff`: approved, or refused with a reason; also the Validate and Refuse buttons of its staff queue post (phase 3f) |
| `/staff/mercato`               | staff                   | The season's mercato windows: open one (dates in the league's time zone, limit and block from the settings), close it early or cancel it; announced in `#mercato` (phase 3f) |
| `/:org/:comp/discord/channels` | staff                   | The channels the bot posts in (staff queue, schedule, results, results per division), chosen among the league server's text channels, as `/league channel` does (phase 3f) |
| `/evidence/:id`                | staff and the match's teams | A score screenshot the server kept; never public                                                                           |
| `/admin`                       | logged-in user          | The organisations the user owns and the competitions where they are staff; linked from the header for an organisation's owner, from `/me` for owners and staff, and from each competition on `/staff` (phase 3h) |
| `/orgs/new`                    | whoever may manage a Discord server where the bot is | Creates an organisation; its creator owns it (phase 3h, M-20) |
| `/admin/:org/new`              | organisation owner      | Creates a competition: game, name, slug and participant mode, fixed afterwards; settings from defaults (phase 3h) |
| `/admin/:org/:comp/rules`      | organisation owner, competition staff | The competition's rules: the points and tie-breakers new seasons copy, map score, veto, promotion, registration, mercato, stats, dispute reasons (phase 3h) |
| `/admin/:org/:comp/seasons/:id` | organisation owner, competition staff | A season (created at `…/seasons/new`): name, dates, points and tie-breakers, forfeit scores and thresholds under the scoring lock (M-40), map pool; its status, forward only (phase 3h); closing asks first, with the season's last day and its matches without a result, since it cannot be undone and deletes the match channels (maintainer, 23 November 2026). Only the website closes a season, never Discord |
| `/admin/:org/:comp/seasons/:id/schedule` | organisation owner, competition staff | Each division's round robin: a draft (preview, reshuffle, weeks off, the warning when the last week passes the season's end), then publish; a published schedule is not generated again (phase 4, M-45) |
| `/admin/:org/:comp/discord/sync` | organisation owner, competition staff | What the reconciler would change in the league's server (dry run, shown even before management is on), then apply it; team roles created or linked (phase 4, M-46) |
| `/admin/:org/:comp/seasons/:id/divisions/:division` | organisation owner, competition staff | A division (added at `…/divisions/new`): name, kind, level, region, Discord category prefix, results channel among the league server's text channels, where the bot posts a notice first (phase 3h); the division's staff role among the server's roles (phase 4, M-05) |
| `/admin/:org/:comp`            | organisation owner, competition staff | The competition's general settings: name, result validation, scheduling, team requests, team roles (phase 3h); the Discord server: management on or off, team role and channel names, when match channels open and are archived (phase 4) |
| `/admin/:org`                  | organisation owner      | Name, language, description, Discord invitation, logo, handover, its competitions (phase 3h) |
| `/admin/ligo`                  | the Ligo admin          | The admin's changes, newest first, from the audit log by its actor, with each one's before and after; to anyone else the page does not exist (M-57) |
| `/admin/ligo/games/:title`     | the Ligo admin          | A game's maps: name, picture (PNG, JPEG or WebP), cinematic for the stream (MP4 or WebM, 80 MB, `game_map.video_key`), retired; each season's map pool picks from them (12 December 2026). The operators' icons, and their large pictures for the MVP scenes (`operator_art`, 1 MB each, sent in bulk and matched by file name, 17 December 2026) |
| `/admin/*`                     | organisation owner; competition staff for their competition | The admin panel: organisation, then each competition, then each league (division), with their settings and Discord setup (phase 3h) |

The team workspace, recruitment and awards pages are listed in section 17.

**Admin panel** (maintainer, 14 November 2026)

Every setting of a league, Discord included, can be changed on the website; the bot's setup commands stay as quick access. The panel follows the data model: an organisation (for example MLB Group), its competitions (LFR, LFV, LFRL), then each competition's leagues (Ligue 1, Ligue 2):

- **Organisation:** name, language, its competitions, its Discord servers.
- **Competition:** the ruleset and scheduling settings (points, tie-breakers, forfeits, veto, map pool, deadlines, requests), the linked Discord server, its staff role, and which channel does what (staff queue, schedule, results, mercato).
- **League (division):** name, size, zones, results channel, and from phase 4 its Discord category, channel template and team roles, created by the reconciler.

Each phase adds its own settings to the panel as it adds them to the bot.

Who opens what (maintainer, 19 November 2026; M-20, M-05, M-40):

- **Creating an organisation:** any logged-in user who may manage a Discord server where the bot is installed (owner, or Manage Server). The server is only checked, not stored on the organisation; each competition links its own server afterwards on `/:org/:comp/discord`. The creator becomes the organisation's **owner**, stored in Ligo, and may hand ownership to another account. The organisation may give a Discord invitation of its own (optional, checked with Discord). Its slug cannot be one of `RESERVED_ORG_SLUGS`. MLB Group's owner is set by migration 0026.
- **Organisation level:** its owner, for the organisation and every competition, season and division in it.
- **Competition level:** the organisation's owner and the competition's staff (the staff role of its server). The competition's Discord server itself stays with whoever may manage it in Discord (M-20, 15 November 2026). Fixed once the competition exists: its slug, game and participant mode.
- **Division level:** the competition's staff, and the division's staff role from phase 4 (M-05). The services' staff check (`requireStaff`) takes what an action is about (a match, a team of the current season, a team's request) and lets that division's role in; without it, only the league's staff role passes. A cup match has no division, so it stays the league staff's. `/staff` and `/staff/sanctions` show a division's staff their divisions only, without registrations or mercato moves; the admin panel stays closed to them.
- **Seasons and divisions** are created in the panel (season: name, dates, status, settings; division: name, kind, level, region, category prefix, results channel). Their schedules come with phase 4. A season's status only moves forward (registration, active, cup, closed).
- **Scoring lock (M-40):** points, tie-breakers, forfeit scores and forfeit thresholds change the standings already played, because standings are computed. Once a season has a counted result (validated or forfeit), they cannot change for it, except by the organisation's owner, with a reason. Every other setting can change at any time. Every change writes `audit_log`.

**The league's Discord server** (maintainer, 15 November 2026). Every league has its own Discord server, and the bot must be in it. `/:org/:comp/discord` sets the server, its staff role and its public invitation link. Rights come from Discord: whoever may manage the league's current server (its owner, or the Manage Server permission, Administrator included) changes them, or moves the league to another server they also manage, where the bot is; the page links to the bot's install address for that. The invitation is checked with Discord: it leads to that server and never expires, since players follow it all season (M-30). The owner provides it; the bot does not create invitations, which would need one more permission. Moving to another server forgets the channels of the old one. League staff choose the bot's channels on `/:org/:comp/discord/channels`, among the text channels of the league's server only (a channel of another server is refused), with the same notice and audit as `/league channel`. A competition with no server yet is linked on the same page by its organisation's owner, to a server they manage where the bot is and that no other competition uses; once linked, only the server's own managers change it. `pnpm seed` gives LFR its first server, once.

**Clubs before any competition** (M-33, maintainer, 15 November 2026). Anyone logged in creates a club and its first roster at `/clubs/new`, in no competition, and owns the club; the club's officials add rosters at `/clubs/:slug/rosters/new`. Names and tags are taken at creation; the team's or club's officials change them later on its settings page (M-54), and its old address redirects for 30 days or until another team or club takes that name. A roster in no competition is managed on `/teams/:slug/manage` by its own officials, whose changes apply at once (no league staff to answer), within the rules of a request and the default limits of a roster's officials. Its own players (`roster_player`, up to 10, a group setting, M-34) join from its invitation link (`/invite/:id/:token`) with their own account once their R6 account and nationality are on `/me`; they leave from `/me`, and the officials who may add officials remove them and renew the link. The list stays open all year, as a preparation; only the lineup of a season under way (`roster_entry`) follows the mercato (M-35). A registration then enters one of these rosters. The public team page shows the lineup of the latest season the roster has one in; while it has none (a team invited to the cup, or players who joined but are not registered yet), it shows the roster's current players instead, marked as not yet registered (maintainer, 2 December 2026).

**Registration** (replaces the rulebook's form posted in the registration channel)

- **Team:** the club and its roster are created first, in no competition (`/clubs/new`, M-33): name, city, status (association, association 1901, company, amateur), transparent PNG logo, 2 to 5 colours (each chosen with a colour picker), social links, team Discord, whether the team can stream on its own; its officials are set up on its page. The registration names one of these rosters, which an official who manages its players registers.
- **Players:** 5 players and up to 2 substitutes (`ruleset.registration`). Nobody declares another person's data (maintainer, 14 November 2026): each player joins the roster from its invitation link with their own Discord account, and the roster's officials pick the lineup among its players (M-33). Each player keeps their own R6 account on `/me`: Ubisoft name, `profileID` when they have it, and rank, which they keep up to date themselves; Ligo looks no rank up elsewhere (M-28). Nationality and stats consent are on `/me` too. The filer, or any other official who may register the roster (owner, club managers, managers; not the coach), then sets starters, substitutes and the captain, and may withdraw the registration (maintainer, 15 November 2026).
- **One competition, one roster:** a player may be on rosters of several teams only if those rosters play in different competitions; every division of a competition counts as one, since promotion and relegation join them. This is a hard rule, not a setting: such a player cannot be picked in a lineup, and staff refuse a team's entry for it (O-29).
- **Captain:** a starter, chosen with the lineup, changed at once on the team's settings (or its mercato page). A team invited to the cup without a place names its captain in the season's lineup the same way (M-59). When the captain cannot play a match, the officials or the captain name another starter or substitute of the roster captain for that match, until the result is reported; the usual captain keeps acting too (O-30, O-30b, with M-19). The stand-in is named on the match page (phase 3e, `match_captain`), acts in that match only, like a captain (times, veto, reports), is mentioned for it, and names nobody. Actions taken on the website are announced in the league's schedule channel, mentioning the other side, with the bot's buttons (M-32).
- **Who may play:** `registration.min_age`, counted on the season's first day (16 in LFR; O-31). Each player gives their birth date on `/me`; nobody else sees it, and staff see only whether the player is old enough (O-33). Other leagues need more conditions as settings, to build when they come (M-31): the Benelux league asks for players aged 18 or older, at least 3 starters living in the Benelux, PC only, and a club based in the Benelux.
- **Discord server:** each player of the lineup is a member of the league's Discord server before staff can approve; until then, the registration's page shows the server's invitation link, set on the league's Discord page (M-30).
- **When it closes** (maintainer, 13 December 2026): registration stays open while the season's status is `registration`, unless `registration.close_days` is set: it then closes that many days before the season's first day, in the league's time zone, and the form says until when it is open (LFR: 7). Staff still approve the registrations filed before.
- **Lineup changes:** allowed until `registration.lineup_lock_days` before the season starts, then through the mercato: in its windows, or at any time when the league's mercato is always open (M-29, O-35; 0 days in LFR for now, O-32).
- **Invitation link:** the roster's, `/invite/<invitation>/<token>`, where the token is an HMAC of the invitation's row and a random nonce under the server's secret, with its own purpose. It is never stored: its officials see it again on the roster's page, and a new nonce voids the old link. It expires after the group's `rosters.invite_days` (7). Registrations filed before M-33 had their own link (`/join/…`), withdrawn by migration 0019.
- **Rules acceptance:** the manager accepts the current rulebook version ("lu et approuvé"), stored with `rules_version_id` and a timestamp, replacing the signed page. A later version needs no new acceptance (maintainer, 13 December 2026): staff announce it on Discord with its main changes, and a team that does not contest it there is taken to accept it. Season 4's registration opens with a base rulebook (`docs/rulebook-s4-base.md`), replaced by the full one once the teams' questionnaire is answered.
- **Stats consent:** no longer a separate choice (maintainer, 16 November 2026). Ligo's Privacy Policy and terms of use say that the platform publishes players' stats, and accepting them is required to create an account, so every registered player has accepted it. The acceptance is stored with the policy version and a timestamp, like the rulebook's. Withdrawal, players seen in replays without an account, and players who joined before the policy are M-36.
- **Division:** a new roster usually starts in Ligue 2; when a place is still free in Ligue 1 after promotion and relegation, staff may place it there, only if its RCS ranking and track record show the level, and otherwise it goes to Ligue 2's next team; no team is pushed out for a stronger one (O-38, maintainer, 11 December 2026). A roster that does not come back loses its place and registers again like a new one (O-26). Staff choose the division when they approve.
- **Status:** a registration is a `registration` request, which staff see as soon as it is filed, without a notification (M-29). Incomplete submissions are frozen until fixed, as the rulebook says; staff approve, which gives the roster its slot and the season's roster entries (the club and roster exist already, M-33), or refuse with a reason. Approval also checks the roster's officials against the league's limits.

**Mercato** (O-35 and M-22, maintainer, 16 and 19 November 2026)

A league decides how strict its mercato is: a small league may let teams change players at any time, a competitive one only in announced windows. Everything below is a setting of `ruleset.mercato`, as lenient as possible by default, so any level of competition can be played (M-22).

- **When:** `mode` is `open` (moves any time during the season; the default), `windows` (only while a `mercato_window` is open; LFR) or `none` (no mercato, below). Tournament staff open a window and choose how long it lasts. Until `registration.lineup_lock_days` before the season starts, lineups change freely, without a move (M-29).
- **How many:** a window has `max_moves_per_team` (null: no limit) and `lock_hours`, filled from the settings `max_moves_per_team` (default null; 3 in LFR) and `lock_hours` (default 0; 24 in LFR) when staff open it, and editable there. In `open` mode the same two settings apply to the whole season. A team's count is its pending and approved `roster_move` requests in that window, so it cannot file more than it may get.
- **LFR from Season 4** (O-41, maintainer, 12 December 2026): no mercato (`none`). At this amateur level a team cannot promise its players stay all season, so windows and move counts only get in the way. Two guards instead, both settings, off by default: a player who joins a roster during a season under way plays only `lock_hours` later (24 in LFR), in any mode; and a player plays for at most `max_rosters_per_season` rosters of the competition in a season (null: no limit; 2 in LFR), the count starting again at the points in `roster_count_resets` (`cup`, and `mid_season`, once every team has met every other once, which only exists with two matches each, O-37). Not built yet.
- **No mercato** (`mode: 'none'`, maintainer, 4 December 2026; M-56): while a roster plays a season under way, its own list (`roster_player`) is that season's lineup. A player who joins the list by its invitation link enters the lineup at once as a substitute, unblocked, once they meet the league's player conditions (`playerGaps`) and play for no other roster that season; one who leaves the list, or whom an official removes, leaves the lineup, the captain last. The list's size (`rosters.players_max`) is the only limit; starters, substitutes and the captain change on the players' tab of `/teams/:slug/manage`, which shows the list with each player's place. No move is filed; staff exceptions still apply. Turning the mode on in the rules lines every roster's list and lineup up once (`lineup.align` in the audit log): list players enter the lineup, lineup players join the list. A stop-gap for the cup of LFR's Season 3, until the players' arrival is redesigned.
- **Public history** (maintainer, 15 December 2026): `/teams/:slug/history` lists every change of a team's people, so anyone can follow a roster, the RCS included. It is read from the season lineups (`roster_entry`), the role changes in `audit_log` and the stays of the team's and club's staff, so it is complete without a mercato too. Each day is told by what it changed: someone in and out the same day does not show. It never says who made a change or why. A change of the team's own list between seasons shows with the next season's lineup, not before. It also tells what changed about the team itself, from `audit_log`: name, tag, logo, colours (its club's while it has none of its own), its club's name, its places in divisions, a place given to or taken from another team, exclusions and returns. A description or a stream address is only said to have changed, never the old one. A team placed without registering on Ligo is dated by its season's start. The staff of the league the team plays in, or last played in, may hide a line, such as an offensive old name, and show it again, both audited (`team_history_hidden`, migration 0061); the team's own officials may not, since the history is there for others to check. Still to come: its past results.
- **What a move is:** one player out, one player in, or a swap (one out, one in), which counts once and reads "X a remplacé Y" in the history. A starter becoming a substitute, or a new captain, is no move: it applies at once at any time, within the lineup's limits, and stays in the team's history. The captain cannot be moved out; the team names another captain first.
- **Consent:** nobody is claimed by a team they do not want to play for. The incoming player is one of the roster's own players (`roster_player`), who joined through its invitation link with their own account (M-33); the move picks among them. A player moved out has no say.
- **Transfer:** a player in another roster's lineup in the same competition leaves it when the move is approved (one roster per competition). The move counts for the receiving roster only; the old one is told and loses no move.
- **Block:** every incoming player starts `lock_hours` after approval (`roster_entry.valid_from`): until then they are listed but neither play nor act as captain. It stops a player from jumping between teams in a mid-season window to carry them.
- **Moves inside a club** (M-22): `intra_club_moves` is `counted` (an ordinary move; default and LFR), `free` (no window needed, not counted) or `closed` (refused). **Loans** are planned: an academy player standing in for some matches of the club's main roster, without leaving the academy. They need each match's lineup, so they come with phase 5 at the earliest.
- **Approval:** each move is a `roster_move` request, answered as `ruleset.requests.approval.roster_move` says (`staff` by default: approve, or refuse with a reason, on `/staff` or with the buttons of its staff queue post). Approval re-checks everything, ends the outgoing player's roster entry, starts the incoming one after the block, and posts the move in the league's `#mercato` channel; whoever asked is told directly, and so are the officials of the roster a transferred player left, with a note when it lost its captain. The season page lists the approved moves, never their reasons; a team's history tells them as arrivals and departures. Discord roles follow through the reconciler, and the `roster-move` image comes in phase 4.
- **Exceptions:** staff may apply a move themselves at any time, window or not, with a reason. It is audited, posted in `#mercato`, and not counted against the window's limit (O-35).
- **The form** carries what the rulebook asks (Ubisoft name, Discord account, nationality, rank, old and new team), read from each player's own page, not typed by the officials.

**Manual stat grid** (M-39, maintainer, 19 November 2026)

- `/matches/:id/stats`: one tab per game. Rows are the side's season lineup at the match's time; columns are the title's manual metrics (section 9). A row left empty means the player did not play that game.
- **Who enters:** a team's officials and captains (the match's stand-in captain included) enter their own side, which stands at once. A team may enter the other side too; that side then waits for its own officials or captain to confirm it. League staff enter or correct any side at any time. Every change is audited.
- **Checks:** each player's values must be possible, from the game's score (R6: rounds played ≤ the game's rounds, kills ≤ 5 × rounds played, deaths ≤ rounds played, headshots ≤ kills); these block saving. The check across sides (one side's kills ≈ the other's deaths, within `ruleset.stats.kills_deaths_tolerance`, 3 by default) only warns the two teams and staff: the other side may not be entered yet, and a death is not always a kill.
- **Until when:** `ruleset.stats.entry_days` after the result is validated; null (the default, LFR too) for no deadline. Staff can always correct.
- **How:** a plain HTML table of inputs that works without JavaScript; htmx asks the server to check the values as they are typed, with the same TypeScript checks as on saving; a short script fills the grid from rows pasted from Excel or Google Sheets (tab-separated). No Preact island and no build step here (maintainer, 19 November 2026).
- Saving a side records who played in the match's `lineup` and sets the game's `stats_source` to `manual`.
- Replay data always wins over manual data for the same game: once a game has replay stats, its grid closes.

**Performance and privacy**

- Public pages render on request and are cached by a data version counter (ETag), invalidated on validated results.
- The rulebook's image-rights clause covers results, standings, team names and logos, but not individual player stats. Player stats are covered by Ligo's Privacy Policy and terms of use, which every account accepts (maintainer, 16 November 2026; M-36). Publish a player's own stats (player pages, leaderboards, awards, the `/stats` card) only with `stats_consent_at`, and honour deletion or anonymisation requests from `/me` (GDPR). A match's scoreboard, every player's figures in that match, is part of its result and is shown without that check (maintainer, 3 December 2026; M-36): it still names a person, so the Privacy Policy publishes it on another basis than consent (the league's legitimate interest in publishing its results, to confirm with whoever writes the policy), and a player who objects is handled by staff, who anonymise their name in it.

## 8. Replay pipeline

Replays are parsed in the uploader's browser by a WebAssembly build of the title's parser. The browser sends compact JSON right away and, for R6, uploads the raw files in the background so the server can re-parse them with the same module and verify the JSON.

**Why parse in the browser**

- 100–170 MB per R6 map becomes 6–8 KB of JSON per round before anything leaves the PC.
- Instant feedback: map, lobbies, players and round winners show before any upload, and wrong folders are rejected on the spot.
- The server does almost no parsing work.

**Trust model** (the browser's output is under the uploader's control)

1. **The result of record** is the reported, confirmed and staff-validated score with its screenshot. Replays add stats and cross-check the score; they never decide a result alone.
2. **Cross-checking:** two recordings of the same lobby, one per team, must give each round the same winner (M-51: lag changes the rest). A difference flags the game.
3. **Raw verification:** every JSON carries the SHA-256 of its source file.
    - For R6, raw files upload in the background (`raw_upload: 'always'`), because the game deletes replays beyond 12 and a later request often fails.
    - The worker re-parses each raw file in Node with the same WebAssembly module: equal output → `verified`; different → `mismatch` and a staff alert.
    - Until then, the game's stats show as unverified.
4. **Pinned parser version:** the WebAssembly file name carries the parser's build hash. The server only accepts JSON from versions it lists, and the page reloads the module otherwise.

**Upload flow**

1. The player selects their `MatchReplay` folder or drags in `Match-*` folders. The page preselects folders whose name timestamp falls inside the match window.
2. A Web Worker loads the title's parser and handles the files one at a time:
    - `File.arrayBuffer()`;
    - parse;
    - SHA-256;
    - normalise with the same TypeScript code the server uses (`packages/titles/<title>`).
3. The page shows the lobbies found, map, players matched to lineups, unknown players and round winners. The player confirms.
4. `POST /api/replays` sends each file's name, size and SHA-256 with the parser's own JSON and its version. The server reads that JSON with its own normaliser (the league's trade window, so the browser's facts are never taken as sent), stores one `replay_file` row per round (`unverified`, with `recorded_side` from the recording player's account), and queues `stitch_game` for the match. As built (5-8, `apps/server/src/services/replay-uploads.ts`, `web/replay-api.ts`):
    - JSON from this site's pages only, with the session's CSRF token in an `X-CSRF-Token` header; at most 64 files and 2 MB per request.
    - Who: the side's players (its roster's list, the season's lineup or the match's), officials and captain, and league staff (including the division's). A match forfeited or annulled takes none.
    - Another parser build: 409 with the current version, and the page reloads the module.
    - Per file: refused when not a `.rec`, unreadable, not a Bomb round, or already stored for another match. Which of the rest are taken is a setting, `replays.accept` (maintainer, 10 December 2026; M-64): `any` (the default), all of them, since most players never declare their Ubisoft account and are linked afterwards; `match`, those with `replays.min_known_players` players of one of the match's teams on a side, or recorded around the match on one of its maps; `known`, the first of these only. A file sent again for the same match answers with the stored row, so a teammate can still upload its raw file.
5. `POST /api/replays/sign` returns presigned R2 PUT URLs (on a machine without R2 settings, such as local development, the server's own upload route with a signed, short-lived token instead, so no development bucket is needed; maintainer, 23 November 2026). The browser uploads raw files 3 at a time with progress, and warns before the tab is closed. Each link is for one file (`replays/<match_id>/<sha256>.rec`, its exact size), for 10 minutes; at most 200 links per user and 400 per match in 10 minutes, and 60 API requests per user per minute. `POST /api/replays/stored` then names the files sent: each one whose object has the declared size is marked `stored` and enqueues `verify_replay` (5-8).
    - As built (5-9): the page is `/matches/:id/replays`, linked from the match page for the people the API lets in. The island and its Web Worker live in `packages/uploader` and are bundled by the server with esbuild when it starts (`apps/server/src/web/uploader-bundle.ts`), with the parser build of `PARSERS_DIR`, so a release never serves another parser than its own; the `.wasm` file is served at `/parsers/<version>.wasm`, cached for good. The page receives each known account as its SHA-256 only, never the profile ID (M-42), and the browser compares the accounts it reads with them. Folders recorded from 2 hours before the match time to 8 hours after (or within the match's week when it has no time) are ticked by default. The page's policy adds `'wasm-unsafe-eval'` and R2's address (`connect-src`); every other page keeps the default. Links are asked for 6 files ahead and stored files reported 6 at a time, so a best-of-five stays far under the API's limits; a refused link is asked for again once.
6. The same page takes the MOSS files, one per player who played (the player, or a team official for them), and score screenshots, stored under `evidence/` in R2. MOSS is visible to staff only, never in Discord (M-47): Discord's attachment limit is below a usual MOSS file. They are only kept in case of suspected cheating: every MOSS file of a season is deleted when staff close it, or earlier, `moss.retention_days` after its upload when the league sets it (null by default). Staff may hold a match's MOSS files during an investigation, with a reason, audited: held files stay until staff release them.
    - As built (5-10): the page lists the players whose file this person may send (their own, or their side's as an official or captain; staff anyone's), from the announced lineup (`apps/server/src/services/match-lineup.ts`, the match page's "Joueurs de ce match") or the stitched lobbies' players by profile ID. `POST /api/moss/sign` gives a link for a key made for that upload (`evidence/<match>/moss/<player>-<random>.zip`, a `.zip` at most 500 MB, 30 minutes; the server reads its first bytes once stored and drops anything but a zip) and `POST /api/moss/stored` keeps it, staff-only; a file sent again replaces the earlier one unless the match's files are held. The gate before validation is `apps/server/src/services/validation-gates.ts`, where the replay requirement joins in 5-11: a confirmation that would validate leaves the match `confirmed`, and the server's clock validates it once nothing is missing (audit actor `system`); staff validating or entering a result while files are missing write a reason, kept in the audit log; the Discord validate button sends staff to the match page for that. Staff download a file at `/evidence/:id` through a 5-minute signed R2 link. The clock deletes the files of a closed season, or past `moss.retention_days`, 50 a minute, keeping the rows (`deleted_at`) and one audit row per match; held matches are skipped.

**Server jobs**

| Job             | Trigger                            | Does                                                                          |
| --------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `stitch_game`   | segments of a game changed         | Build or rebuild the stitch plan, run checks, commit or request review        |
| `verify_replay` | raw file stored                    | Re-parse in Node with the WebAssembly module, compare with the submitted JSON |
| `render_images` | game committed or result validated | Match card, refreshed standings                                               |
| `reparse_game`  | staff command or parser upgrade    | Re-parse every stored raw file of a game and re-stitch                        |

The worker claims jobs with `UPDATE job SET status='running', locked_until=now+5min WHERE id = (SELECT id … WHERE status='queued' AND run_after <= now LIMIT 1) RETURNING *`; a running job whose lock ran out (its worker stopped) is claimed again. Failures retry after 1, then 5 minutes, and the third failure fails the job. The worker never talks to Discord: the server's clock posts each failed job once in the league's staff queue, with the match's page and the error (`job.alerted_at`, migration 0034). The same work waiting twice (same kind and payload, not yet claimed) is queued once (`packages/db/src/queries/jobs.ts`, `apps/worker`, 5-7). In production the worker runs from the server's image with its own command, limited to one CPU and 1.5 GB of memory.

**From files to a game** (server, TypeScript, on JSON)

1. **Validate:** game mode Bomb; a match type other than a custom game is accepted with a warning.
2. **Group into segments:** a segment is (game, `lobby_id`), assigned to the game of its map (the parser's name matched to the pool's, `ClubHouseY10` → Clubhouse). A map outside the match, or one two games share, leaves the lobby to staff (`packages/core/src/replay-groups.ts`). A game's map comes from the veto on Ligo; without it, a best of 1 takes the one map its lobbies played, and a series' maps are named in its report (section 5), whose transaction stitches the match again.
3. **Merge recordings:** for each (segment, round number), keep one canonical file. A complete round (winner set) beats an incomplete one, then the first stored. Two complete recordings of a round with a different winner flag the game. Nothing else is compared: lag makes two players' recordings differ in order and timing (M-51).
4. **Resolve teams per segment:**
    - look up each side's `profileID`s in `game_account` and match them against the match lineups, or the season rosters;
    - a side is resolved when at least 3 known players agree (a parameter, `replays.min_known_players` from 5-5), and one side is enough: the other is then the match's other team, unless the players known on it are mostly the first's (maintainer, 10 December 2026; M-64). The same team on both sides is left to staff; every recording of a lobby is resolved, and they must agree;
    - staff link each unknown account to a player of the match on the review page (M-64, `apps/server/src/services/replay-accounts.ts`), once per player: their `game_account` is created or completed, `verified`, audited (`player.account_link`, `player.account_unlink`), and the season's matches that account played are stitched again. Only accounts of files the server has verified are offered; names only suggest a player. Where `replays.linked_by` is `teams` (the default; maintainer, 10 December 2026), each team does the same for its own players on the page it sends replays from, `/matches/:id/replays`: the people who may send that side's replays, for players who have no account yet, among the accounts not known as the opponent's (named by their hash, M-42), all on one side of the replays. Such a link is not `verified`, like a profile ID the player types: the player may change it, and staff undo it. While a side shows an unknown player, replay stats take nobody out of its lineup;
    - unknown or ineligible players (not on the roster, suspended, banned) go to the staff alerts channel, since playing with an unregistered player is an irregularity under the rulebook.
5. **Facts:** the normaliser has already produced per-round facts (section 9); they are written to `segment_round`, `round_player` and `kill_event`.

**Stitching re-hosted games**

A restart keeps the score, so the official map is the lobbies joined in order.

On the 38 maps of the test replays (pro events, Y11S1 to Y11S3), the plan gives every final score; 37 apply by themselves and the one re-hosted three times waits for staff (`packages/core/src/stitch.ts`).

1. Order the game's segments by the timestamp of their first round.
2. Draft the plan:
    - every complete round counts, in time order;
    - a round with no winner is void as `interrupted`;
    - rounds after the map was decided are void as `after_end`.
3. Run the checks:
    - same map in every segment;
    - no overlap in time;
    - the winner reaches the win condition exactly on the last counted round;
    - the side sequence fits the ruleset: in regulation a team attacks one half and defends the other, halves of `win_at − 1` rounds; overtime is not checked, since its first side is the league's choice and a re-host may restart it;
    - the number of lobbies minus one is at most the re-hosts allowed (O-14: one per team and map, so two, plus any staff granted; who called one is not in the replays);
    - the plan's score equals the reported score; before a score is reported the plan waits, and is built again when it is.
4. All checks pass: apply the plan and post a summary in the match channel, for example "Re-host detected: 2 lobbies, 4–2 then 3–3 → 7–5, 1 interrupted round voided".
5. Any check fails: mark the game `needs_review` and open `/matches/:id/games/:n/stitch`. That page offers a timeline of segments, a count or void toggle with reason per round, segment reordering, and "awarded round" entries (score only, no stats) for staff rulings.

Re-stitching rewrites only `game_round`; facts stay keyed by (segment, local round). The score inside a replay header is never used across segments.

As built (`apps/worker/src/jobs/stitch-game.ts`, 5-7), one `stitch_game` job takes a whole match, since its lobbies are sorted into its games together:

- `game.stitch_status` is `auto` when every check passed against the reported score, `needs_review` when a check failed or two recordings of a round disagree (check `recordings_agree`), and `none` while no score is reported yet: the rounds are written, and the next stitch (after the report) decides. Its checks are kept in `stitch_checks_json` for the review page.
- As built (5-11): a reported, entered or corrected score queues `stitch_game` again. A game stitched `auto`, or applied by staff, gets its replay stats (`stat.source = 'replay'`, verified; `packages/db/src/queries/replay-stats.ts`): each Ligo player's totals over the counted rounds, replacing the grid's, and the match lineup becomes the players the replays show. A game whose plan no longer applies loses them. The review page is one page per match, `/matches/:id/staff/replays` (staff of the league or the division): each game's checks, rounds and both scores, the lobbies with their files (recorded by each team, mismatches), the replays still owed, and the alerts. Staff apply a game's plan as it is (`staff`, audited `game.stitch_apply`), hand it back to Ligo (`game.stitch_reset`), set a lobby aside or take it back, and say which team called a re-host; each change stitches the match again. Per-round count or void toggles, segment reordering and awarded rounds are not built yet: staff set a lobby aside or validate the result with a reason. The worker writes `replay_alert` rows (migration 0035: a file `mismatch`, `unlisted_player`, `crossed_player`, a game `needs_review`, a lobby `unassigned`), once per match and key; the server's clock posts them in the league's staff queue, one message per match, with names only and the review page's link. The replay gate (`validation-gates.ts`, `replays.required`) wants, for each game not forfeited, a file each team's own player recorded (`recorded_side`) in a lobby stitched into that game. The match page lists each counted round's winner once the result counts and the stitch applies; the scoreboard has a KOST footnote (M-50).
- A best-of-one game without a map (no veto on Ligo) takes its lobbies when they all played one map of the pool.
- Each team's accounts are the season roster at the time of the match, plus its lineups. Rounds whose map, mode or file cannot be read are left out.
- Staff decisions stay: a game staff stitched by hand (`staff`) and a lobby staff ignored are never changed by a new stitch. An ignored lobby is in no game.
- `verify_replay` queues a new stitch when the server's reading replaces the browser's.

**Retention**

- Raw R6 files stay in R2 for at least one season after the match (re-parse after a parser fix, disputes, investigations); then delete them.
- Parsed JSON and facts are kept forever; duplicate files are rejected by `sha256`.
- As built (5-12): `replays.raw_retention_seasons` (1) is how many later seasons of the competition must be closed before a match's raw files go; the server's clock deletes them from storage, 50 a minute, sets `raw_status = 'deleted'` and writes one audit row per match (`match.replays_raw_delete`). A match whose MOSS files staff hold keeps its raw files too. `reparse_game` reads every stored raw file of a match again with the worker's build (a file that no longer reads is a `mismatch`, with an alert) and queues a stitch; staff queue it from the review page, and the worker queues it at start for every match with a stored file another build read. The result card (`packages/render`, template version 2) shows each side's kills, deaths and assists over the match's games when the public scoreboard has them at validation; the "best rated player" waits for a rating, which Ligo does not compute yet. Each result post with its picture is kept (`card_post`, migration 0036: channel, message, text, and the scoreboard drawn); when the scoreboard changes later (replays stitched, a stat sheet saved or confirmed), the server's clock draws the picture again and edits every post of the match's latest result, replacing the attachment. A corrected result's earlier posts, and posts of a closed season, are left as they are. `pnpm render:examples` draws every kind of picture from made-up matches into `design-proposals/screenshots/match-cards/`.

**Isolation**

WebAssembly modules have no file or network access unless given one. The server runs them in a Node worker thread with a memory cap and a 60 s timeout, so a malicious file can at worst kill that thread.

## 9. Stats

Stats live at two levels. Level 1 is one row per player, per game, per metric, for every title. Level 2 is round facts for R6 games with replays. Leaderboards read only level 1, and always sum first and divide last.

**Metric schema (in `packages/titles`)**

```ts
type Metric = {
    key: string; // 'kills'
    label: { fr: string; en: string };
    manual: boolean; // shown in the stat grid
    requiresRounds?: boolean; // only from R6 replays (KOST, SRV, entries...)
    min?: number;
    max?: (ctx: GameCtx) => number; // validation, e.g. kills <= rounds * 5
};
type Derived = {
    key: string;
    label: { fr: string; en: string };
    needs: string[]; // metric keys
    compute: (s: Record<string, number>) => number | null;
    format: "ratio" | "percent" | "signed";
};
```

Every stored metric is additive. Values shown as averages in game (Valorant ACS) are converted to totals at entry.

**Stat pages from the schema** (maintainer, 16 November 2026). A game's tab on the player page, the team stats and the leaders are one layout driven by the title's metric schema, not a page per title: season totals and derived metrics, the game log, splits by competition and season, and splits by map, side or character only when the title declares them (section 12). Sections that need round facts (R6 operators, sites, round situations) appear only where replays give them. A game with goals and assists only gets a short page, and that is fine. Adding a title adds no page code.

**R6 metrics**

| Key                               | Manual   | Replay | Meaning                                          |
| --------------------------------- | -------- | ------ | ------------------------------------------------ |
| `rounds_played`                   | yes      | yes    | Rounds the player was in                         |
| `kills`                           | yes      | yes    | Kills                                            |
| `deaths`                          | yes      | yes    | Deaths, including non-kill deaths                |
| `assists`                         | yes      | yes    | Assists from the scoreboard                      |
| `headshots`                       | optional | yes    | Headshot kills                                   |
| `rounds_kost`                     | no       | yes    | Rounds with a kill, objective, survival or trade |
| `rounds_survived`                 | no       | yes    | Rounds alive at the end                          |
| `opening_kills`, `opening_deaths` | no       | yes    | First kill and first death of a round            |
| `trade_kills`, `traded_deaths`    | no       | yes    | Trades given and received                        |
| `clutch_attempts`, `clutch_wins`  | no       | yes    | Last-alive situations and wins                   |
| `plants`, `defuses`               | no       | yes    | Defuser plant and disable completed; left out until the parser finds every plant (M-50) |

**R6 derived metrics:** K/D = kills / deaths (kills when deaths = 0) · KPR = kills / rounds · HS% = headshots / kills · SRV = rounds_survived / rounds · KOST = rounds_kost / rounds · entry = opening_kills − opening_deaths · trade diff = trade_kills − traded_deaths · clutch % = clutch_wins / clutch_attempts.

**Round fact definitions (R6)**

- **Event order** is the kill-feed array order. `elapsed_s` is the fork's `elapsedSeconds`: seconds since the action phase began, negative in the preparation phase, increasing across the plant (the fork tracks the countdown's restarts itself, so no round or defuser length is needed). It is null when the round's clock never started.
- **Opening kill / death:** the first `Kill` event of the round. A first `Death` event without a killer, or a first team kill, counts as an opening death only.
- **Died:** the player is the target of a `Kill` or the subject of a `Death` event. **Left:** a `PlayerLeave` event (only builds before Y9S1 record one). Both remove the player from the alive count.
- **Team kill:** the victim's death, and no kill for its author, as on the in-game scoreboard. It trades nothing, and its victim is never traded.
- **Survived:** neither died nor left.
- **Traded:** the player's killer is killed by one of the player's teammates within W seconds of elapsed time. W is a parameter (default 10) recorded in the facts output.
- **KOST round:** kill ∨ plant ∨ defuse ∨ survived ∨ traded. Until the parser finds every plant (M-50), KOST counts kill ∨ survived ∨ traded, and every page showing it carries a footnote saying objectives are coming (maintainer, 24 November 2026).
- **Clutch attempt:** the moment a team drops to exactly one player alive while the opponents have at least one, the survivor gets an attempt against that count. The attempt is won if the team wins the round.

**Other titles' metrics** are in section 12.

**Aggregation**

```sql
SELECT s.player_id, s.metric, SUM(s.value) AS total, COUNT(DISTINCT s.game_id) AS games
FROM stat s
JOIN game g   ON g.id = s.game_id
JOIN match m  ON m.id = g.match_id
JOIN player p ON p.id = s.player_id
WHERE m.stage_id IN (:stages)
  AND m.status = 'validated'
  AND g.status = 'final'
  AND p.stats_consent_at IS NOT NULL
GROUP BY s.player_id, s.metric;
```

Derived metrics are computed in TypeScript from these totals.

**Coverage**

- Metrics with `requiresRounds` are computed only over games with `stats_source = 'replay'`. Their denominator is that subset's `rounds_played`, never the player's total rounds.
- Leaderboards show coverage ("KOST: 14/18 maps") and hide players below a threshold (default 60% of their maps).
- Minimum sample to appear on a leaderboard: 30% of the team's rounds (configurable).

**Rounds on the match page** (maintainer, 16 November 2026)

- A validated game with replays shows each round on its own: both teams' operators (with any operator swap), the kill feed in feed order, plant or defuse, the win condition, and the round's MVP. The kill feed is public, like the rest of a validated game's stats.
- The round overview on the match page will be redesigned by the maintainer when the round stats are built; the alive counts per side are not shown.
- How the round MVP is chosen is M-37.

**Later: impact rating**

Replace the hand-weighted rating with a win-probability model.

- A round state is (attackers alive, defenders alive, planted, time bucket). P(attack wins) for each state is estimated from all league rounds, smoothed and pooled across seasons, since one season is only about 1,000 rounds.
- Each kill's value is the change in win probability it causes: the killer gets the gain, the assister a share, the victim the loss.
- Rating = the sum of those values per round.

## 10. Parsers

Each title gets one parser module: an existing parser compiled to WebAssembly, plus a TypeScript normaliser that turns its output into one shared format. The same module runs in the browser and in the server's Node worker. Atlas77 is dropped: all stat logic lives in TypeScript.

**Module interface (`packages/parsers`)**

```ts
interface ParserModule {
    title: "r6" | "rocket_league" | "valorant";
    version: string; // build hash of the .wasm file
    accepts(name: string, head: Uint8Array): boolean; // extension + magic bytes
    parse(bytes: Uint8Array): Promise<unknown>; // WASM call, the parser's own JSON
    normalize(raw: unknown, ctx: { parser: string; fileSha256: string; tradeWindowS: number }): ParsedUnit; // TS, same in browser and server
}
```

**Shared output (`ParsedUnit`)**, one per file (an R6 round, a Rocket League game):

```json
{
    "schema": 1,
    "title": "r6",
    "parser": "r6-d9b08239c222f3f9",
    "file_sha256": "…",
    "lobby_id": "…",
    "unit": { "kind": "round", "number": 0 },
    "started_at": "2026-11-10T20:31:05Z",
    "game_version": "Y11S3_Alpha04",
    "match_type": "CustomGameOnline",
    "map": "ChaletY10",
    "site": "2F Master Bedroom, 2F Office",
    "mode": "Bomb",
    "complete": true,
    "planted": false,
    "recorded_by": "<profileID>",
    "sides": [
        { "idx": 0, "role": "Attack", "won": false, "win_condition": null, "score_before": 0 },
        { "idx": 1, "role": "Defense", "won": true, "win_condition": "KilledOpponents", "score_before": 0 }
    ],
    "players": [
        {
            "account": "ee63564b-…",
            "name": "GohlyBVG.a5",
            "side": 1,
            "operator": "Frost",
            "stats": {
                "rounds_played": 1,
                "kills": 1,
                "deaths": 0,
                "assists": 0,
                "headshots": 0,
                "rounds_kost": 1,
                "rounds_survived": 1,
                "opening_kills": 0,
                "opening_deaths": 0,
                "trade_kills": 1,
                "traded_deaths": 0,
                "clutch_attempts": 0,
                "clutch_wins": 0
            },
            "detail": { "left": false, "clutch_vs": 0 }
        }
    ],
    "events": [
        { "seq": 0, "type": "swap", "elapsed_s": -12, "actor": 0, "operator": "Frost" },
        {
            "seq": 1,
            "type": "kill",
            "elapsed_s": 26.0,
            "actor": 0,
            "target": 7,
            "headshot": false,
            "team_kill": false,
            "trade": true
        }
    ],
    "params": { "trade_window_s": 10 },
    "warnings": []
}
```

`stats` keys are the title's metric keys (section 9), so level-1 rows come straight from them; `detail` and `events` feed level 2 where a title has it. `lobby_id` is r6-dissect's `matchID` for R6 and the replay ID for Rocket League.

For R6 (`packages/titles/src/r6/normalize.ts`, built in 5-3):

- `stats` has every R6 metric but `plants` and `defuses` (M-50); `planted` comes from the win condition only (`DefusedBomb` or `DisabledDefuser`).
- Events name players by their index in `players`, not by account: LAN builds write every profileID as zeros (`account` is then null), while online custom games, LFR's, carry them. They are kills (with `team_kill` and `trade`), deaths, departures and operator swaps, in feed order; downs, revives and the defuser's events stay out.
- `score_before` is the lobby's score before the round, for stitching (section 8). `warnings` lists what the normaliser could still read: a name the round does not list, or a scoreboard that disagrees with the feed. All 411 rounds of the test replays normalise without one, and `pnpm parsers:compare` checks it again on every parser build.

**Parsers per title**

| Title         | Parser                                    | To WebAssembly                                                                                                                                                                                                    | State                                                                                            | Plan                                                               |
| ------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| R6            | Your r6-dissect fork                      | Go: `GOOS=js GOARCH=wasm`; Go replay parsers already run in browsers this way ([demoinfocs-golang](https://pkg.go.dev/github.com/markus-wa/demoinfocs-golang/v4))                                                 | Maintained by you for the current season                                                         | First                                                              |
| Rocket League | boxcars, or subtr-actor for derived stats | Rust; boxcars already parses in a browser Web Worker ([rl-web](https://github.com/nickbabcock/rl-web)) and subtr-actor publishes WebAssembly bindings ([npm](https://www.pkgstats.com/pkg:rl-replay-subtr-actor)) | Mature and fuzzed                                                                                | After R6; replaces the ballchasing dependency                      |
| Valorant      | ValorantReplayParser                      | .NET; in a browser only through the heavy .NET WebAssembly runtime                                                                                                                                                | 0.1.0-alpha, experimental ([NuGet](https://www.nuget.org/packages/ValorantReplayParser.Unreal/)) | Wait: league matches are custom games, which replays may not cover |
| CS2 (if ever) | demoparser2                               | Rust, with an official WebAssembly package ([repo](https://github.com/LaihoE/demoparser))                                                                                                                         | Mature                                                                                           | Not needed now                                                     |

The C# Rocket League parser you found (jjbott) is MIT-licensed and current, but .NET makes it a poor browser fit; boxcars covers the same ground in Rust.

**R6 build**

- Add `cmd/wasm/main.go` to the fork. It exports `parseRound(bytes)` through `syscall/js`: it wraps the bytes in `bytes.NewReader`, calls `dissect.NewReader` and `Read()`, and returns the round JSON as a string. Import only the `dissect` package, so the Excel export dependency stays out of the binary.
- Build with `GOOS=js GOARCH=wasm go build -o r6-<sha>.wasm ./cmd/wasm`, and ship Go's `wasm_exec.js` with it. Serve it Brotli-compressed with immutable caching.
- The same `.wasm` runs in Node for verification, in a worker thread (`@ligo/parsers/node`); browsers run it in a Web Worker (`@ligo/parsers/browser`). One file at a time: a parse past 60 s, a worker that dies and a worker whose WebAssembly memory grew past 1 GB (a parse peaks near 350 MB) are replaced for the next file. The server image builds it in a Go stage of the Dockerfile, so the server and the browsers it serves run the same build. The native CLI build stays as the reference in CI: both builds must produce identical JSON on every stored replay.

**Supported builds:** replays from Y11S3 on (maintainer, 24 November 2026). Older builds may parse, and the pro replays of Y11S1 and Y11S2 stay as test material, but Ligo neither fixes nor tracks them: no pages on the pro circuits.

**Pitfalls the R6 normaliser must handle** (found in the old Atlas77 code)

1. **Event order:** the kill feed's `timeInSeconds` is a countdown clock; sorting by it reverses the round. Keep feed order and derive `elapsed_s`.
2. **Identity:** match players by `profileID`, never by username.
3. **Deaths and disconnects:** handle `Death` events (falls, suicides) and `PlayerLeave`, not only `Kill`. Otherwise those players count as survivors and clutch detection breaks.
4. **Assists:** take them from r6-dissect's per-round `stats[].assists` (scoreboard).
5. **Trade window:** one parameter, recorded in every output (r6-dissect's own `Trades()` uses 3 s; the old code used 10 s).

**Atlas77**

Dropped from the plan. If it returns as a side project, it fits behind the same `ParserModule` interface (C output → Emscripten → WebAssembly) without touching the rest.

## 11. Image rendering

Images are rendered on the server with Satori (layout to SVG) and resvg (SVG to PNG), from the same data the website shows, and cached by a hash of their inputs.

**Templates v1**

| Template      | Content                                                                                                                         | Used by                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `standings`   | Division table with up to 12 rows: rank, rank change, logo, name, J, V, D, F, C, D, PTS (columns from the competition's settings), form dots | `/standings`, weekly post |
| `player-card` | Name, team, key stats for the season, percentile bars against the division, top operators                                       | `/stats player`           |
| `team-card`   | Record, map win rates, attack and defense round %, top players                                                                  | `/stats team`             |
| `match-card`  | Score per game, scoreboard per side, best rated player                                                                          | Result post               |
| `leaderboard` | Top 10 for one metric, with coverage                                                                                            | `/leaderboard`            |

**Rules**

- The standings posted in Discord: width 1200 px, height follows content (1000 px at least); PNG output.
- Fonts are bundled as TTF or OTF files, because Satori does not accept WOFF2.
- Team logos are fetched once from R2, resized to 128 px and embedded as data URLs. They are stored as PNG: resvg cannot decode WebP. Until R2 (phase 5), the same keys (`logos/<name>.png`) are read from `data/assets/render`, filled by `pnpm assets:logos` from the maintainer's collected files; logos uploaded on the website are converted on upload (phase 3). A team without a logo shows its colours.
- Colours and logo come from `competition.theme_json`, so every title and league can have its own look.
- Cache key: SHA-256 of template ID, template version and the input JSON. The PNG is stored in `image_cache` and on disk; a Discord message attaches it as `attachment://<name>.png`.
- Templates are plain element trees in `packages/render` (no JSX, since Node runs TypeScript directly; M-07); the website reuses them for link-preview images.
- Snapshot tests render each template with fixture data, and a reviewer compares the PNGs when a template changes.

**Rank change.** The standings show each team's move since the previous week, so readers see trends: an arrow up or down with the number of places, or a dash. The previous table counts the same results except those of the latest week that has a counted result; sanctions count in both tables. `/standings` as text leaves it out: that table is already as wide as a phone screen allows.

**Zones.** Each row's left edge takes the colour of what its place leads to, with a legend under the table, so that teams see whether they are at risk: champion, promotion, promotion barrage, relegation barrage, relegation. The places follow the promotion rule of section 5 and the divisions that exist: the top division's first is champion; a division with one below shows its last places going down and the barrage above them; a division with one above shows its first places going up and its barrage place (`packages/core/zones.ts`). Ligue 2 therefore shows no relegation while no league exists below it.

**Column names.** The standings use the English letters in both languages, as the league's own images do: W, L, RW (rounds won), RL (rounds lost), Diff, PTS; "played" is spelled out on the image ("Joués", "Played") and shortened to MJ or MP in the text table (maintainer, 13 November 2026).

**The stream's look** (maintainer, 17 December 2026). Every picture follows the art direction of the Twitch overlays (section 18), in place of the light and dark looks of the website: the same contour lines behind, fewer and fainter (`packages/render/src/topo.ts`, a port of the scenes' `topo.js`, kept apart so that the pictures never change a scene on air), the league's logo with the season and the stage at the top left, titles and names in IBM Plex Sans Condensed, panels that let the lines through, and a strip of three colours along the bottom. A match shows both logos and the score, the loser dimmed; a series shows its maps as slanted pictures with each one's name and score at the foot, a single map its name on a banner. The maps' pictures are the website's (`services/map-photos.ts`): the Ligo admin's upload, else the one the server ships; a WebP cannot be drawn, and a map without a usable picture keeps a plain panel. A team without a logo shows its tag. Sizes stay small and the space around them wide, as on the stream: filled to the edges, the first version felt heavy (maintainer, 17 December 2026). The standings' rows share the height a frame leaves them. The strip is a setting of the competition (`theme_json.strip_left`, `strip_middle`, `strip_right`; the stream's blue, white and red by default), whose ends also colour the two sides and tint the lines; the stream's scenes do not read it.

**Social images**

League staff post simple images on social networks without any design tool. Every image below is rendered from the platform's data, in the league's theme (M-17), and posted where staff can save it and share it. Each one comes in every frame below, from one design (maintainer, 14 November 2026, M-18).

| Template         | Content                                                                         | When it is posted                                                                 | Phase |
| ---------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----- |
| `match-time`     | One match: both logos and names, division, week, date and time                  | In the schedule channel, each time a time is agreed or set                        | 2b    |
| `result`         | One match: both logos, the winner highlighted, the score, the map if known      | In the results channel, when the result is validated (or a forfeit is recorded)   | 2b    |
| `game-day`       | The day's matches: logos, names and times, all divisions                        | On the morning of each day with matches, and on request                           | 4     |
| `week-schedule`  | A division's week: each match with logos and time, or its score once validated | When the week starts, then again with the results                                 | 4     |
| `game-on`        | One match about to start: both logos, "live", the stream link if any            | At the match's time                                                               | 4     |
| `team-move`      | A team joining or leaving the league: logo, name, division                      | When staff add a team to a season or a team withdraws                             | 4     |
| `champions`      | A competition's winner: logo, name, competition and season, the final's score   | When a stage closes                                                               | 6     |
| `veto` (proposed) | One match's veto: bans in order, the map played, starting and overtime sides   | When the veto ends                                                                | 4     |
| `roster-move`    | One move: league and division, team, the player's or staff member's name, in or out, the reason when there is one (for example a ban and why) | In the league's `#mercato` channel at each approved move, mentioning nobody | 4     |
| `roster`         | A team's whole roster: players with role and nationality, coach, team name and motto | When a team announces its roster, on request                                   | 4     |
| `bracket`        | A cup bracket with the results so far, from any round to the final; or one round's matches | On the images page, on request; after each round of the cup once the bot posts it | 6     |
| `season-end`     | Promotions, relegations and barrages                                            | When a season closes                                                              | 6     |

- The `award-card` of section 17 joins this list once awards exist.
- On request: staff will get `/staff image` and a page of the website listing each image with a download button (phase 3 for the page). Until then, the bot attaches the image to the announcement it already posts.
- Each image's cache key includes the logos' hashes, so a new logo gives a new image.
- A time on an image is in the league's time zone, named by its short standard name (CET, CEST, GMT+1): it reads the same in every language.
- A ban's reason on a `roster-move` image is the public reason staff write, never staff-only evidence.

**Frames** (maintainer, 14 November 2026)

Each network shows a different shape best, so a social image is drawn once and rendered in several frames. Satori lays out with flexbox, so a template takes the frame's width and height as input and chooses its layout from them; colours, fonts and pieces stay the same.

| Frame       | Size        | Used for                                                    |
| ----------- | ----------- | ----------------------------------------------------------- |
| `square`    | 1080 × 1080 | Every network; the fallback                                 |
| `portrait`  | 1080 × 1350 | Instagram and Facebook feeds (4:5, the most screen space)   |
| `landscape` | 1600 × 900  | X, Bluesky, Discord (16:9)                                  |
| `preview`   | 1200 × 630  | The website's link previews, shown by Discord and X         |
| `story`     | 1080 × 1920 | Later, if a league wants stories (9:16)                     |

- **Orientation decides the layout.** A match image puts both logos side by side with "VS" between them in `landscape`, and stacks them with the date box under them in `portrait`.
- **Content that grows** (standings, `week-schedule`, `game-day`) fits the frame: row height is the space left divided by the number of rows, since a division's size is data. Below a minimum height, `landscape` moves to two columns; if that is still too small, the image splits into a carousel (up to 4 images on X and Bluesky, more on Instagram).
- **A safe area.** The score, names and date stay inside a centred square, so a network that crops the image never cuts them.
- **Only what is used.** A frame is rendered when a network set up for the league needs it, or when staff ask for it on the images page. The cache key includes the frame.
- **JPEG as well as PNG.** Instagram accepts only JPEG, and Bluesky caps an image at about 1 MB; resvg writes PNG only, so a converter is added with this work (a new dependency, chosen then: `sharp` is fast but native, `jpeg-js` is pure JavaScript and slow, enough for a few images a week).
- The Discord images of the table at the top of this section keep their rule (1200 px wide, height following content) until the styled images of phase 9 decide whether they move to `landscape`.
- Snapshot tests render each template in each frame.

**Social posting** (maintainer, 14 November 2026)

The social images already appear at known events (the table above). Ligo can also put them on a league's social networks, with a caption, so that a league keeps a steady stream of posts without a community manager.

*Modes.* Each competition chooses a mode for each network, because a league may want X by hand and Bluesky automatic:

| Mode               | What Ligo does                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `manual` (default) | Puts each image with its caption on the website's images page, with share, download and copy-caption buttons. No queue, no notice: the league posts by itself, or not at all |
| `approve`          | Queues the post and tells staff; a staff member edits the caption if needed and clicks to publish                               |
| `auto`             | Queues the post and publishes it after a waiting time (a setting, for example 15 minutes) unless staff edit or cancel it         |

The waiting time of `auto` is also the safety net for a result validated by mistake: staff cancel the post while they correct the result. What happens to a post already published when its result changes is open (M-26).

*The free route: the share button.* The images page has a **Share** button that calls the browser's Web Share API (`navigator.share` with the image file and the caption). On a phone it opens the share sheet with both attached; staff pick X, Instagram or any other app and post from their own account. It costs nothing, needs no API key, and is the main way to post to X for a league that does not pay for X's API. It works on Android, iOS and Chrome on Windows and ChromeOS; elsewhere (Firefox, Chrome on Linux) the page shows the download and copy-caption buttons instead. Instagram drops the text it is given, so the button copies the caption to the clipboard first. The page must be served over HTTPS, which `localhost` counts as.

*Captions.* Each template has a default caption in the message catalog, in the competition's language, with placeholders: `{home} {score} {away} · {division}, week {week}`, the league's hashtags, and each team's handle on that network when its club has one. Staff may write their own caption for any post; an empty caption means the default. Ligo checks each network's length (280 characters on X, 300 on Bluesky) before queueing, and writes the image's alt text from the same data.

*Networks.*

| Network       | How Ligo posts                                                        | Cost                                                    | Notes                                                                                     |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Bluesky       | An app password of the league's account                               | Free                                                    | JPEG to stay under about 1 MB                                                             |
| Mastodon      | An access token of the league's account                               | Free                                                    |                                                                                           |
| X             | **The league's own X developer app**: its keys, then its account connected through OAuth | Pay per use, billed by X to the league: about $0.015 a post, about $0.20 when the post contains a link (prices of April 2026) | Ligo never posts to X with an app of its own. A caption with a link triggers a warning |
| Facebook Page | A Meta app and a page token                                           | Free                                                    | Tokens last about 60 days                                                                 |
| Instagram     | The same Meta app; a Business or Creator account                      | Free                                                    | JPEG only; the image must be at a public URL; a daily post limit read from the API        |
| LinkedIn, TikTok | Not planned                                                        |                                                         | Access needs approval, and the audience does not fit                                      |

*The X budget.* X bills the league for each post its app sends, so the competition's X settings show an estimate and hold a cap:

- **Estimate.** Ligo knows how many matches each week has, how many weeks are left and which images are set to `approve` or `auto`; it multiplies the posts this gives by the price per post and shows, for example, "≈ 110 posts a month ≈ €1.60".
- **Prices** are an instance setting that only the maintainer edits, in euros, with the date they were last checked against X's pricing page; the estimate shows that date.
- **Cap.** A monthly amount in euros, **€0 by default**, so nothing is posted to X until a league chooses to spend. A button sets it to the estimate plus 10%; staff can also type any amount.
- **When the cap is reached,** Ligo stops sending to X for the rest of the month: the posts fall back to `manual` on the images page, and staff are told once. Ligo counts what it sent at the price setting; X's own bill is the authority, and the page says so.

*Accounts and secrets.* A network's credentials belong to the competition and are entered in the admin panel (who may open it: M-20). They are stored encrypted with a key from an environment variable, never shown again after saving, never logged, and every change writes `audit_log`. When a token expires or is refused, the network falls back to `manual` and staff are told.

*Storage* (added with the phase that builds it, with its migration):

```
social_account  id, competition_id, network, credentials_enc, handle, mode, wait_minutes,
                templates_json, monthly_cap_cents, status, created_at, updated_at
social_post     id, competition_id, network, template, frame, image_key, caption NULL,
                status ('queued' | 'posted' | 'cancelled' | 'failed' | 'fallback'),
                scheduled_at, posted_at, external_id, cost_cents, source_type, source_id
```

`source_type` and `source_id` name what the post is about (a match, a week, a standings date), so a post is never sent twice for one event and network. The worker sends the queued posts that are due; each network is an adapter behind an interface with an in-memory fake, so tests never reach a network.

*Hosting.* `approve` and `auto` need the worker running all the time, and Instagram needs each image at a public URL (R2 or the website): both are hosting triggers. The `manual` mode with the share button works from `localhost`.

*Paid or free.* Whether automatic posting is part of a paid plan is open (M-25, section 18). The `manual` mode and the share button stay free in every case: posting by hand is part of running a league.

*Phases.* The `manual` mode (default captions, share, download and copy buttons) arrives with the images page, in the look phase after phase 3 (maintainer, 19 November 2026); the frames come with the styled images of phase 9; as built (2 December 2026, the maintainer moved the frames into the look phase): the images page, `/admin/:org/:comp/images`, lists the current season's latest results, matches with a time and tables, in the `square`, `portrait` or `landscape` frame, each with its default caption and download, copy and share buttons (PNG only, nothing stored); staff choose whether the results show the players' stats, and by default they show only the score, since a result is often posted before every stat is in (maintainer, 10 December 2026; the bot's announcements keep the stats); a caption gives each team's account after its name, "Alpha (@AlphaGG) 7–4 Bravo", on the network staff choose (X by default), and the page names the teams whose account is missing (maintainer, 10 December 2026): a team gives its X, Instagram and Bluesky accounts in its settings (`team.socials_json`), and on a network where it gives none its club's stand in, as for its logo and colours (Lunaria and Lunaria R6), from the club's settings, kept among the club's links (`club.socials_json`, so a profile link already given counts); the cup's pictures (maintainer, 11 December 2026), when the season has one: its bracket whole or from any round to the final, matches played kept with their score, and each round's matches as a list, all of them or those left to play (a bracket starts at 16 matches at most, or nobody could read it; in a wide frame a large one converges on the final from both sides, and narrow columns show the teams' tags; the bot posting them waits); the match card lays itself out in each frame, and a table is fitted, centred, into it; the images took the website's light look until 17 December 2026 (7 December 2026, for the Season 3 cup's round of 16: "similar to the website", the league's logo and Ligo's): IBM Plex Sans, the league's logo or its name on a badge at the top, one white panel with the teams, the score (maps won in a series), a row per map of a series and the K/D/A table, Ligo's mark at the bottom; a cup match names its round; on the competition's admin page, staff upload the league's logo (`competition.logo_key`, the same checks as a team's) and choose whether cup pictures show each team's seed (`theme_json.seed_line`); `approve`, `auto`, the networks and the X budget are phase 9 too, after phase 4 has built `game-day` and `game-on`.

**References for the final design** (maintainer, 13 November 2026; the files are kept outside the repository). The current templates are placeholders until the owner settles a design (M-17); these are the starting points:

- *Standings, by Civitas Esport:* a large "CLASSEMENT" title and the season under it; a light table on a dark textured background; one row per team with position, logo, name, MJ, W, L, RW, RL, DIFF (green or red), PTS; a coloured bar on the left of each row for its zone and a legend underneath; sponsor logos at the bottom. Readable on any network; it lacks only the rank change and a promotion zone (it shows Ligue 1).
- *Match announcement, by LFR (playoffs):* the LFR logo with a French-flag underline, the stage ("16ème de finale") in spaced capitals, both logos large with "VS" between them and each team's name underlined in its colour, a framed box with a calendar icon and the date, a clock icon and the time, and a footer "LFR Rainbow Six Siege, Saison 2026" with a tricolour bar.
- *Roster announcement, by RCK Esport:* one card per player with name, role (IGL, entry, support, flex) and a flag for nationality, the coach on a wide card, the team logo and motto ("Together for victory"); the cards use the team's colours over a height-map background and official R6 operator art, a cheap way to a clean look.
- *Team welcome, by the Master Six League:* "WELCOME" in very large letters over an operator, the league logo top left, the year and copyright top right, the team's logo in the middle under the word.
- *LFR's X banner, made in code (maintainer, 13 December 2026): the design LFR's images take once each league can have its own (M-17).* Ligo's dark look (IBM Plex Sans, the dark theme's near-black) over a topographic height map drawn in code, its lines going from LFR's blue to its red; the LFR logo and name large, the Coupe de France trophy and MLB Group's logo beside them, a tricolour strip along the bottom. Today's images, in the website's light look, are fine for the next few months but too flat for the long term. LFR's stream materials and Ligo's caster overlays reuse the same design (section 18). Source: `design-proposals/lfr-banner/` (`node gen.mjs && node shot.mjs`); the logos it reads stay outside git, in `data/assets/brand/`.

## 12. The group's other leagues

Every league gets results, standings, channels and manual stats from the shared core, in its own Discord server. Replay stats exist only where a parser and a replay file both exist: R6 everywhere, Rocket League for PC players, Valorant not yet.

| League | Title         | Mode        | Player identity                 | Stats now                                                           | Later                                                                                           |
| ------ | ------------- | ----------- | ------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| LFR    | R6            | Teams       | Ubisoft `profileID`             | Browser-parsed replays; manual grid as fallback                     | Mandatory replays (at least one team) if the league decides                                     |
| FRFL   | R6 on FACEIT  | Mixed teams | Ubisoft `profileID`             | Same replay pipeline; teams resolved against each match's lineups   | FACEIT Data API, if it ever returns R6 match stats                                              |
| LFRL   | Rocket League | Teams       | Platform and ID (Epic or Steam) | Browser-parsed `.replay` (boxcars); manual grid for console players | —                                                                                               |
| LFV    | Valorant      | Teams       | Riot ID typed by the player     | Manual grid                                                         | Replays once they cover custom games and a stable parser exists; Riot API with a production key |

**Valorant (LFV)**, the next game after R6 (maintainer, 10 December 2026)

- Replays arrived with patch 11.06. They expire when the game updates, and as of November 2026 custom games are reported as not covered; league matches are custom games.
- The only parser found is a .NET alpha. Revisit both points each season.
- The Riot API needs a production key (personal keys get no VALORANT access) and Riot Sign On is production-only ([Riot docs](https://developer.riotgames.com/docs/valorant)). Apply with a tournament use case once the platform is live; Riot's European tournament-organizer policies apply.
- Manual metrics: `rounds_played`, `kills`, `deaths`, `assists`, `combat_score` (ACS × rounds), `first_kills`, `first_deaths`, `plants`, `defuses`. Derived: ACS, K/D, KPR, first-kill difference.
- Consistency checks: one side's kills ≈ the other side's deaths (±3), kills ≤ rounds × 5, the score matches the win condition (first to 13, win by 2 in overtime: `game_score` 13 and 2).
- **LFV on Ligo** (maintainer, 12 December 2026; O-42). LFV's manager decides its rules and runs it on Ligo; the maintainer sets it up as the Ligo admin, then hands it over. Ligo takes over the season under way: score7 is out of date (5 teams, no score), and the league's own table has 6 teams still playing (12 December 2026), so its teams, matches, scores, dates and Riot IDs come from the manager, not from score7. Settings as LFR's, apart from: one division, so no promotion; the BO1's bans and sides follow the official Valorant circuit rules (VCT), not the rulebook's side choice; the forfeit score keeps LFR's method, 13-(13 − d) and 0-13 with d the average round difference of played matches, +4 (13-9) until LFV has enough results. Results by opponent confirmation, MOSS files on the website, a BO1 tie-break, as in LFR. No replays; manual stats as R6's before replays (maintainer, 12 December 2026): the grid asks for kills, deaths and assists per player and map, the rounds played come from the map's score, and K/D, KDA, kills per round and +/- are computed from totals.
- **Game art:** Riot's map and agent art is used on the same terms as Ubisoft's, never for profit (maintainer, 12 December 2026); a paid tier (section 18) would need another look for Valorant. Each game's maps and their pictures are set by the Ligo admin on `/admin/ligo/games/:title`, not in code.

**Rocket League (LFRL)**

- `.replay` files parse in the browser with boxcars (section 10). Ballchasing's upload API ([docs](https://ballchasing.com/doc/api)) stays an optional fallback.
- Gaps fall back to the manual grid: console players have no replay files, and replays only keep stats for players who finished the game.
- Metrics: `goals` and `assists` in the manual grid (maintainer, 16 November 2026: that is all a Rocket League league needs); `saves`, `shots`, `score` and `demos` only from replays, when they exist, since they cost nothing to collect. Derived: goals and assists per game; shooting % = goals / shots when shots exist.
- No maps, sides, characters or veto.
- Consistency check: a side's goals sum to its game score. Series are best of N games; the standings score is goals.

**FACEIT mixed R6 (FRFL)**

- `participant_mode = 'mixed'`: lineups per match, OpenSkill ratings, player standings (section 5).
- Replays work unchanged; team resolution matches `profileID`s against the match's two lineups.

**Shared across the group**

- One Discord account = one `player` across all leagues, with one `game_account` per title.
- `org_ban` blocks a player caught cheating in every league, as the rulebook states for LFR, LFV and LFRL.

**Adding a title** = one folder in `packages/titles/<title>/` exporting:

- what the game has (maintainer, 16 November 2026): `maps`, `sides`, `characters` (operators, agents, champions; with their label), `rounds`, and the score unit, `rounds`, `goals` or `games` (games won, for titles such as League of Legends with no round score; how F and C count then is M-38). Pages, the stat grid, the veto and the images show only what is declared, and a competition can turn an existing feature off (the veto, for one);
- its ranked queues (R6: Solo/Duo and Flex; Rocket League: one per playlist) and the ranks of each;
- the metric schema and derived metrics;
- ruleset defaults (win condition, overtime and side rules);
- the stat grid's consistency checks;
- the score unit (rounds or goals);
- the account type and its validation;
- the replay normaliser if a parser exists;
- the default image theme.

## 13. Hosting and operations

The domain is `ligoleague.eu` (Porkbun, bought 18 November 2026, renewed yearly); in production `PUBLIC_URL` is `https://ligoleague.eu`. One VPS at €5–9 a month runs everything with Docker Compose. R2 holds raw replays and continuous SQLite backups. A restore from nothing must take under an hour.

**Provider options** (prices before VAT, checked November 2026)

| Option                                                                                             | Specs                                             | Price per month            | Catch                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [OVHcloud VPS-1](https://www.itechguides.com/?p=708588)                                            | 2 vCores, 4 GB RAM, 40 GB NVMe, unlimited traffic | from $4.54 (12-month term) | Support has a weak reputation                                                                                          |
| [netcup VPS 500 ARM G12.5](https://notes.nicolasdeville.com/helpers/netcup/)                       | 2 vCores, 4 GB RAM, 64 GB NVMe                    | from €8.26 (12-month term) | ARM, Linux only (fine for this stack)                                                                                  |
| [Hetzner CX23 / CAX11](https://agentdeals.dev/digest/2026-w25)                                     | 2 vCPU, 4 GB RAM, 40 GB                           | €5.49 / €5.99              | Listed as not available to order in September 2026                                                                     |
| [Oracle Always Free A1](https://standardcompute.com/guides/run-openclaw-on-oracle-cloud-free-tier) | 2 OCPUs, 12 GB RAM                                | free                       | Reclaimed when 95th-percentile CPU, network and memory all stay under 20% for 7 days, which matches an idle league bot |

Chosen: a netcup VPS (maintainer, 19 November 2026; access soon), plus R2. OVHcloud VPS-1 was the earlier recommendation. R2's free tier covers 10 GB of storage a month, then $0.015 per GB-month, with no egress fees ([pricing](https://upstash.com/kb/cloudflare-r2-pricing-in-2026-storage-operations-and-real-monthly-bills)). A season of raw replays is about 9–15 GB at one map per match.

**Compose services**

| Service      | Image                    | Notes                                                                                              |
| ------------ | ------------------------ | -------------------------------------------------------------------------------------------------- |
| `caddy`      | caddy                    | Automatic HTTPS; reverse proxy to `server:3000`; serves the `.wasm` parsers with immutable caching |
| `server`     | built from `apps/server` | Bot in every league server + website; runs migrations at start                                     |
| `worker`     | built from `apps/worker` | Re-parses raw replays with the WebAssembly parsers; CPU and memory limits, no inbound ports        |
| `litestream` | litestream               | Replicates `/data/league.db` to `r2://lfr/backups/db`                                              |

Volume `/data` holds the SQLite database and the image cache.

**Configuration** (`.env` on the server only, never committed)

`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET`, `PUBLIC_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (all four or none; the server's files go to R2 with them), `R2_ENDPOINT` (optional), `DATABASE_PATH`, `STORAGE_DIR` (every file on a machine without R2; in production, what was kept before R2 until it is copied).

**R2 bucket layout:** `replays/<match_id>/<sha256>.rec` (raw files, kept one season), `evidence/<match_id>/` (screenshots, MOSS; staff-only access through the server; MOSS deleted at season close or after `moss.retention_days`, unless held, M-47), `backups/db/`, `transcripts/<season_id>/`, `logos/`, `clips/<title>/` (the maps' cinematics, sent by the Ligo admin's browser with a presigned `PUT`, read only through a caster's private overlay address by a one-hour link). The bucket is private; CORS allows only `PUT` from `PUBLIC_URL`. Phase 5 moves the score screenshots and transcripts kept in `STORAGE_DIR` to R2, with a one-off copy (maintainer, 23 November 2026); a server without R2 settings keeps every file on its disk. Built in 5-6: `apps/server/src/assets/object-store.ts` (the interface, the disk store, an in-memory fake), `r2-store.ts` (path-style addresses; presigned `PUT` with the size and type as signed headers), the server's own upload route `PUT /storage/upload/:token` (an HMAC token for one key, size and type, a few minutes) on a machine without R2, and `copy-to-r2.ts`, the one-off copy, after which reads stop falling back to the disk. The server uses the bucket's token, the same as Litestream's: it could delete the database backups, since R2 tokens cover a whole bucket (setup.md 67 says how to split them). One bucket for now: production is still the testing ground, and a development environment comes after the look phase, once real teams use Ligo.

**Deploy** (maintainer, 19 November 2026)

1. The maintainer runs `deploy/update.sh` over SSH: it pulls `main`, builds the images on the VPS (ARM or x86 alike) and restarts Compose. No secret is stored in GitHub. GitHub Actions building images and deploying come later.
2. The server takes a SQLite backup (`VACUUM INTO`, under `data/backups/`) before applying pending migrations, and never deletes one.
3. Caddy forwards the original scheme and host; the server reads them only when `TRUST_PROXY` is set, so its one-address rule (section 7) sees `https://ligoleague.eu`, not the proxy's `http`.

**Discord applications.** Production runs its own Discord application, separate from the staging one the maintainer's `pnpm dev` uses: two processes on one bot token would both answer every command and button. Production serves the staging server first; LFR's real server is linked from `/mlb-group/lfr/discord` when the league moves to Ligo (maintainer, 19 November 2026).

**Companion app** (phase 11, section 19). Nothing new on the VPS: the app calls the server's API under `PUBLIC_URL` with its device token, and v2's live scores use server-sent events, which Caddy must pass through unbuffered. Its installers and update files are GitHub Releases of the public repository, built and signed by GitHub Actions; no signing key is ever on the VPS or on the maintainer's machine.

**Backups and restore**

- Litestream replicates the database to R2 continuously from the first deployment (maintainer, 19 November 2026). A nightly job also uploads a full snapshot.
- The files under `STORAGE_DIR` (score screenshots) and the prepared logos stay on the VPS disk until phase 5 moves them to R2: the nightly job copies those folders to the same bucket with rclone. Litestream covers the database alone.
- `deploy/restore.sh` provisions a fresh VPS: installs Docker, pulls images, restores the database from R2, starts Compose.
- Rehearse the restore once per season.

**Monitoring**

- `/healthz` reports database, Discord gateway and queue depth; an external uptime monitor pings it.
- Structured JSON logs with pino, rotated by Docker.
- Errors, failed jobs and reconciler problems also go to the staff alerts channel.

**Security**

- Firewall open on 22, 80 and 443 only. SSH keys only, no password login. Unattended security upgrades.
- Presigned URLs only; rate limits on upload signing (per user and per match).
- The worker parser sandbox from section 8.
- Least-privilege bot permissions (section 6). Rotate the bot token if it ever leaks.

## 14. Testing strategy

Pure league logic gets exhaustive unit and property tests. Replay handling gets golden tests on real LFR replays. Discord and R2 sit behind interfaces with in-memory fakes, so almost everything runs without network access.

| Area                   | Tests                                                                     | Must cover                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Round robin            | fast-check properties over 2–20 entries and random seeds                  | Every pair meets exactly once; one match per entry per round; same seed gives the same schedule; `rounds_per_week` grouping                                                     |
| Scheduling deadlines   | Clock-injected tests                                                      | Extension week granted; Sunday 21:00 auto-scheduling; cup's 7-day rule with no extension                                                                                        |
| Standings              | Table-driven cases, including Season 2's real table                       | Points per win from the settings, F/C/D, ties broken by D, `sanction` point deltas, forfeit score setting (0–0 or 7–0), shared ranks and tie-break matches                      |
| Tie-breakers           | Hand-built tables                                                         | D tie-break; generic criteria: 3-way cycle, partial split with restart, `staff_decision`                                                                                        |
| Forfeits and exclusion | Scenario tests                                                            | Warning at 2 forfeits, exclusion at 3, the 50% rule both ways with retroactive forfeits                                                                                         |
| Promotion and barrages | `closeSeason()` on fixture standings                                      | Last 2 down only with a lower division, the lower's first 2 up, the barrage pairing, division sizes other than 10, settings other than the defaults                                |
| Brackets               | Generated brackets for 4–64 seeds                                         | Byes to top seeds, `advance`, BO1 → BO3 → BO5 by round, cup no-show disqualifications                                                                                           |
| Mercato                | Rule tests                                                                | Window only, 3 moves per team, 1-day block, one roster per competition                                                                                                          |
| R6 normaliser          | Golden files: real replays checked once against the in-game replay (to start, official pro replays Ubisoft publishes, one set per game season: the Salt Lake City Major 2026 for Y11S1, the Esports World Cup 2026 for Y11S2, the Europe MENA League 2026 stage 2 for Y11S3; LFR replays later), downloaded by a script, never in git | Opening kills, trades, KOST, clutches, plant/defuse, non-kill death, disconnect, overtime                                                                                       |
| Parser builds          | Every stored replay through the WASM build and the native CLI             | Identical JSON; any difference blocks a parser release                                                                                                                          |
| Verification           | Tampered JSON fixtures                                                    | Server re-parse flags edited kills, scores and players as `mismatch`                                                                                                            |
| Stitching              | Synthetic segment fixtures                                                | Single lobby; crash mid-round; full restart; swapped team indices; extra rounds after the end; more lobbies than recorded re-hosts                                              |
| Stat grid              | Validation per title                                                      | Range checks, kills/deaths consistency, goals = score                                                                                                                           |
| Reconciler             | Fake guild states                                                         | Fresh server, renamed channel, deleted role, missing permission, archived week                                                                                   |
| Database               | Migrations                                                                | From empty, and from the previous release's snapshot                                                                                                                            |
| End to end             | Staging Discord server and staging bucket                                 | Publish a week, report, confirm and validate a result, upload a re-hosted map, see standings update                                                                             |
| Map veto | Official competitive pool; BLAST 2025 sequences (BO1 alternate bans down to one map), and a coin toss for the decider's side in BO3 and BO5 | You |
| Practice privacy       | Query and route tests on a database holding official and practice matches | No practice match, game, stat or round in standings, public stats, leaderboards, awards, scouting or the team level; workspace routes refuse non-members, league staff included |
| Practice grouping      | Synthetic segment fixtures                                                | Owning side resolved from 3 roster accounts; a folder matching neither side refused; rounds after the map is decided still counted; lobbies grouped by opponent and day         |
| Team report            | Hand-built round facts                                                    | Win % per map, side, site and strat; opening duel and player-count states; plants; minimum sample hiding; sum first, divide last                                                |
| Team level             | Table-driven cases and fast-check properties                              | Anchors move the whole group without reordering it; forfeits ignored; a level hidden under the minimum matches; same inputs give the same level                                 |

**Acceptance for standings:** a shadow run against score7 for the rest of the current season, with identical tables every week. It passed on score7's snapshot; from 19 November 2026 score7 is no longer kept up to date, and `fixtures/lfr-s3-matches.csv` is the only source of truth for Season 3's matches (maintainer).

## 15. Roadmap

The work is twelve phases; phase 1 alone replaces score7's standings. Season 3 runs 9 weeks from 19 October, so weeks 5–9 (16 November to 20 December) and the Coupe de France are available for a shadow run against score7. Season 4 starts late December or early January at the earliest, which leaves about 6–7 weeks; the Season 4 cut below says what must be ready by then.

**Outside the numbered phases** (maintainer, 12 December 2026): after the look phase work under way, LFV on Ligo (each game's description in `packages/titles`, maps per game on the Ligo admin page, one tab per game, pages showing only what a game has, LFV's import), then a team that joins late (M-68: placing catch-up matches, adding a team to a published division, taking over a slot, refusing a catch-up match).

0. **Foundation.** Monorepo, tooling, schema v1, Discord application, staging server, seed data. Done when `pnpm test` passes in CI, migrations create an empty database, and the bot comes online in the staging server.
1. **Results and standings.** Staff result entry, standings (points per win, F/C/D, D tie-break, forfeit score setting, shared ranks), `/standings` as text, then as an image. Done when Season 3's results reproduce score7's tables every week from week 5.
2. **Match workflow.**
    - `/match propose-time`, the map veto, `/match report` with screenshot, opponent confirmation, the staff validation queue;
    - deadlines with extension and Sunday 21:00 auto-scheduling, side, overtime side and host;
    - forfeits, sanctions, audit log;
    - team requests (2c): teams change their own officials through requests that staff approve or refuse, every staff-queue post recorded. Accepted when a full week of results comes in through teams and is validated by staff with no manual table edits; that week runs during the Season 3 shadow run, alongside phase 3, instead of blocking it (maintainer, 14 November 2026).
3. **Website.** Discord login; public standings, fixtures, team, player and match pages; the rulebook page; registration with rules acceptance and stats consent; mercato; the manual stat grid; a page for every action of phases 1 and 2 (result reports and confirmation, the validation queue, result entry, forfeits, sanctions, exclusions, team officials and their requests, league channels, match times and the veto), with one page of every request waiting that marks the Discord posts as handled; the admin panel (section 7), with every setting phases 1 to 3 have, Discord channels included. The bot drops the commands section 3 no longer gives it (maintainer, 16 November 2026). Done when Season 4 registrations are taken on the website, and every action of phases 1 and 2 can be done there.
    - **Then the look** (maintainer, 19 November 2026): with phase 3 done and the netcup VPS set up, the website gets its complete appearance from `design-proposals/` (proposal E), and the images the bot posts in Discord or for social media are made to look like the website. Two features come with it, since both show Ligo's look outside its own pages (maintainer, 19 November 2026): the images page in `manual` mode (section 11), and widgets other websites embed in an iframe under `/embed/...` (a league's standings or fixtures on a club's or the league's own site; M-43). Every other page refuses to be framed (`frame-ancestors 'none'`), so only `/embed/...` may be. The admin panel's settings pages are made clearer in the same phase: today they only state what each setting does (maintainer, 23 November 2026).
4. **Schedule and channels.** Round-robin generation, `/season publish`, weekly channels, the reconciler across the league servers, team roles; their settings (categories, channel templates, team roles) in the admin panel. Done when Season 4's weeks are generated, published, run and archived automatically.
5. **R6 replays.** WebAssembly build of the fork, browser uploader, normaliser, raw upload and server verification, stitching and review, match cards. Done when a re-hosted map uploaded by both teams stitches automatically and verifies, and a tampered JSON is caught.
6. **Season end and cups.** `closeSeason()` with promotion, relegation and barrages (format pending); Coupe de France bracket with BO1 → BO3 → BO5; tie-break matches. Done when Season 4 closes and the cup runs to a final on the platform.
7. **FRFL mixed mode.** Lineups per match, balanced proposals, OpenSkill, player standings, per-user channels. Done when one FRFL week runs end to end.
8. **LFRL Rocket League.** After Valorant, the next game Ligo works on after R6 (maintainer, 10 December 2026; LFV, section 12). boxcars WebAssembly build, RL normaliser, metric schema and images. Done when a PC series' stats arrive from replays with no manual typing.
9. **Polish and expansion.** Styled images in every frame, automatic social posting (section 11), leaderboards with coverage, impact rating, National regions and playoffs, LFV replays and the Riot API once possible, other organisations. A person picker of Ligo's own wherever someone must be named (an official, a player), searching the players Ligo knows, instead of typing an exact Discord username; invitation links or notifications are the alternative (maintainer, 15 November 2026). A rulebook maker: a rulebook template in each language Ligo supports, filled with the league's settings as typed, for a league to start its own rules from (maintainer, 23 November 2026; not before phase 9).
10. **Team development tools (R6, section 17).** In this order:
    - the practice book (replay upload and manual entry) and the team report;
    - the playbook and round tags;
    - the tendencies tab and the match preview;
    - external results and the results tab;
    - the recruitment board;
    - awards;
    - the team level, once its formula is agreed. Done when a team uploads a week of scrims and reads its site and strat win rates next to the division average, and no practice data is visible outside that team. The first two steps need only phases 3 and 5, so they can move ahead of phases 7–9.
11. **Companion app (section 19). On hold:** R6 stays on Ligo (M-63, 10 December 2026), and whether it needs the app depends on teams sending their replays through the website. A light Windows tray app in Go, outside the pnpm workspace, decided on 7 and 8 December 2026; its signing request starts before the code (it takes the longest).
    - **v1:** device sign-in, R6 replays and MOSS files found and sent by themselves, Windows notifications. Done when a player who only installed the app and signed in plays a league match, and the match's replays and that player's MOSS file reach Ligo without the player opening the website, with the stats verified as for a browser upload.
    - **v2:** live round scores: the match page and the match channel's post update as each round ends, with a "Live" tag. Done when both teams run the app during a match and the website shows every round within a minute of its end, the final score agreeing with the reported one.

**Season 4 cut**

| Priority                                  | Scope                                                                                                                                     | Deadline                                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Blocking                                  | Phases 0–2, phase 4, and from phase 3: Discord login, public standings and fixtures, registration with rules acceptance and stats consent | Season 4 registration opens                                                                                  |
| Blocking (replays are mandatory, O-20)    | Phase 5, tested on Season 3 replays                                                                                                       | Season 4 start                                                                                               |
| Blocking (community posts)                | From the look phase (after phase 3; maintainer, 19 November 2026): the images page in `manual` mode: Ligo creates each post (image and caption) automatically, staff share, download or copy it and post it themselves. Automatic posting stays in phase 9 (maintainer, 14 November 2026) | Season 4 start |
| Before first use                          | Mercato pages (first Season 4 window); phase 6 (Season 4 end and cup)                                                                     | When each is first needed                                                                                    |
| On hold                                   | Phase 11 (companion app), until M-63 is decided | — |
| Later                                     | Phases 7–10                                                                                                                               | After Season 4 runs smoothly                                                                                 |

**Start here today**

- [ ] Create the `lfr-league` repository: pnpm workspace, TypeScript strict mode, Vitest, a formatter and linter, GitHub Actions running tests
- [ ] Scaffold `packages/core`, `packages/titles`, `packages/db` and `apps/server` with the dependency rules from section 3
- [ ] Create the Discord application: bot user, Guild Members intent enabled, OAuth2 redirect for `http://localhost:3000/auth/callback`
- [ ] Create a staging Discord server mirroring LFR's roles and channels, and invite the bot with the permissions from section 6
- [ ] Write the Drizzle schema for org, league_guild, player, game_account, team, team_staff, competition, season, division, slot, roster_entry, stage, stage_entry, match, match_slot, lineup, lineup_member, game, evidence, sanction and audit_log; generate the first migration
- [ ] Implement the round-robin generator in `packages/core` with its property tests
- [ ] Implement standings: points per win, F/C/D, D tie-break, sanction deltas; test against Season 2's table
- [ ] Write a seed script loading LFR's Season 3 teams, fixtures and results from a CSV typed from score7
- [ ] Add `/standings` returning a monospace text table for each division
- [ ] Compare with score7 and fix every difference before moving to phase 2

## 16. Decisions and open questions

Most configuration is now settled by the Season 3 rulebook and your answers. Most questions left change settings, not architecture; the ones that block a phase say so in `docs/open-questions.md`.

**Settled**

| Topic                 | Decision                                                                                                                                  | Source        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Season length         | 9 weeks, 1 match per team per week; the rulebook's "4 weeks × 2" is a Season 2 leftover                                                   | You           |
| Division size | A division has as many teams as it has slots (10 in Ligue 1, 12 in Ligue 2 in Season 3), at most 12 so the regular season fits inside an R6 season with the cup after it; the maximum is a setting | You |
| Points                | 3 points per win in Season 3, as score7 is set (1 in Season 2); F rounds won, C rounds lost, D = F − C; no draws                          | score7, you   |
| Tie-break             | D; then a setting: shared rank (default), a BO1 tie-break match, or staff decision                                                        | Rulebook, you |
| Admin panel access    | The organisation's owner (the Ligo account that created it, stored in Ligo) for everything; competition staff for their competition; division staff with phase 4 (M-05, M-20) | You |
| Ligo admin            | The maintainer alone, from `LIGO_ADMIN_DISCORD_USER_IDS`: owner of every organisation, staff of every competition, owner of every team for its settings, through the same pages and checks, every change audited as theirs and listed on `/admin/ligo`, an "Admin Ligo" mark on every page; no raw database editor, never a side of a match, never a team's request, no "view as" (M-57, 6 December 2026) | You |
| To-do lists           | What a team or player still has to do, worked out each time and linked to the page that does it, on `/me`, the team's settings and `/staff` (M-58, 6 December 2026) | You |
| Scoring lock          | Points, tie-breakers, forfeit scores and thresholds frozen once a season has a counted result, except for the organisation's owner with a reason (M-40) | You |
| Hosting               | A netcup VPS (19 November 2026)                                                                                                            | You           |
| Forfeit score         | Season setting: 7–0 for a no-show (Seasons 2 and 3); a forfeit made by the 50% rule has its own setting, the same by default (O-27)     | You           |
| L1/L2 matches         | BO1, one map after bans; teams pick date and time                                                                                         | Rulebook, you |
| Scheduling | One extra week if no agreement; as soon as it starts, the match is set to Sunday 21:00 Paris time, which the teams can still change. Outside the week and its extension, only staff set a time, when both teams agree | Rulebook, you |
| League sides and host | Lower-ranked team has side selection and bans first; the other picks the overtime side; higher-ranked team hosts. Equal ranks: BLAST coin toss, and the teams agree on the host | Rulebook, you |
| Map veto              | Official competitive pool; alternate bans down to one map (BO1); standard R6 sequences for BO3 and BO5                                    | You           |
| Coupe de France       | All teams, single elimination; BO1 before the round of 16, BO3 for the round of 16 and quarter-finals, BO5 for semi-finals and final      | Rulebook, you |
| Cup sides and host    | Staff designate the starting-side team; the other picks the overtime side; teams agree on the host                                        | You           |
| Results               | Screenshot proof; the opponent's confirmation validates, staff decide disputes (`result_validation` setting)                              | Rulebook, you |
| Map score             | A map is won at 7 rounds out of 12; at 6–6 a best-of-3 overtime ends it 8–6 or 8–7. Stored as the `game_score` setting                    | You           |
| Re-host | Score kept; one per team per map; staff may allow more at their discretion for a real problem | Rulebook, you |
| Forfeits              | Staff only; warning at the 2nd; automatic exclusion at the 3rd, with appeal and per-team exemption; the 50% rule counts only played matches | Rulebook, you |
| Promotion | Last 2 of a division with a lower one go down, the lower's first 2 go up; the one above the relegated plays the lower's 3rd, as a BO1 before the cup (settings) | You |
| National              | Later; not needed until the owner launches it                                                                                             | You           |
| Rosters               | 5 players and up to 2 substitutes, one of them captain; one owner, up to 3 managers and 1 coach (settings)                                | Rulebook, you |
| Team requests         | Teams change their own officials by request; staff approve additions and handovers within 24 h, with a reason to refuse; removals apply at once | You           |
| Mercato               | Settings (O-35, M-22): always open by default, or announced windows with a move limit, or none. LFR from Season 4: no mercato (`none`), a player who joins plays 24 h later, and plays for at most 2 rosters a season, the count starting again at the cup (and mid-season with two matches each); consent through the roster's link; staff exceptions (O-41, 12 December 2026) | Rulebook, you |
| MOSS                  | Mandatory for every match, one file per player who played, uploaded on the website; no validation without them except by staff with a reason; deleted at season close or sooner (20 November 2026, M-47) | Rulebook, you |
| Replays | Mandatory from Season 4, at least one team per match; accepting public player stats is required at registration | You |
| Platform structure    | Ligo's own home at `/`, games as entry points, `/:org/:comp/:season`, global clubs and teams, a league alone is an organisation with one competition, Ligo's mark always in the footer (section 7) | You |
| Player stats and privacy | Sharing player stats is in Ligo's Privacy Policy and terms of use, accepted by every account; a hard requirement, not a setting (16 November 2026) | You |
| Staff                 | 3–5 people; staff cannot play in the championship                                                                                         | You, rulebook |
| Discord               | One server per league: LFR, LFV, FRFL, LFRL                                                                                               | You           |
| Cheating              | A ban covers LFR, LFV and LFRL                                                                                                            | Rulebook      |
| Team tools            | Private practice book, playbook, team report, scouting, recruitment board, external results, team level and awards (section 17); R6 first | You           |
| Several games         | One player page per person with one tab per game; stat pages built from each title's metric schema; a title declares maps, sides, characters, rounds, score unit and rank queues, and a competition may turn the veto off (16 November 2026) | You |
| Ranks                 | Self-declared per ranked queue of the title; the player picks the one shown; the shown rank is copied at registration (16 November 2026) | You |
| Practice privacy      | Practice data stays private; no public opt-in for now (16 November 2026) | You |
| The bot's role        | The website is where everything is done; the bot notifies, answers its own notifications, reports results with their screenshot, runs the Discord server and looks things up (images with a link); the other commands are removed (16 November 2026). Temporary exception for Season 3's handover (1 December 2026): `/handover` (staff give a team and its club to its owner) and `/roster-add` (a team's officials add a player to its season roster, without the invitation link or the mercato), removed for Season 4. Both take any team of the organisation (2 and 3 December 2026): `/roster-add` puts a player of a team invited to the cup in the season's lineup too, and a player of any other team on its own list of players only, up to the group's limit per roster; `/roster-remove` (3 December 2026) undoes it for the same people and teams: the player leaves the season's lineup (its row ends) and the team's list, with its waiting registrations | You |
| Team obligations      | None: no team is required to upload scrims or enter external events; external results are shown on team pages and never worth points      | You           |
| Match volume          | FRFL and the cup provide the extra matches; the league stays at one BO1 per week                                                          | You           |
| Team level scale      | The 0–10 rubric of section 17                                                                                                             | You           |
| Languages             | Every page, bot reply and image is readable in the reader's language, separate from the league's working language. A Benelux league works in English, but everything is translated into Dutch, French, German, Luxembourgish and English; in the long run, every European language. The message catalog and every `{ fr, en }` label become a map keyed by locale before a Benelux league joins | You |
| Positioning           | League first, tournaments second: the operating system of a league and a data tool for its teams, never a copy of Strave (section 1). R6 matches are played on Ligo, Season 4 included, and Strave is optional (M-63, 10 December 2026) | You           |
| Licence               | Open source under MIT, the licence of the repository since its first commit; the R6 map images and other games' assets belong to their publishers and are not covered (8 December 2026). The repository goes public after M-62 | You |
| Companion app         | A light Windows tray app in Go, outside the pnpm workspace, signed through an open-source signing programme; not Overwolf (a heavy client with ads, a review, and no R6 events in custom lobbies). Optional: the website stays the official route (section 19; 7 and 8 December 2026). On hold: whether R6 needs it depends on teams sending their replays through the website (10 December 2026) | You |
| Paid tier             | An idea for later: premium adds features and never makes a free one worse; league running and team improvement stay free (section 18)   | You           |
| Social images         | One design rendered in every frame (square, portrait, landscape, preview); a posting mode per network: `manual` by default with a free share button, `approve` or `auto`; X only with the league's own developer app and a monthly cap, €0 by default (section 11) | You |
| Calendar              | Weeks follow rounds: `rounds_per_week` rounds per play week, weeks off marked by staff, the last week follows, a warning past the season's end; a rest for an odd count (20 November 2026, M-45) | You |
| Team roles            | Ligo creates a role per roster that has none, or staff link an existing one; Ligo never deletes what it did not create (20 November 2026, M-46). Season 3 only: linking a role invites its holders to the lineup, each accepts or declines (1 December 2026, M-52). Division, cup, captain, owner and team staff roles, named and coloured by staff, and one channel per team, all made by Ligo (12 December 2026, M-69; built 13 December 2026) | You |
| Division staff        | An existing server role per division, picked by staff; its holders act for that division only (20 November 2026, M-05) | You |
| One Ligo per server   | Local development uses its own Discord test server; production keeps the staging server until LFR's (20 November 2026) | You |

**Still open**

Open questions are kept in `docs/open-questions.md`: one entry per question, with what the platform does until it is answered. Questions marked `O-` are for the league owner, those marked `M-` for the maintainer. An answered question moves to the end of that file, and its rule into this document. The rules a league must follow, as decided, are gathered in French in `docs/rules-season-4.md`, the draft of the Season 4 rulebook, with how Ligo enforces each one.

**Sources**

- LFR Season 3 rulebook (screenshots supplied by you)
- [r6-dissect](https://github.com/redraskal/r6-dissect) and [r6-replay-stats](https://github.com/Gipson62/r6-replay-stats)
- [R6 replay folder rotation](https://rainbowsix.fandom.com/wiki/File:Match_Replay_Overview_-_6News_-_Rainbow_Six_Siege)
- [Discord upload limit change](https://neowin.net/news/discord-raises-file-size-upload-limit-for-its-non-subscribers/)
- [Riot VALORANT API launch notes](https://www.riotgames.com/en/DevRel/valorant-api-launch), [Riot VALORANT docs](https://developer.riotgames.com/docs/valorant), [Riot replays FAQ](https://support.riotgames.com/ms-my/valorant/gameplay/replays-faq-pro-tips), [Valorant replay limits (insights.gg)](https://insights.gg/blog/valorant-replay-system-how-to-watch-save-replays)
- Parsers: [ValorantReplayParser](https://www.nuget.org/packages/ValorantReplayParser.Unreal/), [rl-web / boxcars](https://github.com/nickbabcock/rl-web), [subtr-actor WASM](https://www.pkgstats.com/pkg:rl-replay-subtr-actor), [demoparser2](https://github.com/LaihoE/demoparser), [demoinfocs-golang](https://pkg.go.dev/github.com/markus-wa/demoinfocs-golang/v4)
- [ballchasing.com API](https://ballchasing.com/doc/api) and [FAQ](https://ballchasing.com/doc/faq)
- [Cloudflare R2 pricing](https://upstash.com/kb/cloudflare-r2-pricing-in-2026-storage-operations-and-real-monthly-bills)
- VPS prices: [OVHcloud](https://www.itechguides.com/?p=708588), [netcup](https://notes.nicolasdeville.com/helpers/netcup/), [Hetzner](https://agentdeals.dev/digest/2026-w25), [Oracle Always Free](https://standardcompute.com/guides/run-openclaw-on-oracle-cloud-free-tier)

## 17. Team development tools

The league raises its level only if its teams get better, and teams at this level have no analyst and no time to build their own spreadsheets. The platform already collects what they need, so this section turns it into tools a team uses between matches. R6 comes first; nothing here is mandatory for a team, and nothing here changes a standing.

| Tool                    | What a team gets                                                                  | Reads                                      | Visible to          |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------------------ | ------------------- |
| Practice book           | Its scrims, friendlies and cross-league matches, with the stats of a league match | Replays the team uploads, or manual entry  | The team only       |
| Playbook and round tags | A win rate for each of its own strats                                             | The team's tags on rounds it played        | The team only       |
| Team report             | Maps, sides, sites and round situations, next to the division average             | Round facts of official and practice games | The team only       |
| Scouting                | What the next opponent bans, picks and plays                                      | Official matches only                      | Competition setting |
| Recruitment board       | Players looking for a team, teams looking for a player                            | Listings posted by players and managers    | Everyone            |
| External results        | A record of results outside the league on the team page                           | Manager submissions approved by staff      | Everyone            |
| Team level              | A position on the 0–10 scale                                                      | Official results and external results      | Competition setting |
| Awards                  | Player of the week and season awards                                              | Official stats                             | Everyone            |

**Rules that hold for all of it**

- **Practice data stays inside the team.** It never reaches standings, public stats, leaderboards, awards, scouting pages, the team level or any image the bot posts. Two guards enforce it: a practice match has no stage (`stage_id IS NULL`) and its own status (`practice`), and every public query selects by stage and by `validated` status.
- **The workspace is private.** It opens for the owning team's current roster (players, substitutes, coach) and `team_staff`, checked on the server on every request. League staff cannot open it by default (`workspace_staff_access: false`): teams will not upload their strats if a rival's friend can read them.
- **No obligation.** No rule requires a team to upload scrims, enter external events or post a listing. External results are shown, never worth points, seeding or promotion.
- **Access follows the roster.** A player who leaves a team loses access that day; the data stays with the team.
- **Opponents stay anonymous outside the match.** Accounts seen in a practice replay that belong to no platform player are stored as unclaimed `game_account` rows and shown only inside that practice match.

**Practice book**

A practice match is a scrim, a friendly or a cross-league match that one team records for itself. It reuses `match`, `game` and the replay tables, so the pipeline of section 8 produces the same round facts; the differences are below.

|                 | Official match (section 8)                                  | Practice match                                                                                                                  |
| --------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Raw files       | Uploaded to R2 and re-parsed by the worker                  | Not uploaded (`raw_upload: 'never'`); only the parsed JSON is sent                                                              |
| Trust           | `unverified` until the re-parse matches                     | Always `unverified`, which is acceptable for data only the uploader's team reads                                                |
| Team resolution | Both sides must be the match's two lineups                  | One side must hold at least 3 accounts of the owning team's roster; the other side is the opponent                              |
| Round list      | Stitched to the win condition and checked against the score | Every complete round counts, in time order; no win-condition check, since scrims often play on or play a fixed number of rounds |
| Result          | Reported, confirmed and validated by staff                  | The rounds are the result; nobody validates                                                                                     |
| Unknown players | Staff alert                                                 | Stored as unclaimed accounts                                                                                                    |
| Deletion        | Never; status `void`                                        | The team manager can delete it for good                                                                                         |

- **Upload:** the uploader of section 8, opened from the workspace. A folder where neither side matches the team's roster is refused on the spot.
- **Grouping:** one game per lobby (`lobby_id`); lobbies against the same opponent on the same day form one practice match. The team can merge or split them afterwards.
- **Opponent:** linked to a platform team when at least 3 of its accounts are on that team's roster; otherwise a name typed by the uploader.
- **Stats:** level 1 `stat` rows are written for the owning team's players only. Round facts cover both sides, as in any replay.
- **Storage:** one recording per round is kept, at 6–8 KB of JSON per round, so a 12-round map is under 100 KB. A per-team quota (`practice_quota_mb`) protects the database.
- **Manual entry:** date, opponent, map, score and starting side, for sessions without replays. A manual round sheet (side, site, strat, won) comes later.
- **File already used:** a replay whose `sha256` belongs to an official match is refused; that match is already in the report.
- **Scrims found through the RCS often have no replay.** Its rules keep the replay system off in every scrim unless both teams agree beforehand, because replay files can be leaked (read 15 December 2026). Manual entry is therefore a main path, not a fallback, and the workspace reminds a team to ask its opponent before recording. The companion app (section 19) has the same limit for scrims. League matches are not concerned.

**Playbook and round tags**

A replay knows the map, the site, the operators and who won the round. It does not know which strat the team called, so the team says so.

- **Playbook:** the team's own list of strats, each with a name, map, side, optional site and notes. Strats are archived, not deleted, so old rounds keep their tag.
- **Round tags:** one strat and an optional note per round, on any round the team played, practice or official. Tags are the team's private data even on an official match.
- **Tagging page:** the round list of a game with side, site, operators and outcome. The team picks a strat per round, and "same as the previous round on this site" fills runs quickly.
- Untagged rounds still count in the map, side and site views.

**Team report**

The report is the workspace's home page. Filters: scope (official, practice or both), dates, map, opponent and the five players on the round.

| View            | Shows                                                                                                           | From                            |
| --------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Map pool        | Games and rounds per map, map win %, attack and defence round win %                                             | `game`, `game_round`            |
| Sides and sites | Defence: how often each site is picked and its round win %. Attack: round win % against each site               | `segment_round.site`            |
| Strats          | Rounds and win % per strat, next to the team's average on the same map, side and site                           | `round_tag`                     |
| Opening duel    | Share of rounds with the opening kill; round win % after winning it and after losing it                         | `round_player`                  |
| Player counts   | Round win % from each (own alive, opponents alive) state reached, the states the impact rating uses (section 9) | `kill_event`                    |
| Trades          | Share of the team's deaths that were traded; trades given                                                       | `round_player`                  |
| Plants          | Attack: share of rounds with a plant and win % after it. Defence: win % after the opponent's plant              | `round_player`, `segment_round` |
| Round endings   | How rounds are won and lost: eliminations, defuser, time                                                        | `segment_round.win_condition`   |
| Operators       | Pick counts and round win % per operator, per side and map                                                      | `round_player.operator`         |
| Players         | The metrics of section 9 per player, on the selected scope                                                      | `stat`, `round_player`          |

- **Benchmark:** each figure sits next to the division's average for the same metric, computed from official matches only.
- **Sample size:** the number of rounds is always shown. A percentage is hidden under a minimum (`report_min_rounds`, default 10), because nine BO1s give about 100 rounds a season and a site may have five.
- **Computation:** pure functions in `packages/core` over round facts. Counts are summed first and divided last, as everywhere else.
- **Players in the report:** teammates see each other's figures inside the workspace. Public pages still follow `stats_consent_at`.

**Scouting**

Preparation is where organised teams separate from the others, and the data is already public in spirit: anyone who played the team has seen it.

- **Tendencies tab on `/teams/:slug`**, from official validated matches only: veto history (bans in order, maps left open), record per map, attack and defence round win % per map, defence sites picked and their win %, operator pick counts per map and side.
- **Match preview on `/matches/:id`** before the match is played: the two teams' tendencies side by side and their past meetings.
- **Team-level figures only.** A split per player appears only for players with stats consent.
- **Coverage** is shown ("7/9 maps with replays"). One team's upload covers both sides of a match, so a team cannot hide by not uploading.
- **Setting:** `scouting` is `'public'`, `'teams'` (logged-in members of registered teams) or `'off'`.

**Recruitment board**

Good players in the lower division should be easy to find, and teams short of a player should not have to fold.

- **Player listing**, from `/me`: roles, availability, languages and a short note. It shows the rank from `game_account`, a link to the player page (stats only with consent) and a link to the Discord profile.
- **Team listing**, from `/teams/:slug/manage`: the role wanted and a short note.
- Listings expire after 30 days unless renewed (`listing_days`). The bot posts new ones in the league's recruitment channel when one is configured.
- **A listing is an advert, not a move.** Every roster change still goes through a mercato window and staff approval (section 7).
- **Who may list:** `listing_requires_free_agent` (default true) limits player listings to players on no roster in that competition. Whether a rostered player may list is a question for the owner (section 16).
- The player page doubles as a CV: seasons, teams, divisions, awards and results (below).

**External results**

Teams are encouraged to play outside the league by showing what they achieve there, in the manner of a Liquipedia results table.

- **Submission:** the team manager picks or creates the event, then enters the placement (3rd, 5th–8th), the number of teams, the date, the players who took part and a link to the bracket or results page as proof.
- **Approval:** staff approve or reject each submission, audited. Nothing appears in public before approval. Staff also set the event's tier.
- **Results tab on `/teams/:slug`:** approved external results together with the team's results on the platform (final ranks, cup runs, titles). Platform results are derived from closed seasons and brackets, never typed, except for seasons played before Ligo (below).
  - Platform results built early (maintainer, 15 December 2026), as "Saisons passées" on the team page: for each closed season, the final rank, the round reached in the cup, the lineup as the season ended, and which of its starters are in the team now ("4 sur 5"), the RCS's question. The season ended with its last day (`ends_on`, or its last counted match's day when later), or when staff closed it if sooner: someone who leaves between the final and the closing did finish it. "In the team now" means on its own list or in its lineup of a season not over, starter or not. A place that changed hands counts for the team the final table shows. External results, titles and the tab itself wait.
  - Seasons played before Ligo, such as LFR's Season 2 (maintainer, 15 December 2026): the competition's staff type them at `/admin/:org/:comp/past-results`, a line per team of the organisation in that game, with its division, its final rank and its cup result, each optional. They are kept in `past_result`, every change audited (`past_result.save`), and shown on the team page after the seasons played on Ligo, marked as entered by the league and without a lineup. A season whose name is one of the competition's seasons on Ligo is refused: its results come from its matches.
- **Player pages** show the results a player earned while on the roster.
- The platform calls no external API for this.

**Team level**

The scale is the maintainer's 0–10 rubric:

| Level   | Meaning                                                              |
| ------- | -------------------------------------------------------------------- |
| 0       | High-rank five-stack with no structure or practice                   |
| 1–2     | Very weak organised team, barely above ranked                        |
| 2.5–3.0 | Low amateur, bottom of a local league                                |
| 3.0–3.5 | Typical organised grassroots team, competitive within a local league |
| 3.5–4.0 | Strong side of a local amateur league                                |
| 4.0–5.0 | Top national amateur, regular in decent open qualifiers              |
| 5.0–6.5 | Solid Challenger or tier 2                                           |
| 7.0–8.5 | Regional league standard                                             |
| 9.0–10  | Major and Six Invitational contenders                                |

The formula is not settled (section 16). Its shape follows from one limit: results inside a closed group only rank its teams against each other; they cannot say where the group sits on the scale. So the level has two parts.

1. **Relative strength.** One rating per team and title, updated on every validated official match, carried across seasons and shared by every competition of that title on the instance. OpenSkill is already a dependency (mixed mode). Forfeits do not move it.
2. **Position on the scale.** Anchors place the group:
    - a baseline per division and season, set by staff (`level_baselines`);
    - approved external results: each event tier maps a placement to a level band (`event_tiers`), and a team whose results sit outside its computed level moves toward that band.

- The level is computed from matches, results and settings; it is never stored or edited by hand.
- A cross-league event run on the platform as its own competition is official and counts. A cross-league match a team uploads to its practice book does not.
- **Display:** one decimal with the band's label, hidden until the team has played a minimum number of matches.
- **Setting:** `team_level` is `'public'`, `'teams'`, `'staff'` or `'off'`. It starts at `'staff'` until the formula has been checked against a full season: a public "2.6" can cost the league a team.

**Awards**

- **Player of the week**, per division: the best value of one metric among consenting players, over that week's validated games with replay stats, above a minimum number of rounds. Metric and minimum live in `competition.awards_json`.
- **Season awards** use the same rule over the whole season; the list of awards is a setting.
- An award is computed when the week's last match is validated, posted by the bot with an `award-card` image (section 11), and kept as an `award` row, so the announcement stays true if a later correction changes the numbers.
- Leaderboards (section 9) are unchanged.

**Pages**

| Route                                | Who                  | Content                                                        |
| ------------------------------------ | -------------------- | -------------------------------------------------------------- |
| `/teams/:slug/workspace`             | team members         | Team report                                                    |
| `/teams/:slug/workspace/matches`     | team members         | Practice book: list, replay upload, manual entry               |
| `/teams/:slug/workspace/matches/:id` | team members         | Games, rounds and round tags of one practice or official match |
| `/teams/:slug/workspace/playbook`    | team members         | Strats                                                         |
| `/teams/:slug` (tabs)                | everyone, or setting | Tendencies, results                                            |
| `/:org/:comp/recruitment`            | everyone             | Player and team listings                                       |
| `/:org/:comp/:season/awards`         | everyone             | Weekly and season awards                                       |
| `/staff/external-results`            | staff                | Approval queue, events and tiers                               |

**Schema additions** (not part of schema v1; each needs its migration)

```
-- changes to existing tables
match           + kind ('official'|'practice'), default 'official'; stage_id becomes NULL for practice;
                status gains 'practice'; CHECK ((kind = 'official') = (stage_id IS NOT NULL))
game_account    player_id becomes NULL          -- an account seen in a replay, with no platform player
league_guild    + recruitment_channel_id NULL

-- practice book and playbook
practice_match  match_id PK, owner_team_id, kind ('scrim'|'friendly'|'cross_league'),
                opponent_team_id NULL, opponent_name NULL, played_at, notes NULL, created_by
strat           id, team_id, title, map, side ('attack'|'defense'), site NULL, name, notes NULL, archived
round_tag       team_id, segment_id, local_n, strat_id NULL, note NULL, tagged_by, at,
                PRIMARY KEY (team_id, segment_id, local_n)

-- recruitment, external results, awards
listing         id, competition_id, kind ('player'|'team'), player_id NULL, team_id NULL, roles_json,
                note, status ('open'|'closed'), created_at, expires_at
external_event  id, org_id, title, name, organiser NULL, url, tier NULL, ended_on
external_result id, event_id, team_id, placement_from, placement_to, teams_count NULL, roster_json,
                proof_url, status ('submitted'|'approved'|'rejected'), submitted_by, reviewed_by NULL, at
award           id, season_id, division_id NULL, kind, week NULL, player_id NULL, team_id NULL,
                metric, value, at
```

The team level adds no table: baselines and event tiers are settings, and the rating is recomputed from matches and cached by the data version counter.

**Other titles**

- The practice book with map and score, the recruitment board, external results, the team level and awards need nothing specific to a title.
- The site, strat and round-situation views need round facts, which only R6 replays produce today. Another shooter gets them when its normaliser emits round facts; its title folder then names its own dimensions (R6's site and operator are another game's bomb site and agent).

## 18. Paid tier and funding

A paid tier is an idea for later, not a phase of section 15. Nothing here is paid unless you decide to charge for it; caster overlays are already built and remain free for now. It is written down now so that no earlier choice makes it harder.

Ligo's code is open source under MIT (section 16), so anyone may run their own copy, paid features included. A paid plan sells the hosted service at `ligoleague.eu`, its storage and its support, never access to the code.

**Why**

Once several leagues run on one instance (LFR, LFV, FRFL, LFRL, Benelux R6 and others), with their divisions, cups, hundreds of teams and replays for several titles, the €5–10 a month of section 13 may no longer cover hosting. The money should also help the prize pools of competitions Ligo sponsors officially. An estimate, to check against real numbers when it happens: the instance stays within about €10–20 a month for a few hundred teams, as long as raw replays keep the one-season retention of section 8. Raw replays are the cost that grows; the database, the bot and the images stay small.

**Principles**

- **Premium adds features; it never makes a free feature worse.** No quota is cut from a free feature to sell it back.
- **Everything that runs a league stays free:** registration, rosters, schedules, the veto, results, disputes, standings, brackets, public stats and images.
- **Everything that helps a team improve stays free,** with no cap: the practice book, scrim stats and the other tools of section 17 are the heart of Ligo. If a team gets even 5% better from its own scrim stats, that is the goal.
- **Paid features are hard to build or costly to run,** and sit outside the core: expensive tools by themselves, never stats or spreadsheets.
- **No paid feature gives an edge in a competition.** Scouting an opponent, for example, stays a competition setting that applies to every team alike.

**Organisers: the main paid tier**

A league plan, paid by the organisation (the org of section 1), is the best fit: one payer per league, and features that cost the free tier nothing.

| Feature                          | What the organiser gets                                                           |
| -------------------------------- | --------------------------------------------------------------------------------- |
| Own address and brand            | A custom domain or subdomain, and no Ligo branding on the site or images          |
| Image themes and sponsor slots   | Custom themes for standings, match and stat images; sponsor logos on images and pages |
| Caster overlays                  | Free for now; built and usable by league staff and active commentators. Staff grant or revoke a `commentator` accreditation on `/staff`; commentators can use their own OBS addresses but cannot manage other addresses. Active commentators also hold the league's Discord caster role once staff turn it on (section 6, league roles; built 13 December 2026). Each of them, staff included, has a rehearsal (`/matches/:id/rehearsal`, maintainer, 13 December 2026): a made-up match of two of the season's teams on their own rehearsal scenes (`/overlay/<token>/rehearsal/<scene>`, marked "Répétition"), whose veto they play for both teams with the competition's sequence and pool; it never touches the league's broadcast, a match or a veto. After a test with two people (maintainer, 15 December 2026): the scenes' maps show the website's pictures; a saved name or camera shows within seconds without reloading the OBS source and without cutting the other cameras, before a match is on air too; a camera frame without a link shows the league's logo, one that connects says so behind its video, and one marked as a webcam of the caster's own OBS (`in_obs`) stays transparent; the countdown (`countdown_at`, an instant) is started for some minutes or until a time from its own card, ticks every second on the server's clock and disappears at zero. A rehearsal's settings and countdown are its own. A tenth scene, Cinématiques (`cinematics`, maintainer, 15 December 2026), fills the screen with the maps' videos one after another, muted and in a loop, with the league's logo and the countdown in a corner: the map being played alone once the veto has given it (maintainer, 17 December 2026), the season's map pool before that, every map in play without a match on air; a map without a video is left out, and without any the usual background shows. Cameras stay connected between scenes only if OBS keeps the sources loaded (docs/setup.md). Two MVP scenes (`mvp-map`, `mvp-match`, maintainer, 17 December 2026) show a player's name, team, K/D/A, K/D, KOST, headshots, opening kills, clutches and score, beside their most played attacker and defender. The score sums each player's totals times the league's weights (`ruleset.mvp`: kill +1, clutch won +1, opening kill +0.5, KOST round +0.5, assist +0.25, trade kill +0.25, death −0.5, opening death −0.25); equal scores are ordered by kills, then fewer deaths, then KOST rounds. A map's MVP is its best player, of either team; the match's comes from the winning team once the score typed decides the series. The SVP is the best player of the other team. Every player can be it, stats consent or not (M-36). The figures come from the replays' counted rounds, before any result is reported: commentators send their own recording of each map from the broadcast page, the parsed rounds at once and the raw files on a click; it never counts as a team's required replays. A private leaderboard on the broadcast page ranks the players of each map and of the match and says what each did best; a click puts a player on the scene until the next map's figures arrive (`broadcast.live_json.mvp`). Missing replays are told there and on the match scene. Rehearsals have made-up figures. Animations are a beta (maintainer, 19 December 2026): each scene, rehearsal ones too, also has an address ending `?beta=1`, offered to everyone who sees the addresses, which loads `static/overlay-beta.js` on the same page. Its parts come in one after another when OBS or Streamlabs puts the source on air (`obsSourceActiveChanged`) and when the page opens; a refresh animates only the figures that changed (a stat, a score, a series dot, a map's result, an operator), and another player, team or champion plays the whole entrance again; a band of light crosses the background's main lines every 16 seconds. The camera frames, in their own layer, are never touched. An element is hidden or moved only for the length of its animation, so a failure leaves the usual scene. The stream's events are part of the beta (maintainer, 19 December 2026): short overlays on the beta scenes only, set by league staff (`broadcast.settings_json.events`: on or off, a gap between two, at most so many per round, the stream's estimated delay, an optional multi-kill window, each kind on or off with its minimum and its form, and up to 12 league messages, text with the league's logo, on demand, every so many minutes or after each map; three presets) and controlled by casters (sync, ±2 s, pause, test, show a message). The kinds: multi-kill (2K to 5K, "ACE", counted per round, at the kill that makes it), clutch (1vN, at the round's end), opening kill, trade, round won (off by default), map won and match won (from the score typed, no file). Round score and single kills are left out (already in the in-game bar, or too many). The forms: a line in the in-game bar with the team's side lit, a corner or a band bottom left (bottom right where a camera is), or the full screen on scenes without the game; round moments show in game only. They look like the scenes and the pictures (maintainer, 19 December 2026): a small spaced label (the team, or the league for its messages) over a large narrow title, the map cards' slanted edge, a wipe in and out with one band of light, the team's colour by its place (blue on the left, red on the right) and the league's three colours under its messages; the full screen is one slanted band across the middle. The browser of the PC with the game follows its `MatchReplay` folder (File System Access API, Chrome or Edge) and sends each round's parsed file once written (`POST /api/broadcast/rounds`, staff or commentators, the current parser build only); it can also replay a past match's folder as if live. A round's moments are timed on its own clock (its start plus seconds from the action phase); the stream's offset is estimated from when files arrive and the delay setting, or set by a caster's sync on a round's action phase. Planning is pure (`packages/core` `admitEvents`): forced events (results typed, tests, messages shown) first, then by priority (5K 100, 1v3+ 90 to 96, match won 98, map won 85, 4K 80, 1v2 60, 3K 55, message 50, 1v1 30, opening kill 25, 2K 20, trade 15, round won 10), never within the gap of another or past the round's limit, an event less than 5 s away never put back, one late by over 3 s dropped. Events live in `broadcast.live_json.events` (and a rehearsal's own), with no table; the scenes read them every 2 s (`/overlay/<token>[/rehearsal]/events?scene=`). Receiving a round writes no audit line; settings and caster controls do. |
| More storage                     | More space, or a longer retention of raw replays than one season                  |

Several tournaments running at the same time are not a paid feature: they are not limited today, and become one only if they ever cost real resources.

**Automatic social posting** (proposed, maintainer, 14 November 2026; open: M-25)

The rule: **users pay for what costs money.** Posting to X costs money for every post, so automatic posting may join the league plan. Two ways are on the table:

- **The plan unlocks X only.** `approve` and `auto` stay free on the free networks (Bluesky, Mastodon, Facebook, Instagram); the plan unlocks them for X. This follows the rule most closely, and is the maintainer's preference.
- **The plan unlocks automatic posting on every network.** Simpler to explain, but it charges for posts that cost nothing to send.

In both, the `manual` mode, the images page and the share button stay free (section 11), and the league pays X itself through its own developer app and the cap it sets.

**Teams: advanced analysis, maybe**

Stats and spreadsheets from a team's own replays stay free. A paid tier for teams makes sense only for tools that are expensive by themselves: hard to build, maintain and host, often once per title. Examples:

- **A replay visualiser:** a 2D map replaying each round from the replay, like [VaLab](https://www.valab.gg/) for Valorant. Not for R6: [r6tv](https://r6tv.online/) does it for free and Strave has one (section 1, other platforms). Only for a title with no good free viewer.
- **Position analysis:** reading player positions from replays to point out placement problems or measure reaction times.

Both depend on what each title's replay format exposes and what its parser can decode; they need research before they are even a plan.

Every paid tool says on its page that it is paid and why (what it costs to build, maintain and host), and links to a free alternative when one exists.

**Players**

No paid tier is planned for players: cosmetic perks (a profile banner, a badge, a custom stat card) bring too little to be worth a price. They may become thanks for donors instead.

**Donations and sponsors**

- **Donations:** yes. A public page shows what hosting costs and what went to prize pools, so donors see where the money goes.
- **Sponsors:** a sponsor for Ligo itself would cover hosting and prize pools almost at once. To look into (M-24).
- **Donations first:** if donations alone cover what Ligo needs, there is no paid tier at all.

**Structure** (maintainer, 14 November 2026)

- **Ligo becomes a Belgian ASBL,** with a second founder, once the platform runs well enough to be worth the paperwork. Until then Ligo takes no money.
- **The ASBL receives all the money:** donations, paid plans, sponsors.
- **The maintainer is paid for developing and maintaining Ligo,** once the money allows it, in two stages:
    1. **Volunteer.** The flat volunteer allowance (about €43 a day, capped at about €1,700–1,800 a year, both indexed yearly), plus real transport costs. A log of the days worked is the proof. The ASBL pays its own bills (VPS, R2, domain) directly rather than reimbursing them.
    2. **Self-employed, per feature.** Once the money justifies it, contracts like "build feature X for Y€". The board approves each one only when the money is already in the account and a reserve for hosting remains. The price is fair (estimated days at a normal freelance rate, written in the decision). The contract says who owns the code. Each contract is listed on the public funding page. The switch happens on a set date, never mixing both statuses for the same work.
- **What is left goes to partnered leagues,** as sponsorship and prize pools, so Ligo stays a real non-profit.
- **Belgian ASBL law:** an ASBL may not give its founders, members or administrators any financial advantage beyond fair pay for real work (CSA, articles 1:2 and 1:4). So the maintainer's pay is an amount fixed in advance, in proportion to the work, decided by the board without the maintainer's vote (conflict of interest), never "whatever is left at the end of the year". Combining the roles of administrator and paid worker has rules of its own (self-employed or employee); see an accountant or a guichet d'entreprises when the ASBL is founded.

**Publisher licences** (maintainer, 14 November 2026)

Ligo funds prize pools only in titles whose publisher's community competition licence allows donations and a paid tier to fund them. Whether it supports the platform features for the other titles is still open (M-24). Riot's licence limits prize pools and monetisation for Valorant (LFV); Ubisoft and Epic have their own.

French law on paid video game competitions (loi pour une République numérique, 2016, and its 2017 decree) may count prize pools funded by the players who compete as paid entry. Whether it applies when a Belgian ASBL funds prizes in a French league is still open (M-24).

**Public funding** (leads, not checked in detail, November 2026)

- **Sport subsidies (Adeps in the Fédération Wallonie-Bruxelles, COCOF in Brussels):** they require affiliation to a sports federation the FWB recognises, and esport has no such federation yet.
- **The Belgian esport federations:** the Belgian Esports Federation (BESF) and WalBru Esport for French-speaking Belgium. The BESF received National Lottery support in 2021. Joining one may open doors that a lone ASBL cannot.
- **Wallonia, through Digital Wallonia:** it supports Walga, which runs esport events across Wallonia. The 2024–2029 regional policy declaration (DPR) promises more support for esport and the sector around it.
- **Erasmus+:** Small-scale Partnerships in sport or youth, aimed at grassroots organisations new to EU funding. One Erasmus+ sport project (ISCA, European Grassroots Esports) already brings young gamers into grassroots sport. It needs European partners, which partnered leagues abroad could be.
- **Cities and provinces:** youth and sport services, and calls for projects such as those of the King Baudouin Foundation; to check case by case.

**Payment fees**

About €0.25 + 1.5% per card payment in the EU, about 10% of a €3 payment; yearly plans cost less in fees.

## 19. Companion app

Phase 11 (section 15), decided on 7 and 8 December 2026, **on hold**. R6 matches stay on Ligo (M-63, 10 December 2026), so the app's first job would be R6 replays and MOSS files; whether it is needed depends on teams sending them through the website, which the rest of the Season 3 cup shows. **To rethink before it is built** (maintainer, 10 December 2026): players close every app to gain FPS, so an app that runs during the match may not be used. Proposed, not decided: an app opened after the match, which finds the files and sends them, without live scores. Picking the right replay folders and sending every player's MOSS file by hand is where teams lose the most time on match day. Teams agree to install an app if it is light and never gets in the way of playing; Strave's client is found heavy. R6 writes each round's `.rec` file as soon as the round ends (checked by the maintainer, 7 December 2026), so an app can read a match as it is played without touching the game.

**Principles**

- **Light.** A tray icon and one executable: no browser engine, nothing running while the game runs except watching two folders.
- **Files only.** The app reads the files the game and MOSS write, and asks Windows whether the game is running. It never reads the game's memory, process or network traffic, so it has nothing to do with the anti-cheat.
- **Never slows the game.** During a match it sends at most a few KB per round. Raw replays (100–170 MB per map) and MOSS files go once the game is closed.
- **Optional.** The website stays the official route for every file (section 8), and every action of the app can be done there (section 3). The app holds no league logic: the server's services decide, as for a browser upload.
- **Private.** Only files of the player's own Ligo matches leave the PC, and the scrims the player chooses to send to their team's practice book (section 17; maintainer, 10 December 2026). Other replays (ranked, unranked, other scrims) are never read beyond their folder's date.
- **Windows first,** where R6, MOSS, Rocket League and CS2 run.

**Technology**

- Go, in `desktop/` at the repository root, outside the pnpm workspace like `parsers/r6`. It builds the r6-dissect fork natively; `pnpm parsers:compare` already checks that the native and WebAssembly builds give identical output, so the server lists the app's parser builds next to the WebAssembly ones and accepts their JSON on the same terms.
- Windows notifications and the tray menu only; no UI framework.
- **Later** (maintainer, 8 December 2026; not before v2): a window showing the website's pages a player uses most, through Windows' own web view, so the app stays light.

**Sign-in**

- A device code: the app shows a short code and opens `/device`, where the player, signed in with Discord, confirms it. The server gives the app a token tied to that account.
- The token is listed on `/me`, where the player revokes it; it is kept in Windows' credential manager and never logged.
- What it allows: sending replays and MOSS files for the player's own matches, under the same rules and limits as the browser (section 8), and reading the player's notifications. Nothing staff can do, even for a staff member.

**v1: files sent by themselves**

1. **Watching.** The R6 `MatchReplay` folder, found by itself or picked by the player, and MOSS's output folder, picked by the player (M-61).
2. **Matching a match.** The app asks the server for the player's matches of the day. A replay folder recorded within a match's window (2 hours before to 8 hours after, as the uploader's default) belongs to it; the server then checks it as for any upload (who sends, known players, the map).
3. **Sending.** Once the game is closed: each round's JSON, then the raw files in the background, resumable, through the same signed links as the browser. A MOSS file goes once it has stopped changing, sent exactly as written and never opened (opening it breaks its integrity).
4. **Notifications,** chosen per player on `/me`: a match soon, with the reminder to start MOSS; their turn in the veto; a score reported by the opponent, to confirm on the website; files still missing for their match. A click opens the page on the website.
5. **The tray menu** shows the player's next match and what was sent or is waiting.

**v2: live scores**

- Each round's JSON is sent as soon as its file appears. The server reads it with its normaliser and keeps a live score per game.
- The match page updates through server-sent events, and the match channel's post is edited (at most every few seconds), both with a "Live" tag.
- The live score is unofficial: it comes from one recording until the other team's agrees, and says so. The result of record does not change: report, confirmation, validation (section 4). A final live score that differs from the reported one alerts staff, like a stitch that does not apply.
- A re-host shows the new lobby live; stitching (section 8) decides the map at the end, as today.

**Trust**

- The model of section 8, unchanged: the app's JSON is untrusted until the server re-reads the raw file, and parser versions are pinned. The app's own version is pinned too: an outdated build is refused with a message to update.
- The installer and every update are signed (Authenticode), and the app checks an update's signature before installing it. It installs for the user, without administrator rights.

**Other titles**

- Rocket League `.replay` files and CS2 demos fit the same way once their leagues join Ligo and their parsers exist (demoinfocs-golang is in Go; boxcars is in Rust, so the app would send Rocket League's raw files for the server to read).
- Valorant writes no replay files: only MOSS and notifications.

**Distribution**

- GitHub Releases of the public repository, built from a tagged commit by GitHub Actions and signed there. The signing route: SignPath Foundation, free for open-source projects (its conditions to check when applying); a low-cost certificate for open-source developers otherwise. The request starts before the code, since it takes the longest.
- Windows SmartScreen builds an app's reputation over its first downloads, so early installs may still warn. Ligo's download page explains it and links to the release's checksums.
- Overwolf was considered to avoid signing and turned down: every player would run the Overwolf client (heavy, with ads), each release goes through Overwolf's review, and its R6 game events do not work in custom lobbies.
