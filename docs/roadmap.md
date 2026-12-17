# Ligo — roadmap

What is still to build, as of 18 December 2026. Built from the design document's roadmap
(section 15), `docs/open-questions.md` and the code.

This file tracks; it does not specify. The rules and the details are in `docs/design.md`, which
wins if the two disagree. Tick a line in the commit that ships it, add a line as soon as a feature
is asked for, and remove nothing: a dropped feature moves to [Dropped](#dropped) with its reason.

**Marks:** `[ ]` to build · `[x]` built · **(decision)** waits for an answer ·
**(check)** noted earlier, not verified against today's code.

## Where the phases stand

| Phase                     | State                                             |
| ------------------------- | ------------------------------------------------- |
| 0 Foundation              | Built                                             |
| 1 Results and standings   | Built                                             |
| 2 Match workflow          | Built                                             |
| 3 Website, then the look  | Built, except the widgets and some polish         |
| 4 Schedule and channels   | Built                                             |
| 5 R6 replays              | Built                                             |
| 6 Season end and cups     | Partly: cup and next season's places              |
| 7 FRFL mixed mode         | Not started                                       |
| 8 Rocket League           | Not started (after Valorant)                      |
| 9 Polish and expansion    | Partly: image frames and the manual images page   |
| 10 Team development tools | Not started, except past seasons on a team's page |
| 11 Companion app          | On hold                                           |

## Now: until the cup final (20 December)

Features are frozen since 15 December: fixes only.

- [ ] Stream dress rehearsal with two people, on rehearsal scenes (`docs/setup.md`, steps 77–78)
- [ ] After the final: rehearse the deploy of branch `cleanup`, then merge it (`docs/cleanup.md`
      on that branch)

## Valorant: as soon as possible, right after the final

Schedule, results, teams and manual K/D/A work today (LFV).

Replays are read with [vrfkit](https://github.com/yakisoba0728/vrfkit) (maintainer, 18 December
2026), for its fast updates. It reads replay files only, but its authors recovered each patch's
decoding from the game's executable, which Riot could object to. The parser stays replaceable,
and manual stats remain the fallback.

- [ ] Get the replay of a real custom game and read it with vrfkit. To check: custom games are
      recorded (the design document says they are not; reported added in patch 12.00, with the
      lobby owner turning recording on), and where vrfkit runs (Rust, Apache-2.0, no WebAssembly
      build, while Ligo parses in the browser and again on the server)
- [ ] Scope Valorant support, then write it in the design document (**decision**)
- [ ] Valorant parser, normaliser and metric schema from replays
- [ ] Register Ligo on Riot's developer portal: Riot asks it of any product serving players,
      whether or not it uses the API
- [ ] Apply for a production key: a working site; players opt in by signing in with Riot before
      their stats show; scouting opponents before a match is not approved; Riot asks products to
      take data from its supported services, which vrfkit is not
      ([policy](https://developer.riotgames.com/docs/valorant))

HenrikDev's unofficial API is not used for now: it is not endorsed by Riot and could count
against the application.

## Before Season 4 (mid to late January 2027)

Everything the design document marks as blocking for Season 4 is built. What is left:

- [ ] Publish a rulebook version, so that registration opens (right after the final)
- [ ] Close Season 3 and create Season 4 from its final places (**decision:** O-43, question 5)
- [ ] Apply the teams' questionnaire answers as settings (**decision:** O-19, O-34, O-37, O-40,
      O-41, M-41, M-48)
- [ ] Prefill a returning team's Season 4 lineup from Season 3 (**check**)
- [ ] Copy button for a team's invitation link (**check**)
- [ ] Discord `/register` respects the registration closing date (**check**)
- [ ] Destructive buttons no longer styled as primary (**check**)
- [ ] Home page rethought from proposal E (**check** what is left)
- [ ] Admin settings pages made clearer (**check** what is left)

## Phase 6: season end and cups

Needed when each is first used: the cup, then the end of Season 4.

- [x] Single-elimination cup: seeds or random draw, invited teams, BO1 / BO3 / BO5
- [x] Next season's places: promotion, relegation, skipped barrages
- [ ] Barrage matches scheduled and played on Ligo
- [ ] Tie-break matches (`tiebreak_match`) (**decision:** O-40)
- [ ] Cup draw that keeps the favourites apart (**decision:** O-39)
- [ ] Loser bracket as a cup format (**decision:** whether LFR's cup uses it, O-39)
- [ ] Who holds a slot, and carrying it to the next season (**decision:** M-41)
- [ ] Draw two league matches a week in groups of 4 teams (**decision:** O-37)
- [ ] `champions` and `season-end` images
- [ ] Several competitions in one Discord server (**decision:** M-16)

## Stream and casters

Casters are not paid, so these are to help them.

### Overlays

- [ ] One personal link, set up in OBS once: it covers every league the person casts, shows the
      match they put live, and nothing the rest of the time. Today an address is already kept
      from match to match, but it is one per league and per scene, and shows the league's match
      on air, whoever put it there (**decision:** one address per scene, or a single one whose
      scene is picked on the website)
- [ ] Chances to win the map and the match, shown on the overlay
- [ ] Overlays set per game
- [ ] A league's own images and backgrounds
- [ ] A league's own overlays: Ligo provides the data, the league builds the look in an editor,
      with raw HTML and CSS as an option. No JavaScript, and nothing loaded from outside, since an
      overlay's address is secret (**decision:** how far the editor goes)

### Private caster stats

Visible to casters only. The pages can be built before; they become useful with a whole season of
Season 4 data.

- [ ] A team's usual bans and picks
- [ ] A team's results on each map, and whether it has ever played the current one
- [ ] How a team usually plays (sides, sites, operators or agents)
- [ ] Any other figure that helps a cast
- [ ] A caster who also plays in the league: what they may see (**decision**)

## Team page stats

A wall of stats for each team, mostly private: teams complain that public stats give away how they
play. Built on phase 10's team report.

- [ ] The team's own wall of stats, seen by the team only
- [ ] What, if anything, is public (**decision**, per league setting, private by default)

## Phase 7: FRFL mixed mode

- [ ] Lineups per match
- [ ] Balanced team proposals (OpenSkill)
- [ ] Player standings
- [ ] Per-user channels

## Phase 8: LFRL Rocket League

- [ ] Replay parser (boxcars) compiled to WebAssembly
- [ ] Rocket League normaliser and metric schema
- [ ] Rocket League images

## Phase 9: polish and expansion

### Stats

- [ ] Leaderboards with coverage, and `/leaderboard`
- [ ] Impact rating (it also decides a round's MVP, M-37)
- [ ] `/stats player` and `/stats team`, with their cards

### Images and social posting

- [x] Square, portrait, landscape and preview frames; images page in `manual` mode
- [ ] `game-day`, `week-schedule`, `game-on` images, and which post on their own (**decision:**
      M-18)
- [ ] `veto`, `team-move`, `roster-move`, `roster` images
- [ ] Automatic posting, `approve` and `auto` modes (**decision:** M-25, M-26)
- [ ] A design of its own for each league's images (**decision:** M-17)

### Website

- [ ] A person picker wherever someone must be named, or invitation links and notifications
- [ ] Rulebook maker: a template per language, filled from the league's settings
- [ ] Impersonal wording on every page (no "tu")

### Organisations

- [ ] National regions and playoffs (**decision:** O-18)
- [ ] Other organisations on the same instance

## Phase 10: team development tools

In this order. The first two need only phases 3 and 5, so they may come before phases 7–9
(**decision:** M-13).

- [ ] Practice book (replay upload, manual entry) and team report (**decision:** M-11)
- [ ] Playbook and round tags
- [ ] Tendencies tab and match preview, private by default (the design document says public)
- [ ] External results and the results tab (past seasons are already shown)
- [ ] Recruitment board (**decision:** O-22)
- [ ] Awards (**decision:** M-12)
- [ ] Team level (**decision:** M-10)

## Phase 11: companion app (on hold)

To rethink first: whether it runs during the match, and whether teams need it at all.

- [ ] v1: device sign-in, replays and MOSS files sent by themselves, notifications
- [ ] v2: live round scores

## Asked for, not yet in a phase

- [ ] `/embed/...` widgets for other websites (**decision:** M-43; planned with the look)
- [ ] Weekly page of moments, with clip links from players (M-67; after Season 4's blocking items)
- [ ] Screenshot requirement as a league setting (**decision:** M-70)
- [ ] `/moss` command (**decision:** M-66)
- [ ] More team settings: social links, banner, primary contact, archiving… (**decision:** M-55)
- [ ] Dark version of a league's logo, once a league has one (M-65)
- [ ] Removing a sanction (**decision:** M-06)
- [ ] Standings for a title scored in games (**decision:** M-38; no such league yet)
- [ ] Cup-invited teams in `/staff`'s list of teams to remind (M-59)

## Later ideas

Not planned (design document, section 18): a paid plan for organisers, donations, a replay
viewer or position analysis for titles with no free one.

## Dropped

- R6 leagues run on Strave: R6 stays on Ligo, Strave is optional (M-63). Reopened if the RCS asks
  for it, or teams still do not send replays by the middle of Season 4.
