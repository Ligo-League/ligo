# Open questions

Questions that came up while building Ligo, the platform that will replace score7 for LFR. Each
one is something the code cannot decide by itself: a league rule, a fact about the current season,
or a product choice.

How to use this file:

- Write the reply on the **Answer** line, with the date and who gave it.
- Once answered, move the entry to [Answered](#answered) at the bottom. The rule then goes into
  `docs/design.md` and into the code with the next task that touches it.
- **Until answered** says what the platform does in the meantime, so nothing is blocked silently.
- Questions marked `O-` are league rules, questions marked `M-` are about the platform. Since
  mid November 2026 the maintainer owns LFR and decides both. AVHE owns MLB Group, the organisation LFR belongs to, and leaves the league's decisions
  to the maintainer. Older entries that wait for "the owner" now wait for
  the maintainer.

Decisions taken before this file existed are in the "Settled" table of `docs/design.md`,
section 16.

## For the owner

### Season 4 questionnaire to the teams

On 12 December 2026 the maintainer sent the teams a questionnaire (a shared document, in French)
on the open questions that concern them. Each answer goes to the entry below.

| Question | Entry                                           |
| -------- | ----------------------------------------------- |
| Q1       | O-37, two matches against each opponent         |
| Q2       | M-48, whether LFR uses points for overtime      |
| Q3       | O-40, ties that touch a place that matters      |
| Q4       | O-19, start date and weeks off                  |
| Q5, Q6   | O-39, the cup's draw and a loser bracket        |
| Q7       | O-38, whether a new team will last the season   |
| Q8       | M-41, who holds a slot (questions 2 and 4)      |
| Q9       | O-22, recruitment board                         |
| Q10      | O-34, which R6 rank the league reads            |
| Q11      | O-27, the score of a forfeit by the 50% rule    |
| Q12      | M-66, MOSS files sent on Discord                |
| Q13      | M-67, raw replays for someone outside the teams |
| Q14      | O-41, rethinking the mercato                    |
| Q15      | Free remarks                                    |

### Season 3, right now

#### O-02 · Teams that stopped playing

- **Question:** Nightwolves (8 forfeits, no match played), Outsouki (6 forfeits) and Nova 1 Esport
  (7 forfeits) have forfeits entered on score7 for weeks that are not played yet. Have these teams
  left the league? If so, were they excluded by the staff or did they withdraw, and does the
  league treat the two cases differently?
- **Why it matters:** decides how an exclusion or a withdrawal is recorded, and what happens to
  the matches the team already played (see O-04).
- **Until answered:** each of those matches is an ordinary forfeit: 3 points for the opponent, no
  rounds.
- **Answer (partial, maintainer, 14 November 2026):** Nightwolves and Outsouki are excluded.
  Nothing official has been said about Starly or Nova 1 Esport, and the rules are enforced
  loosely, so no conclusion is drawn for them. (On the maintainer's local database, Ligo excluded
  Starly automatically at its 3rd recorded forfeit; staff can undo it with
  `/staff exclusion reinstate`.) Still open: are Starly and Nova 1 excluded?

#### O-27 · The score of a forfeit made by the 50% rule

- **Question:** a no-show is 7–0 (answered below). What score does a forfeit get when the 50% rule
  creates it for an excluded team: 7–0 as well, or 0–0?
- **Why it matters:** the score feeds rounds won and lost, so the difference that breaks ties.
- **Until answered:** the same as a no-show: 7–0, and 7–3 / 0–7 since O-36. It is its own season setting,
  `exclusion_forfeit_score`, so a different answer is a change of setting, not of code.
- **Answer (partial, maintainer, 14 November 2026):** a team that does not show up loses 7–0, in
  Season 3 and probably in Season 4: the team that showed up must not lose on difference. It is a
  setting (`forfeit_score`). The maintainer was wrong on 13 November ("no rounds").

#### O-36 · A forfeit's round difference in Season 4

- **Question:** the maintainer asked the teams (19 November 2026). Neither 0–0 nor 7–0 convinces
  everyone: 0–0 gives the team that wanted to play no round difference while its rivals earn
  some by playing; 7–0 gives it too much. Proposal: the team that receives the forfeit gets its
  usual points and **+4** round difference, as if it won 7–3 (Season 3's average round
  difference of a played match: 4.05 over 39 matches); the team that forfeits loses its usual
  points and gets **−7**, as if it lost 0–7, so forfeiting is never better than losing. The value
  is fixed before the season starts and does not change during it.
- **Why it matters:** the score feeds rounds won and lost, so the difference that breaks ties.
  Other titles would take the same rule with their own values (Valorant, CS2, Call of Duty, any
  round-based game; goals in Rocket League).
- **Answer (maintainer, 19 November 2026):** decided for Season 4: +4 / −7, as proposed.
  `forfeit_score` now gives each side its own rounds (`{ winner: [7, 3], loser: [0, 7] }`,
  migration 0027). Ligo is not official yet, so Season 3 previews it too; the real Season 3
  counted 7–0. A forfeit by both teams gives each `loser`. A forfeit made by the 50% rule follows
  the same score until O-27 is answered.
- **Until answered (before the answer):** 7–0 (`forfeit_score`), the same score for both teams.
- **What Ligo needed:** `forfeit_score` gives one score, read from each side, so the winner's
  difference is always the opposite of the loser's. The proposal needs each side's own rounds for
  and against (winner 7–3, loser 0–7): a change of the setting's shape with a migration, as a
  setting per season, which the scoring lock (M-40) already freezes once a result counts. Ligo
  could also show the previous season's average difference when staff set it.

#### O-03 · Ligue 2 calendar

- **Question:** Ligue 2 has 12 teams, so score7 schedules 11 rounds, two more than the season's
  9 weeks. When are rounds 10 and 11 played? With 12 teams, which places go up to Ligue 1, which
  play a barrage, and which go down?
- **Why it matters:** season dates, the end-of-season moves (phase 6) and the weekly channels
  (phase 4).
- **Until answered:** Ligo gives Ligue 2 weeks 10 and 11 after the season's planned end, and
  computes no promotion or relegation.
- **Answer (partial, maintainer, 20 November 2026), from Season 4:** weeks follow rounds (M-45):
  a 12-team division plays 11 weeks, plus any weeks off, and Ligo warns staff when the last week
  passes the season's end date. Still open for the owner: Season 3's rounds 10 and 11, and the
  places that go up, play a barrage or go down with 12 teams.

#### O-23 · Replacement teams in Ligue 2

- **Question:** some Ligue 2 teams are newcomers that replaced teams that stopped playing. Which
  teams are replacements, which team did each one replace, and from which week? Did the newcomer
  take over the departed team's remaining fixtures and its results so far, or start from zero?
  Is there a rule for this, or is it decided case by case?
- **Why it matters:** whose points are whose in the standings, whose forfeits count towards a
  warning, the 50% rule (O-04), and how a replacement is recorded from Season 4: as a transfer
  of the departed team's slot (design doc section 4, `slot_transfer`) or as a new slot.
- **Until answered:** on score7 every Ligue 2 team has 11 fixtures from week 1, so the data does
  not show who replaced whom. Ligo treats each name on score7 as one team for the whole season.
- **Answer:**

### Forfeits and exclusion

#### O-04 · The 50% rule

- **Question:** the rulebook says that when an excluded team has played at least half of its
  matches, its results stand, and otherwise all its matches become forfeit wins for its
  opponents. What counts as "played": only matches really played, or forfeits too? Half of what:
  all the team's matches of the season, or those scheduled so far? Nova 1 played 4 of 11 and
  score7 keeps those four results: is that an exception, or is the rule not applied?
- **Why it matters:** it changes the points and round difference of every team that met the
  excluded team. Blocks the exclusion command (phase 2).
- **Until answered:** Ligo has no exclusion. Results of withdrawn teams stand as they are on
  score7.
- **Answer (maintainer, 13 November 2026, the rule for Season 4):** only matches really played
  count as played; forfeits do not, whoever forfeited. Half of all the team's matches of the
  regular season. Less than half played: every match becomes a forfeit win for the opponent,
  except one the opponent forfeited itself. Design doc section 5, "Forfeits and exclusion".
  Still open for the owner: Nova 1 (4 of 11 played, results kept on score7) in Season 3.

#### O-05 · Exclusion at the third forfeit

- **Question:** the rulebook gives a warning at the 2nd forfeit and exclusion at the 3rd. Is the
  exclusion automatic, or does the staff decide each time? Starly Esport Club has 4 forfeits on
  score7 and still has matches to play.
- **Why it matters:** whether the bot may exclude a team by itself. Blocks the exclusion command
  (phase 2).
- **Until answered:** the bot will add the warning automatically at the 2nd forfeit and only
  alert the staff at the 3rd.
- **Answer (maintainer, 13 November 2026):** automatic, with a message to the team. Staff can
  reverse it on appeal, and can switch the automatic exclusion off for a team, always with a
  reason; only staff can. Existing Season 3 forfeits exclude nobody: only a new forfeit that
  reaches the threshold does (Starly Esport Club stays as it is until staff act).

### Results

#### O-06 · Validating a result the opponent has not confirmed

- **Question:** a team reports its result with a screenshot and the opponent is asked to confirm.
  May the staff validate before the opponent has confirmed? Is there a delay after which a report
  counts as confirmed?
- **Why it matters:** an opponent who never clicks would otherwise block the standings. Shapes
  the report flow (phase 2).
- **Until answered:** staff can validate a reported result at any time; the message shows whether
  the opponent confirmed. There is no automatic confirmation.
- **Answer:**

#### O-08 · Which staff roles decide

- **Question:** the LFR Discord server has several staff roles (STAFF LFR, Helper LFR,
  ADMINISTRATION, DIRECTION MLB). Which of them may validate results, record forfeits and give
  sanctions? May helpers do some of it?
- **Why it matters:** the bot checks one staff role today. Needed before the bot joins the real
  server.
- **Until answered:** one role, chosen at setup, can do every staff action.
- **Answer:**

#### O-09 · Rulebook text

- **Question:** can you send the rulebook as text instead of screenshots? Three points need
  fixing in it: "4 weeks × 2 matches" is a Season 2 leftover (the season is 9 weeks, one match a
  week); the tables have no draw column; and score7 gives 3 points per win in Season 3 while the
  text says 1.
- **Why it matters:** the rules page of the website (phase 3) and the rules teams accept when
  they register.
- **Until answered:** Ligo follows score7 for Season 3: 3 points per win, no draws.
- **Answer:**

### End of season and the cup

#### O-17 · Coupe de France: sides and seeding

- **Question:** which team picks the starting side in a cup match (a formal rule was expected for
  Season 4)? Is the bracket drawn at random, or seeded by league and final rank?
- **Why it matters:** the cup bracket (phase 6).
- **Until answered:** not built yet.
- **Answer (maintainer, 14 November 2026, partial):** the bracket is seeded by league and final
  rank. In Season 2 only Ligue 1 played the cup, as a ladder: the 1st went straight to the final,
  the 2nd to the semi-final, the 3rd to the quarter-final; 4th against 7th and 5th against 6th
  opened, and each winner met the next higher-ranked team. Its flaw: the top team played a single
  match and was sure of 2nd place and its prize money, which left no room for upsets. The
  maintainer expects an ordinary seeded bracket instead, with Ligue 1 and Ligue 2 kept apart until
  late rounds (semi-finals or the final). Still open for the owner: the shape of that bracket, and
  who picks the starting side.
- **Answer (maintainer, 1 and 2 December 2026, for Season 3's cup):** an ordinary seeded bracket,
  Ligue 1 first then Ligue 2, each by its official table without excluded teams; byes to the top
  seeds. The lower seed starts the veto and picks the starting side, the higher seed hosts. Each
  round has its days; the teams have 3 days from its start to agree a time, then staff set it;
  the grand final is on a set day (Sunday 20:00). Staff can invite a team without a division
  place in a seed of their choice (AR3SS ESPORT takes RCK Esport's). The 5 teams that left are
  out; for seeding, the league tables are frozen on the results known on 1 December, and the
  league matches left unplayed become forfeits by both teams, without excluding anyone.

#### O-18 · National leagues

- **Question:** when National launches: which regions, and how many teams qualify for its
  playoffs?
- **Why it matters:** only once the owner launches it (phase 9).
- **Until answered:** not built.
- **Answer (maintainer, 14 November 2026, to confirm with the owner):** "national" probably means
  France-wide, with teams from different départements: regional leaderboards inside France rather
  than separate national leagues. There is no clean way to rank regions against each other, so the
  idea needs the owner's own description before anything is designed.

### Season 4

#### O-19 · Start date

- **Question:** when does Season 4 start, and when does registration open?
- **Why it matters:** it sets the deadline for everything teams must be able to do on the
  platform.
- **Until answered:** the roadmap assumes late December or early January at the earliest.
- **Answer (partial, maintainer, 13 December 2026):** registration opens right after the cup's
  final (20 December 2026) and closes one week before the season starts; the season likely
  starts in mid to late January 2027. Still open: the exact start date and weeks off (Q4 of the
  questionnaire).

#### O-34 · Which R6 rank the league reads

- **Question:** from Season 4, R6 has two ranked queues, Solo/Duo and Flex. Which one does the LFR
  read at registration and in its eligibility rules: Solo/Duo, Flex, the higher of the two, or
  whichever the player chooses to show?
- **Why it matters:** registration copies a rank onto the roster entry (design doc section 4), and
  any rank limit in the rulebook needs to name a queue.
- **Until answered:** players may fill both on `/me` and pick the one shown; registration copies
  the shown one. No rank limit is enforced.
- **Answer:**

#### O-37 · Two matches against each opponent

- **Question:** should each team of a division play every other twice (home and away), so that one
  bad map or one bad evening decides less? Asked by Civitas' casters (10 December 2026); the other
  teams have not been asked.
- **Why it matters:** the length of the season. With 10 teams it goes from 9 weeks to 18, with 12
  from 11 to 22, or stays the same with two matches a week. The other way to make one map decide
  less is one BO3 a week: the same number of weeks, longer evenings.
- **Until answered:** one match against each opponent, in BO1. Two matches each, and two rounds a
  week, are settings already. A BO3 in the league needs a rule first: how its rounds count in the
  round difference (design doc, section 5).
- **Answer (partial, maintainer, 11 December 2026):** the teams are asked, and their choice stands.
  The maintainer would like two matches each.
- **If a week holds two matches (maintainer, 15 December 2026):** the draw puts the teams in groups
  of 4 that play both their matches the same day. Not built: two rounds a week is a setting, but
  the draw does not group them. One or two matches a week is still open.

#### O-38 · Reviewing the teams that register

- **Question:** should staff check a team's level before choosing its division, and what with:
  its RCS class, its players' ranks, its past results, staff's own judgement? May a team be
  refused for being too strong (Panaria Lair, seen as T3 in a T4 league, won its 7 played Ligue 2
  matches), or only placed in Ligue 1? And should staff check that a new team will last the
  season? Asked by Civitas' casters (10 December 2026), for the level only.
- **Why it matters:** a new team starts in Ligue 2 (O-26), whatever its level. Reliability costs
  more than level: in Season 3, four teams that stopped playing (Nightwolves, Outsouki, Starly,
  Nova 1) account for 35 of the 45 times a team forfeited a league match.
- **Until answered:** staff see the registration and choose the division, with no set criterion.
- **Answer (partial, maintainer, 11 December 2026):** a strong new team may start in Ligue 1, only
  in a free place. No team is pushed out of Ligue 1 for a stronger one: it earned its place by
  going up or staying up. A place still free once promotion and relegation are done may go to a
  new team if, and only if, its RCS ranking and its track record show the level; staff decide.
  When no new team has the level, the place goes to Ligue 2's next team. Still open: how staff
  judge that a team will last the season.
- **How the RCS class is read (maintainer, 15 December 2026):** it guides staff, who still decide.
  - E or above supports a place in Ligue 1, if at least 3 of the players who earned the class are
    still in the lineup (the RCS itself asks for 3 of 5, and lowers a class after roster changes);
  - F counts only together with past results;
  - G, H, I or no class does not count against a team: a class exists only once a team has joined
    the RCS's Discord and asked for one. Staff look at its results instead.

#### O-39 · The Coupe de France's draw in Season 4

- **Question:** Season 3's cup was drawn at random because players asked for it (1 December 2026).
  Civitas' casters find that two favourites may meet too early (10 December 2026). Season 4:
  seeded by the tables, drawn at random, or a draw where the favourites are kept apart (for
  example the first 2 of each league, one in each quarter of the bracket, the others drawn)?
- **Why it matters:** a seeded bracket ranks all of Ligue 1 above Ligue 2 (O-17), so a strong
  first of Ligue 2 is seeded below the last of Ligue 1 and may still meet a favourite early.
- **Until answered:** seeded by the tables or drawn at random, chosen when the cup is created. A
  draw with the favourites kept apart is not built (phase 6).
- **Answer (partial, maintainer, 11 December 2026):** teams are mostly unhappy with the random
  draw. They are asked too; at least, the favourites must not meet in the first rounds. Keeping
  apart the first 2 of each league is not enough: Season 3's favourites (maintainer) are Devil,
  Greed, Lunaria and Panaria, and Lunaria finished 3rd of Ligue 2. Proposed: the first 4 of each
  league cannot meet before the quarter-finals, nor the first 2 of each before the semi-finals;
  the others are drawn.
- **Loser bracket (maintainer, 11 December 2026):** to look at, for a more competitive cup. For 16
  teams it makes 30 matches over 8 rounds instead of 15 over 4; only from the quarter-finals, 22
  over 7. Nothing generates one yet (phase 6).

#### O-40 · Ties that touch a place that matters

- **Question (12 December 2026):** the table ranks by points, then round difference; teams still
  tied share their rank (`unresolved_tie: 'shared'`, rules draft 6.3). A shared rank settles
  nothing when the tie touches the title, a promotion, the barrage, a relegation or a cup seed.
  What decides then: head-to-head, a BO1 tie-break match after the last week (only for a tie that
  touches such a place), or staff?
- **Why it matters:** the end-of-season moves (phase 6) and the cup's seeds need one order. All
  three exist as settings: the `h2h_points` and `h2h_diff` criteria, and `unresolved_tie` set to
  `tiebreak_match` or `staff_decision`. In a single round robin, head-to-head is one match, and a
  three-way tie can go round in a circle.
- **Until answered:** shared rank.
- **Asked to the teams:** Q3 of the Season 4 questionnaire.
- **Answer:**

#### O-41 · Rethinking the mercato

- **Question (maintainer, 12 December 2026):** the mercato as decided (O-35: windows opened by
  staff, 3 moves per team per window, a swap counting as one, a 24-hour block, staff approval)
  does not feel right, and the maintainer is not sure it is useful at all. To settle:
  1. Whether LFR needs a mercato: `none` (the roster's list is its lineup, as in Season 3's cup),
     `open` (moves at any time, approved by staff) or `windows`.
  2. With windows, when. Proposed by the maintainer: mid-season, once every team has met every
     other once (only with two matches each, O-37); before the cup; after the cup.
  3. How many moves per window, and whether the 24-hour block stays.
  4. How players arrive in a team once it is redesigned: invitations and mercato together
     (M-56, question 1).
- **Why it matters:** the mercato protects two things. The team that earned the points is the
  team that keeps playing, so nobody brings in stronger players just before the decisive matches
  or the cup; and the 24-hour block stops one player carrying several teams in one window. Lighter
  ways to keep the first without windows, to weigh (not decided): lineups free until a lock date,
  or a number of new players per team and season.
- **Until answered:** the rules draft (2.5) stands: windows, 3 moves, 24 hours. The three modes
  are settings already. The redesign is its own task, planned once the teams have answered.
- **Asked to the teams:** Q14a to Q14e of the Season 4 questionnaire.
- **Answer (partial, maintainer, 12 December 2026):** no mercato for LFR, and probably for MLB
  Group's other leagues (`mercato.mode: 'none'`). It is one team's answer so far, but the
  maintainer reads it as the whole league's view: at this amateur level a team cannot promise
  its players stay all season, and one may change four or five times, eight players in all.
  Windows and move counts only get in the way. Final once the other teams have answered; the
  windows mode stays for other leagues. Two guards stay instead, both settings, off by default for
  other leagues:
  1. **A delay before a new player plays:** a player who joins a roster during a season under way
     plays only `lock_hours` after joining (24 in LFR), with or without a mercato. It stops a
     player being brought in on the day of a match (M-56, question 3).
  2. **Rosters per player and season:** a player plays for at most `max_rosters_per_season`
     rosters of the competition in one season (2 in LFR: one change of team). The count starts
     again at the points the league chooses (`roster_count_resets`): the cup, and mid-season
     (once every team has met every other once) only with two matches each (O-37), when the
     regular season lasts four or five months.

#### O-43 · Season 3's moves to Season 4, with the teams that left

- **Question (12 December 2026):** the promotion rule (rules draft 8) assumes full divisions. In
  Season 3, Ligue 1 has 3 excluded teams (Nightwolves, Outsouki, RPV) and RCK Esport has left
  (AR3SS took its cup seed); Ligue 2 has 2 excluded (Nova 1, Starly). So:
  1. Does a team that is excluded or withdrawn count as one of the relegated? If so, Ligue 1's
     last 2 places are excluded teams, and no team that played to the end goes down.
  2. When the team that would play the barrage is itself excluded or gone, is there no barrage,
     with the lower division's team at `barrage_opponent_place` going up directly?
  3. Season 3's barrage: the rule says before the cup, but the cup is already being played. Is it
     played after the final (20 December), or skipped this once?
  4. The places still free after that: O-38 (a new team with the level, staff decide; otherwise
     Ligue 2's next team).
  5. O-03: is Ligue 2's table read like any other (first 2 up, the 3rd in the barrage), whatever
     its rounds 10 and 11?
- **Why it matters:** Season 4's divisions are built from these moves (phase 6, `closeSeason`).
- **Until answered:** Ligo proposes: an excluded or withdrawn team counts as relegated, below
  every team that played to the end; a barrage whose team is gone is not played and its opponent
  goes up; free places are listed for staff (O-38). Staff can change every place, with a reason,
  before Season 4 is created.
- **Answer (partial, maintainer, 12 December 2026):**
  1. Yes: an excluded or withdrawn team counts as relegated. It ranks below every team that
     played to the end, so it fills the last places of the table, barrage place included, before
     any of them; it gets no place in the next season (it registers again as a new team).
  2. Season 3's barrage is skipped this once. A season may skip its barrages, so that is part of
     the league engine, not a one-off: a season setting, with a reason, audited. When a barrage is
     skipped, the upper division's team keeps its place (`promotion.barrage_skipped:
'upper_stays'` in LFR; `lower_goes_up` and `staff` for other leagues).
  3. In Season 3 it changes nothing: Ligue 1's 8th, 9th and 10th are excluded teams, so the
     barrage place is an excluded team's and Ligue 2's 3rd goes up without a barrage, as do its
     first 2 (when a barrage's team is gone, the other team wins it; read from answer 1).
  4. Still open: question 5 (Ligue 2's table read like any other), and whether RCK Esport, which
     left, is marked withdrawn in production.

### Team tools

#### O-22 · Recruitment board

- **Question:** may a player who is on a roster post that they are looking for a team? Does the
  rulebook say anything about approaching players of another team?
- **Why it matters:** the recruitment board (phase 10).
- **Until answered:** not built; by default only players without a team could post.
- **Answer (maintainer, 14 November 2026, to confirm with the owner):** a team may approach another
  team's players to recruit them in the next mercato window; that does no harm. A player should
  not post themselves as available while they are on a roster, nor while no mercato window is
  open. Until the owner decides otherwise, only a player without a team may post, and only during
  an open window; both are settings.

## For the maintainer

#### M-65 · Dark mode on the website

- **Problem (11 December 2026):** teams ask for a dark mode. Section 7 of the design doc says
  "light theme first; a dark theme following the system setting comes later", and the stylesheet
  says "light only, as E is".
- **Decided (maintainer, 12 December 2026):** do it now, in the look phase, before the MOSS
  reminder (M-66).
  - The website follows the system's setting by default; anyone, logged in or not, can choose
    light or dark by hand.
  - The images for Discord and social media come in both looks too, with their own switch on the
    images page, independent of the website's, so staff choose which look they post and when.
  - A team may add a logo for dark backgrounds in its settings. Without one, its logo sat on a
    small light tile wherever the background is dark. **Changed (maintainer, 15 December 2026):**
    no tile, which hid the white logos; a logo that would vanish, on either look, is adapted.
  - The images the bot posts by itself (a result, the standings) take the look a league setting
    names, light by default, changed by staff in the competition's settings.
  - A club may add a dark logo too, as a team does: a team without a logo of its own shows its
    club's.
  - A league's own logo will get a dark version too (maintainer, 12 December 2026), once the
    league has one. Until then it is adapted like the teams'.
- **Built** (12 December 2026), in four steps: the website's dark look; the switch; a team's or
  club's logo for dark backgrounds; the images in both looks (`theme_json.look` for the bot's
  own pictures). Left: the league's dark logo, when it exists.
- **Changed (maintainer, 17 December 2026):** the images for Discord and social media have one
  look, the stream's, in place of both; their switch and the league setting are gone. The website
  keeps its two looks.

#### M-66 · MOSS files sent on Discord, and results validated late

- **Problem (11 December 2026):** results wait for staff because some teams still post their MOSS
  files on Discord, as Season 3's rulebook asked (`Moss-[équipe]`), instead of uploading them on
  the match page (M-47). Staff then validate by hand with a reason. Nothing reminds a player that
  a file is missing.
- **Decided (maintainer, 12 December 2026):** work on it right after dark mode (M-65), starting
  with a reminder: when a result is reported, the bot names the players whose file is missing in
  the match channel, with a link to the upload page, and again later while files are still
  missing. Ligo already validates by itself when the last file arrives (M-47).
- **The reminder (maintainer, 12 December 2026):** league settings, each with a default.
  - In the match's own channel, never by private message; a league without match channels gets
    none, and the website's to-do list shows the missing files either way.
  - The first right after the report, then every 12 hours, 3 at most (`moss.remind_after_hours`
    0, `moss.remind_every_hours` 12, `moss.reminders_max` 3; 0 turns them off).
  - It names the players whose file is missing. Where a side's replays are missing (with
    `players_from: replays` nobody knows yet who owes a file), or in slot mode, it names the
    side's captain and officials (`moss.remind_missing_replays`, on by default).
  - Only results reported after the reminder exists, which record when they were reported
    (`moss.remind_older_results`, off by default): no mentions in old, archived channels.
  - Always, with no setting: after the last reminder, if files are still missing, one line in the
    league's staff queue, so staff step in or validate with a reason.
- **Built** (12 December 2026): the reminders and the staff line on the bot's clock, the
  settings in the competition's settings (section "Rappels des fichiers MOSS"), and the to-do
  items on `/me`, the team's settings and the staff page.
- **Still open:**
  1. Why teams use Discord: habit, or an upload page that is hard to find? Asked in the Season 4
     questionnaire (Q12a), with the reminder's timing (Q12b).
  2. A `/moss` command taking the file as an attachment, answered privately, the file stored on
     Ligo and never posted in a channel (Q12c). It goes against M-47 ("never in Discord"), and
     Discord's upload limit (20 MB for free accounts) may be below a MOSS file's size.

#### M-67 · Material for a weekly news of amateur leagues

- **Request (11 December 2026):** IGURU ESPORT want to make a weekly news of amateur leagues and
  cups (results, stats, clips), to bring some attention to small leagues, and ask Ligo to spare
  them the scouting.
- **Decided (maintainer, 12 December 2026):**
  1. **A weekly page of moments**, found from what Ligo already stores: upsets (a lower division
     or a much lower place beating a higher one), comebacks (IGURU's 1-5 to 7-5 on Clubhouse in
     the cup), overtime maps, aces, clutches won against 3 or more, the best individual lines.
     Each moment names the match, the map, the round and the time in the round, so that whoever
     wants a clip knows where to open the replay. Public, like the kill feed (section 9). It
     works for every league Ligo hosts.
  2. **Clips come from players:** Ligo cannot make video (only the game plays a replay back). A
     team member adds a clip's link (YouTube, Twitch, Medal) to a match, and the moments page
     shows it next to its moment.
- **Still open:**
  1. **Raw replays for someone outside the two teams.** A replay shows the whole match from
     every player's view, so it gives away a team's strategies; IGURU is itself a team of the
     league. Competitive integrity first: nothing is given until decided (perhaps both teams'
     consent, or only once the competition is over).
  2. When it is built: not in the roadmap; after Season 4's blocking items.
  3. The thresholds for each kind of moment, and whether staff can hide one.
- **Until answered:** nothing is built; raw replays stay with the match's teams and staff.

#### M-69 · League roles and team channels on the Discord server

- **Decided (maintainer, 12 December 2026):** so staff can single out and mention people, Ligo
  creates and manages six kinds of role on a league's server, each with a name staff set (LFR's
  hand-made "Équipes Ligue 1", "Équipe Ligue 2" and "Staff Equipe" become Ligo's own):
  - **team** (exists, M-46): one per roster;
  - **division:** one per division, held by the lineup players and officials of its teams in
    the current season;
  - **cup:** every team of the cup, invited teams included, held until the cup ends (a team
    knocked out keeps it);
  - **captain:** each team's usual captain for the current season (not a captain named for one
    match);
  - **owner:** the teams' owners;
  - **team staff:** every official of a team (owners, managers, coaches, its club's officials).
- **Team channels (same day):** Ligo also creates **one channel per team** taking part in the
  season, in a category per division, which only the team's role and staff see: the team talks
  there, and to staff more directly. It replaces LFR's hand-made `moss-<team>` channels, which are
  no longer needed (MOSS files are uploaded on the website, M-47); LFR's staff delete those and the
  old hand-made roles themselves once Season 4's lineups are complete, since Ligo never deletes what
  it did not make.
- **Defaults (maintainer, 13 December 2026):** role colours taken from LFR's server (division
  blue and grey by level, team staff white), with gold for the cup, teal for captains and purple
  for owners, all changeable on the competition's settings page; mentionable; team channel `{tag}`,
  categories `Équipes · {division}`, `Équipes · Coupe` and `Archives · Équipes`. A team that
  leaves loses its role and so its archived channel (staff only). The roles follow the latest
  season that has left registration, else the next one.
- **Built (13 December 2026):** the roles and channels are made by the reconciler (`league_role`,
  `team_category`, `team_channel`), a team channel is saved then deleted once its team takes part
  in no season left open, unless it has a place kept in the next one. Design doc section 6.
- **Why it matters:** LFR's server is managed by Ligo (`discord.manage`, on again by
  13 December 2026), so the first sync after the deploy makes these roles and channels there.

#### M-64 · Replays of players Ligo does not know, and lineups fixed after the match

- **Problem (10 December 2026):** a replay was refused unless 3 players of a side had declared
  their Ubisoft `profileID`. 3 of Season 3's 104 players had, so no team could send one. M-23's
  answer, the first replay pins the ID, had not been built. Twice, too, a player who joined a
  roster after a match could not be put in its lineup.
- **Decided (maintainer, 10 December 2026):** any team sends its replays; staff link the players
  by hand. Staff change a match's players more easily, after the match included.
- **Built** (10 December 2026): a round whose players are unknown is kept when it was recorded
  around the match (its time, or its week with a day either side) and on one of its maps, when
  all are set. On `/matches/:id/staff/replays`, staff of the league or division say which player
  each account is; names only suggest one, and only files the server has read again itself are
  shown. A link is confirmed for good (the player cannot change it), audited, and can be undone
  by staff; the season's matches the account played are stitched again. On the match page, staff
  choose among everyone the team's roster had this season.
- **Decided (maintainer, 10 December 2026):** one recognised team is enough, so a team with fewer
  than 3 players on Ligo no longer keeps a match's replays from being used. The other side is
  taken as its opponent, unless the players known on it are mostly the same team's (a training
  game), which is left to staff. **Built** the same day.
- **Decided (maintainer, 10 December 2026):** replays must not be stopped at the door. Two
  settings of a competition, the most open by default. **Built** the same day.
  - `replays.accept`: `any`, every readable Bomb round, whoever plays it and whenever; `match`,
    the rule above; `known`, only with a team recognised. Anyone on the team's roster may send
    them, in the season's lineup or not.
  - `replays.linked_by`: `teams`, each team says which of its own players the replays show, on
    the page it sends them from; or `staff` alone. A team fills in what is missing: it never
    replaces an account a player gave, and it is worth what the player typing it is. The player
    may still change it and staff may undo it. Only a link by staff is final.
- **Left as it is:** a round sent to the wrong match stays there, and cannot then be sent to the
  right one. Staff can only set it aside.

#### M-63 · R6 leagues played on Strave, with Ligo as the league layer

- **Question:** should an R6 league play its matches on Strave (veto, reports, replays, MOSS,
  stats), with Ligo as its league layer and website?
- **Decided (maintainer, 10 December 2026): no. R6 is played on Ligo, Season 4 included, and
  Strave is optional.** This replaces the direction of 8 December (yes, to confirm) and the rule
  of 10 December that Strave's client must be open for the whole match.
- **Why:**
  - Strave's stats exist only while its client runs. A team owner says many players close every
    app during a match to gain FPS, so the league would be enforcing that rule every week. R6
    writes its replays by itself: Ligo needs nothing open;
  - R6 would have a pipeline of its own, next to the match day Ligo keeps for the other games;
  - teams and rosters would be kept in two places, with two standings that may differ, since
    Strave cannot apply LFR's forfeits and exclusions;
  - the RCS needs no particular app: an announced tournament and results that can be proved.
- **What it costs:** live scores, stats without uploading, and the R6 parser stays Ligo's to
  repair when an update of the game breaks it. Results never depend on it, and the stat grid
  covers for it.
- **To prove:** that teams send their replays. Until M-64 almost none could: the rest of the
  Season 3 cup is the first fair test.
- **Reopened if** the RCS comes to ask for Strave, or teams still do not send replays by the
  middle of Season 4. Strave would then be a source of stats (`game.stats_source = 'api'`), never
  where the season is run.
- **To do:** tell Strave's developer, who added 15 endpoints after our questions.

Kept for reference, as read on 9 December 2026 in its OpenAPI document and npm packages:

- **What Strave's API allows** for an organiser's application (OAuth 2, client credentials):
  - create, publish and archive events; stages in round robin, single or double elimination or
    Swiss, with a best-of; generate the bracket; change a match's best-of;
  - the settings, now described field by field: veto steps and who picks each side, map pool,
    MOSS (both teams, how many players, whether a missing file blocks the result), protests,
    roster change windows;
  - set or change match times, one at a time or in bulk (Ligo can apply LFR's scheduling rules);
  - **the veto:** set which team acts at each step (the lower-ranked team first), start it, act
    in it, reset it, read its maps and sides;
  - **results:** report a map's score, accept or dispute a report, set a result or a map's score as
    staff, close a dispute, settle a protest, record a free win (1-0 only);
  - **MOSS:** which players have sent their files and a webhook for each upload, never the files;
  - **rosters:** add or remove lineup members, set their role, withdraw a team (which deletes its
    registration and roster); approve or refuse each change a team asks for, so Ligo can apply
    LFR's number of moves and 24-hour delay itself;
  - points per win, in overtime or not, and the order of tiebreakers (LFR: 3 and 0, overtime
    included, then round difference; the defaults differ); point adjustments with a reason;
  - read matches, standings, participants, the bracket, a team's RCS class;
  - stats per match, map, round and player (rating, KOST, opening kills, plants, defuses,
    clutches, operator bans), stored as totals, 20 API units a call; the organisation's own events
    on the Starter plan, others' on Professional; only when Strave's client was running;
  - signed webhooks, a live-score SSE stream, the embeddable 2D replay viewer, and a free sandbox
    (reading only: it has no veto, result or roster routes).
- **Players' identity:** "Login with Strave" gives a player's Ubisoft and Discord IDs, free, once
  the player has signed in with it. Strave checks that no other account claims the Ubisoft
  account, not that the player owns it.
- **What it lacks:**
  - LFR's forfeits (7–3 and 0–7, both teams absent);
  - exclusions and the 50% rule: point adjustments cannot rewrite results or the round difference;
  - promotion, relegation and barrages (on Strave's roadmap); Ligo can create the next season's
    events and invite its teams;
  - MOSS files and raw replays (Strave's dashboard only);
  - a map's round score in a match without stats.
- **Never asked, to settle first if it reopens:** how many rounds a free win counts in the standings, and how to record
  a match neither team played; what becomes of a withdrawn team's matches; whether an unlisted
  event can test the routes the sandbox lacks.

#### M-62 · Before the repository goes public

- **Question:** the code goes open source under MIT (design doc, section 16). Before the
  repository is made public:
  - is there any secret in the git history, not only in today's files? To be checked with a tool
    that prints file names and lines, never the values, tried on a fake file first;
  - what stays in it: the Season 3 fixtures, the documents that name people (staff, players,
    the LFR roles incident), the production paths and the VPS's details in the docs?
  - a line in `README.md` saying the R6 map images (`apps/server/src/web/static/maps`) and other
    games' assets belong to their publishers and are not under the MIT licence.
- **Why it matters:** a public history cannot be taken back, and signing the companion app
  through an open-source programme needs the repository public.
- **Until answered:** the repository stays private.

#### M-61 · Where the companion app finds MOSS files

- **Question:** does MOSS always write its `.zip` files to the same folder, and can the app tell
  when one is finished (MOSS closed, the file renamed, or its size no longer changing)?
- **Why it matters:** the app sends each MOSS file by itself (design doc, section 19), and a file
  sent half-written fails its integrity check.
- **Until answered:** the player picks MOSS's folder once in the app, and the app sends a file only
  after its size has not changed for a minute and the game is closed.

#### M-60 · Roles added to every match channel (the commentators)

- **Decided (maintainer, 7 December 2026):** a league chooses roles of its server, such as
  _Commentateurs_, that are let into every match channel, league and cup: they do what the teams
  do, writing while the channel is open and only reading once it is archived. Chosen on the
  league's Discord page (`/:org/:competition/discord`), next to the staff role, and kept in
  `league_guild.match_channel_role_ids_json` (25 at most), since role IDs belong to one server:
  moving the league to another server starts with none. The staff roles, @everyone and a team's
  role are never added twice, and a role chosen here cannot be linked to a team.
- **Built** (7 December 2026).

#### M-59 · The veto through the week, and cup-invited teams' captains

- **Decided (maintainer, 6 December 2026; two teams asked for the timer):**
  - **Timer near the match only.** A veto may start days before its match; the teams then take
    their steps when they like during the week. Steps are timed only from
    `ruleset.veto.timer_minutes_before` minutes before the match (60 by default, LFR's value), and
    never while the match has no time. Empty (null) times every step from the start, as before.
    A time agreed late gives the step under way its full time from the moment the server's clock
    sees it; a match moved later waits again. A veto started before this keeps every step timed.
  - **Starting asks first:** "Lancer le veto maintenant ?", with the match's time.
  - **Staff reset from the match page:** the staff panel has the reset form (with its reason) as
    soon as a veto has started, and the veto's link at its top.
  - **The match page shows the veto once, in its own order.** BLAST's BO3 is A ban, B ban,
    A ban, B ban, A pick, B pick, A ban, B ban, decider (2025 rulebook, 5.1.3.2, checked on
    6 December 2026), which Ligo already followed; only the display was wrong (every ban next to
    every map). Each game now shows its own map, picked by whom or the decider.
  - **A team invited to the cup without a place** names its captain and changes its starters
    like any team, on its settings or its mercato page, and gets its to-do list: it plays the
    season (2 December 2026), and its season is found through its cup entry.
- **Built** (6 December 2026).
- **Left as is:** the veto page and the Discord message still list the bans on one line, then
  the maps; an invited team still has no place in `/staff`'s list of teams to remind (M-58).

#### M-58 · Helping stuck teams: a to-do list and a help page

- **Decided (maintainer, 6 December 2026):** many teams have named no captain and no manager,
  and do not know what is left to do. Ligo shows each team and player what they still have to
  do, worked out from the database each time and never stored, each item a link to the page that
  does it: on `/me`, on the team's settings, and on `/staff` gathered by kind for staff to remind
  the teams in a league channel (never by direct message). Items: a lineup short of the players
  it needs, no captain, a match of a week under way with no time and no proposal, a proposal to
  answer, no manager (advised only); for a player, a game account for each title they play a
  season of, stats consent where the league requires it, invitations to answer. A help page,
  `/help`, answers the frequent questions and states each league's rules from its settings, so
  it never says what a league does not do; the bot's `/help` ends with it.
- **Questions left:** (1) whether to add more items (a team without a logo, an owner missing
  after the Season 3 handover); (2) a missing Ubisoft `profileID` is not asked for, since a
  replay pins it (M-23); (3) a team invited to a cup without a place in a division has its own
  list since M-59, but is not in `/staff`'s.

#### M-57 · A Ligo admin above every organisation

- **Decided (maintainer, 6 December 2026):** the maintainer alone holds a Ligo admin role, to fix
  and help any team at any time. It is read from an environment variable on the server
  (`LIGO_ADMIN_DISCORD_USER_IDS`, Discord user IDs separated by commas), never from the database,
  so no page or bug can grant it. The admin counts as the owner of every organisation, the staff
  of every competition (without its Discord role), and an owner of every team for its settings
  (identity, players, officials, invitation link), through the same pages and checks as
  everyone: standings stay computed, results are voided, never deleted, and every change is
  audited as the admin's own. `/admin/ligo`, for the admin only, lists their changes from the
  audit log, found by its actor: no column was added. Every page shows an "Admin Ligo" mark while
  the admin is logged in. No raw database editor. Answered no: the admin acting for one side of
  a match (they act there as staff only), the admin filing a team's request and approving it
  (nobody declares another person's data), and a read-only "view as" another user.
- **Built** (6 December 2026). It takes effect once the variable is set in `deploy/.env` on the
  VPS and the server restarted.

#### M-56 · A league without mercato, until the players' arrival is redesigned

- **Decided (maintainer, 4 December 2026):** the mercato is too heavy for LFR's Season 3 cup: a
  third mode, `mercato.mode: 'none'`, makes a roster's own list its lineup while it plays a
  season under way. Joining by the invitation link enters the lineup as a substitute; leaving,
  or being removed, leaves it, the captain last. Roles and the captain change on the players'
  tab. Switching the mode on lines lists and lineups up once. The mercato stays for later.
- **Questions left:** (1) the redesign of how players arrive in a team, invitations and mercato
  together, planned later; (2) a player joining without mercato is not checked against the
  league's Discord server, as a move's incoming player is (the rulebook requires it in LFR):
  check it at joining, or leave it to staff; (3) whether the 24-hour block of a move should hold
  for a player joining without mercato (it does not today).
- **Until answered:** LFR switches to `none` for the cup; joining checks the profile and the
  league's player conditions only.
- **Answer to (1) and (3) (maintainer, 12 December 2026; O-41):** LFR stays without mercato from
  Season 4, so the redesign is not needed for it. The delay holds without mercato too: a player
  who joins during a season under way plays only `lock_hours` later (24 in LFR), and a player
  plays for at most `max_rosters_per_season` rosters a season (2 in LFR). Question (2) stays open.

#### M-55 · More team settings, later

- **Question:** the team settings page (M-54) left these out. Which, if any, should come, and
  when?
  1. Social links per roster: today only the club has them, shown for all its rosters.
  2. Staff approval for a team's changes of name, tag or logo, as a setting
     (`requests.approval.team_details`, `auto` by default), for a league that wants to check
     names before they show.
  3. A season keeping the name a team had then: today past results, standings and new images
     show the current name; the audit log keeps the old one.
  4. A banner image for the team's page.
  5. A primary contact the league's staff reach first.
  6. Preferred match times or availability: scheduling, so a league rule for the owner first.
  7. Archiving or disbanding a roster that stops playing.
- **Until answered:** none of these is built.

#### M-43 · Widgets for other websites (`/embed/...`)

- **Decided (maintainer, 19 November 2026):** Ligo offers widgets other websites put in an
  iframe, under `/embed/...` (a league's standings or fixtures on a club's or the league's own
  site). They come with the look phase, with the images page, since both show Ligo's look outside
  its own pages.
- **To settle when the look phase is planned:**
  1. Which widgets: standings, fixtures, a team's next match, a match card, others?
  2. Whether a league may limit which sites embed its widgets, or any site may.
  3. Whether a widget follows the league's theme, can be set light or dark, and in which
     language.
  4. Whether a widget carries a link back to Ligo's page, and the Ligo name (section 7: Ligo's
     name and logo are on every page).
- **Why it matters:** every page refuses to be framed today (`frame-ancestors 'none'`,
  `X-Frame-Options: DENY`); only `/embed/...` will be opened to framing, and it must show nothing
  a logged-in viewer could act on.

#### M-41 · Who holds a slot

- **Question:** a slot (a team's place in a division) belongs today to the roster that plays in
  it (`slot.team_id`); nothing records a person or a club holding it. The maintainer sees it held
  by someone: in Season 3, RCK broke up but forfeited its last three matches to keep its place,
  and the place is Nivalem's, not RCK's owner Ricky's; Nivalem, now in AR33S Esport, could put
  AR33S in that place next season (maintainer, 19 November 2026). To settle:
  1. Who holds a slot: a person, a club (its owner deciding), or either?
  2. Who holds it at first: the person who filed the registration, the roster's owner, the club?
  3. When the holder may put another roster in it: only between seasons (at the next season's
     registration), or during a season too; with staff approval or not (the design doc already
     has a `slot_transfer` request approved by staff)?
  4. Whether the holder may hand the slot to someone else, and what happens to a slot whose
     holder leaves the league.
- **Why it matters:** next season's slots come from `closeSeason()` (phase 6) and from
  registration; both need to know whose place it is. RCK's case also says a team that breaks up
  keeps its place by playing out its forfeits, which the 50% rule and the exclusion threshold
  decide today.
- **Answer, in part (maintainer, 19 November 2026):**
  - Question 1: each league decides, as a setting: its slots are held by clubs, by individuals,
    or by either. The Benelux league's are held by clubs; the LFR's by either. A club's slot is
    decided by its owner.
  - Question 3: only between seasons; the holder registers another roster into the slot for the
    next season, and staff approve it as any registration. No change of roster during a season.
- **Still open:** questions 2 (who holds a slot at first) and 4 (handing it over, a holder who
  leaves).
- **Until answered:** nothing changes; a slot stays the roster's. The rest is needed before
  phase 6 (`closeSeason()`) and before Season 4's registration closes, if Season 3's places carry
  over to their holders.

#### M-38 · Standings for a title scored in games

- **Question:** for a title with no round or goal score (score unit `games`, such as League of
  Legends), what do F and C count: games won and lost across the season, so a BO1 win is 1–0?
  And which tie-breakers make sense when every BO1 difference is 1?
- **Why it matters:** the standings engine reads F, C and D from the score unit (design doc
  sections 5 and 12).
- **Until answered:** no such league exists; nothing is built. R6, Valorant (rounds) and Rocket
  League (goals) are unchanged.

#### M-37 · The MVP of a round

- **Question:** how is a round's MVP chosen?
- **Options:** (a) most kills, ties broken by the opening kill, then a plant or defuse, then
  survival; (b) a weighted score of kills, opening kill, clutch won, plant or defuse and trades;
  (c) the impact rating of design doc section 9 (win probability added), once it exists.
- **Until answered:** the design mockups use (b) as a stand-in, to be replaced by (c) when the
  impact rating exists. Nothing is built.

#### M-36 · Stats in the Privacy Policy: the edge cases

- **Decided (16 November 2026):** sharing player stats is in Ligo's Privacy Policy and terms of
  use, which every account must accept. It is a hard requirement, not a per-player setting.
- **Questions left:** (1) can a player withdraw it, and does that close the account or only hide
  the stats (GDPR treats consent as withdrawable; another legal basis, such as the contract, may
  fit better, to check with whoever writes the policy); (2) players seen in a replay or a lineup
  who have no account yet: are their stats stored and hidden until they sign up, or not stored;
  (3) accounts created before the policy: asked to accept at next login, stats hidden until then;
  (4) does a new policy version need a new acceptance.
- **Decided (maintainer, 3 December 2026):** a match's scoreboard is part of its result, not of
  the player's stats: the match page and the match's pictures show every player's figures,
  consent or not. `stats_consent_at` gates the player's own page, leaderboards, awards and the
  `/stats` card. The scoreboard still names a person (GDPR personal data), so the Privacy Policy
  must publish it on another basis than consent, likely the league's legitimate interest in its
  results (to confirm with whoever writes the policy); a player who objects asks staff, who
  anonymise their name on the scoreboards. A player's totals can be rebuilt from match pages, so
  the policy must not promise that declining hides every figure.
- **Until answered:** `stats_consent_at` keeps its role, set when the policy is accepted; a player
  without it shows no stats on their own page or in leaderboards; nothing is withdrawn
  automatically.

#### M-02 · Forcing an unusual score

- **Question:** should staff be able to force a score the rules make impossible, for example a
  map stopped by a ruling?
- **Why it matters:** `/match result` refuses such scores today.
- **Until answered:** no override; such cases wait for forfeits and sanctions.
- **Answer:**

#### M-03 · Points per season

- **Question:** points per win changed between Season 2 (1) and Season 3 (3), but the setting
  belongs to the competition, not the season. Move it to the season?
- **Why it matters:** only if an older season is ever loaded next to the current one.
- **Until answered:** one value per competition.
- **Answer:**

#### M-04 · Season 2 table

- **Question:** can you give the score7 address or a screenshot of Season 2's final table?
- **Why it matters:** a second real table to test standings against. Today only its tie-break
  case (23 against 21) is tested.
- **Until answered:** Season 3 is the only real table in the tests.
- **Answer:**

#### M-06 · Removing a sanction

- **Question:** should a sanction be revocable, or only offset by another one?
- **Why it matters:** the sanction table has no "revoked" state; adding one is a migration.
- **Until answered:** a sanction can only be offset by an opposite one.
- **Answer:**

#### M-08 · Image cache

- **Question:** keep rendered images in memory, or add the stored cache the design doc describes?
- **Why it matters:** memory is lost at each restart; a render takes under a second.
- **Until answered:** in memory, 32 images.
- **Answer:**

#### M-09 · Other titles' score rules

- **Question:** are Valorant (13 rounds, win by two) and CS2 (13 rounds, overtime periods of 6)
  the values the group's leagues use?
- **Why it matters:** only when those leagues are set up; no competition uses them yet.
- **Until answered:** the values exist in the docs and tests only.
- **Answer:**

#### M-10 · Team level formula

- **Question:** how do official results and external results become a level on the 0–10 scale:
  the baseline of each division, the tier of each external event, what a placement is worth, and
  who sees the level?
- **Why it matters:** the last step of phase 10.
- **Until answered:** not built.
- **Answer:**

#### M-11 · Team workspace privacy

- **Question:** confirm that league staff cannot open a team's private workspace, and that
  teammates may see each other's practice statistics without public stats consent.
- **Why it matters:** teams will not upload scrims if rivals' friends can read them (phase 10).
- **Until answered:** the design assumes yes to both.
- **Answer:**

#### M-12 · Awards

- **Question:** which statistic decides the player of the week, with what minimum of rounds, and
  which season awards exist?
- **Why it matters:** phase 10; the owner may want a say.
- **Until answered:** not built.
- **Answer:**

#### M-13 · Team tools before the other leagues

- **Question:** should the practice book and the team report (first two steps of phase 10) be
  built before FRFL and Rocket League (phases 7 and 8)?
- **Why it matters:** the order of work after Season 4 starts.
- **Until answered:** phase 10 comes last.
- **Answer:**

#### M-14 · The stored forfeit counter

- **Question:** forfeits are now counted from the matches, so the `slot.forfeits` column is never
  written. Remove it in a later migration?
- **Why it matters:** an unused column invites someone to trust it.
- **Until answered:** the column stays, always at 0, and nothing reads it.
- **Answer:**

#### M-16 · Several competitions in one Discord server

- **Question:** a side competition, such as a monthly cup, may run in the same Discord server as
  the league and need its own channels. Today a server maps to one competition (`league_guild` is
  keyed by the server). Should one server be able to hold several competitions, and how does a
  command then know which one it is about?
- **Why it matters:** the schema of `league_guild`, and every command that finds the league from
  the server. Divisions of one competition can already have their own results channels.
- **Until answered:** one competition per server. Planned with cups, phase 6.
- **Answer:**

#### M-17 · A design of its own for each league's images

- **Question:** LFR, LFV, FRFL and LFRL may each want images that reflect their game: colours,
  pictures, fonts. Which of these should a league be able to set, and from where (website,
  settings file)?
- **Why it matters:** the image renderer reads its colours from `competition.theme_json` today;
  pictures and fonts would need more settings and stored files.
- **Until answered:** one design, with the colours a league can already override. To settle with
  the owner before the images are styled (phase 9).
- **Answer:** in part (maintainer, 13 December 2026): LFR's images will take the design of its X
  banner (`design-proposals/lfr-banner/`, design doc section 11): Ligo's dark look over a
  height-map background, the league's colours in its lines. Today's light images are fine for the
  next few months but too flat. Still open: which of these settings any league can set, and where.

#### M-18 · Social images: format, and which ones post on their own

- **Question:** the social images (design doc section 11) are square, 1080 × 1080. Does LFR also
  want a portrait format (1080 × 1350, the tallest Instagram allows) or a wide one for X? And
  which images should the bot post on its own, rather than only on request: the day's matches each
  morning, the week's schedule, "game on" at each match's time?
- **Why it matters:** each format is a layout to draw; automatic posts need a channel and must not
  flood it.
- **Until answered:** square only. The bot attaches `match-time` and `result` images to the
  announcements it already posts; the others wait for their phase. Proposed extra images (veto,
  roster move, bracket, season end) are listed in section 11 for the owner to choose from.
- **Answer (maintainer, 13 November 2026, partial):** roster moves, the bracket and the season end
  are wanted; roster moves go to a `#mercato` channel per league without mentions. Still open for
  the owner: other formats, and which images post on their own.
- **Answer (maintainer, 14 November 2026, partial):** formats are settled: one design rendered in
  every frame (square, portrait 4:5, landscape 16:9, link preview, and stories later). Posting
  to social networks is a mode per network that each competition sets, `manual` by default
  (design doc section 11). Still open for the owner: which images the bot posts in Discord on
  its own (the day's matches each morning, the week's schedule, "game on"), and whether LFR
  wants any network in `approve` or `auto`.

#### M-23 · The Ubisoft account at registration

- **Question:** R6 players are identified by their Ubisoft `profileID`, but a player knows their
  Ubisoft name, not that ID, and Ubisoft offers no login other sites can use. How does a player's
  `profileID` get into Ligo?
- **Why it matters:** the registration form (phase 3d), and matching players in replays (phase 5).
- **Options:** (a) the player types their Ubisoft name; the first replay of their roster in which
  that name appears pins the `profileID` (phase 5), and staff confirm it. (b) Ligo looks the name
  up through Ubisoft's unofficial web API, which needs a Ubisoft account for the server and can
  break without notice. (c) The player uploads one of their own replays to prove the account.
- **Until answered:** (a): the Ubisoft name is stored as declared, unverified, with no
  `profileID`.
- **Answer (partial, maintainer, 14 November 2026):** option (a) as the base: it takes a while to
  run, then works on its own. Names change, often to add a team tag (Nivalem → Nivalem.RCK), so a
  player may also give their `profileID` directly: Ubisoft Connect shows it. Option (c) is a
  fallback, too tedious to require. Still open: how other Discord bots and tracker sites find a
  `profileID`, to look at before phase 5. Until then the form asks for the Ubisoft name, and the
  `profileID` when the player has it; neither is verified before a replay confirms it.
- **Settled for registration (maintainer, 14 November 2026):** each player enters their own
  Ubisoft name, `profileID` and rank on `/me`; the filer of a registration declares nobody.

#### M-24 · Funding: sponsors, legal structure and licences

- **Question:** is there a sponsor for Ligo itself? Which legal structure receives the money
  (an ASBL in Belgium, a loi 1901 association in France)? Do French law on paid video game
  competitions and each publisher's community competition licence (Riot's for LFV above all)
  allow a paid tier and donations to fund prize pools?
- **Why it matters:** the paid tier and donations of design doc section 18; no money can be taken
  before these are answered.
- **Until answered:** nothing is built; Ligo is free and takes no money.
- **Answer (partial, maintainer, 14 November 2026):** Ligo becomes a Belgian ASBL with a second
  founder once the platform runs well enough; the ASBL receives all the money, pays the
  maintainer for the work, and gives the rest to partnered leagues as sponsorship. If donations
  cover everything, there is no paid tier. Prize pools are funded only in titles whose licence
  allows it. Still open: a sponsor; the licence of each title (R6, Valorant, Rocket League),
  and whether Ligo supports titles whose licence forbids funding prizes; whether French law on
  paid competitions applies when a Belgian ASBL funds prizes in a French league; which public
  funding to apply for (design doc section 18).

#### M-25 · Automatic social posting in the paid plan

- **Question:** does the league plan of design doc section 18 unlock automatic posting (`approve`
  and `auto`) for X only, or for every network? Or does it stay free, since the league already
  pays X itself through its own developer app?
- **Why it matters:** the rule is that users pay for what costs money. Posting to X costs money
  for each post, but that money goes to X from the league's own app, not from Ligo; what Ligo
  carries is building and keeping the adapters working (X and Meta change their APIs and token
  rules often). Charging for X only follows the rule; charging for every network charges for
  posts that cost nothing to send.
- **Until answered:** nothing is built (phase 9). The `manual` mode, the images page and the
  share button are free in every case.
- **Answer (partial, maintainer, 14 November 2026):** leaning towards the plan unlocking X only.
  Still open: whether to charge at all while the league pays X itself, and the price.

#### M-26 · A post whose result changes

- **Question:** when a result already posted to a social network is corrected or voided, what
  does Ligo do: delete the post, post a correction that replies to it, or leave it and only tell
  staff?
- **Why it matters:** results are never hard-deleted in Ligo, but a public post with a wrong
  score stays visible on the network. Deleting is quiet but loses the post's likes and replies; a
  correction is honest but adds a post, which costs money on X.
- **Until answered:** Ligo never deletes or posts anything by itself after a correction. The
  waiting time of `auto` lets staff cancel a post before it goes out, and when a posted result
  changes, staff are told with a link to the post.
- **Answer:**

#### M-27 · Who answers a club's request

- **Question:** a club may have rosters in several competitions (LFR and LFV, say). A request
  about the club itself (handing it over, adding or removing a club manager) is filed through one
  of its rosters: which staff answer it? The staff of that roster's competition, the group staff
  (M-05), or should club changes apply at once, since they are the club's business?
- **Why it matters:** the request is stored with one competition, and that competition's staff
  approve it; the others may not hear of it.
- **Until answered:** the request belongs to the competition of the server where it is filed,
  and its staff answer it, with the approval settings of club changes being those of team changes.
- **Answer:**

#### M-70 · Screenshots once replays are required

- **Question (maintainer, 13 December 2026):** are screenshots still useful when every team must
  send its replays?
- **Why it matters:** a report needs a screenshot of each map's scoreboard (section 5.1 of the
  rules draft), in code with no setting. With `replays.required`, a result is validated only once
  every replay is in, and the replays cross-check the score. The screenshot then adds a step for
  the teams in the usual case. It still helps: (1) the opponent confirms right after the match,
  up to 24 hours before replays have to be in; (2) a replay that cannot exist (game crash, lost
  file), or a parser broken by an Ubisoft patch, leaves the screenshot as the only record when
  staff validate with a reason; (3) a game without replays (Valorant) has nothing else.
- **Proposed:** a league setting, `evidence.screenshot`: `required` (today), `optional`, or
  `without_replays`. With `without_replays`, the report asks for no screenshot, and staff ask for
  one only when they validate without a map's replays. LFR would keep `required` for Season 4's
  first weeks, then move to `without_replays` once replays have come in reliably.
- **Until answered:** screenshots stay required everywhere, as the Season 4 base rulebook says.
- **Answer:**

## Answered

#### O-42 · What the LFV rulebook leaves open

- **Question:** the LFV rulebook ("Règlement LFV Saison 2", given by the maintainer on
  12 December 2026) maps onto most existing settings, but leaves open who decides LFV's rules,
  the season under way, the season's length, how a BO1's map and sides are chosen, the forfeit
  score, a tie on points and D, who validates a result, MOSS, and barrages.
- **Answer (maintainer, 12 December 2026):**
  - **LFV's manager decides** its rules and settings and runs the league on Ligo. The maintainer
    is not its manager: as the Ligo admin (M-57) he sets it up, then hands it over.
  - **Ligo takes over the season under way.** score7 (tournament `e7c17sustr`, read through its
    public API) is not kept up to date: it has 5 teams and 10 matches, with no score and no date.
    The league's own table (maintainer, 12 December 2026) has 6 teams still playing, Minion and
    Crimson 2 wins, Ascendra, Uniplay, Timelyx and Lunaria 1 win; the teams that forfeited were
    removed. Nothing is imported from score7: the teams, matches played with their scores, the
    matches left, the dates and the Riot IDs come from LFV's manager.
  - **As LFR by default:** one leg, LFR's pace; results validated by the opponent's
    confirmation; MOSS files required, uploaded on the website; a tie on points and D played off
    in a BO1, as LFR's (O-40).
  - **Bans and sides follow the official Valorant circuit rules (VCT)** for a BO1, not the
    rulebook's side choice: an amateur league prepares its teams for a higher tier.
  - **Forfeit score, LFR's method:** the team that receives a forfeit gets the average round
    difference d of played matches, 13-(13 − d); the team that forfeits loses 0-13. +4 (13-9)
    until LFV has enough results; a setting, changed later.
  - **One division,** so no promotion, relegation or barrage.
- **Where:** design doc section 12. Still to get from LFV's manager: the results and dates so
  far, the players' Riot IDs, and the week the season is in.

#### M-68 · A team that joins a division after the schedule is published

- **Question:** leagues change too much, LFV most of all as a new league (asked of the
  maintainer on 11 December 2026). May staff add a team after the start, and let it catch up?
- **Answer (maintainer, 12 December 2026):**
  - **Until mid-season:** a team starts at the latest in week ⌈W/2⌉ of W play weeks; with two
    legs, at the latest in the week off between them.
  - **Catch-up matches:** the new team meets every opponent once, at most 2 matches a week (3 in
    LFV's current season), each opponent at most one extra match a week. Staff may add a week
    (`late_entry.max_added_weeks`, 1) and reroll the matches of the weeks nothing has started in,
    so the new team's matches spread out; a week under way is never redrawn.
  - **Refusing a catch-up match:** only for a serious reason from a near-closed list in the
    settings, with defaults and "other": fewer than five eligible players on every date left,
    force majeure (illness, bereavement, a serious personal event), a lasting outage of the game
    or its servers, other (details required). Staff accept or refuse. Accepted, the match is
    postponed if the opponent agrees to another date, or else cancelled: no points, and it counts
    neither for the 50% rule nor towards exclusion.
  - **Taking over a slot** withdrawn before mid-season (a team excluded at its third forfeit
    counts as withdrawn): the fairest rule, asked for without regard to anyone's preference.
    Every result of the team that left becomes void, and the new team plays every match of the
    season. Every team then meets the same team in that slot, the new team carries nothing it
    did not play, and it agrees with the 50% rule.
- **Where:** design doc section 5 (scheduling, item 6) and section 15; `docs/rules-season-4.md`
  section 1.5; CLAUDE.md. Not built yet.

#### M-54 · A team changing its own name, tag, logo and details

- **Question:** a team asked for a cleaner settings page that also changes its name and logo.
  Who approves such a change in a competition, what happens to the team's Discord role and its
  address, and what else belongs on the page?
- **Answer (maintainer, 3 December 2026):**
  - A team's owner and managers (and league staff) change its name, tag, colours, logo,
    description and stream channel at once, in or out of a competition: no request. A coach
    does not. League staff get a notice in their queue channel when a team is renamed.
  - A league may space renames out: `team_identity.rename_cooldown_days` (0, no limit, by
    default and for LFR) counts from the last change of name or tag; colours and logo are not
    held. A team in two competitions waits for the longer; staff are never held.
  - Renaming a team renames its Discord role from the league's `team_role_template` (which may
    hold a literal emoji, the same for every team). For a role staff linked, Ligo takes over its
    name, and only its name, from that rename on (`discord_object.name_managed`); its colour and
    mention setting stay staff's. Linking a role again gives its name back to staff.
  - A team's or club's address follows its new name; the old one redirects (302, not 301) for
    30 days, or until another team or club takes that name.
  - The club gets its own settings page for its owner and managers (and the group's admins):
    name, city, legal status, links, team Discord, default colours and logo. A club's rename
    does not rename its rosters.
  - The page is in tabs (identity, players, officials, requests), reached from a Settings button
    on the team's page shown to its owner and managers.
- **Where:** design doc sections 4, 5, 6 and 7; `slug_alias`, `team.stream_url`,
  `team.description`, `team.renamed_at`, `discord_object.name_managed` (migration 0043). Left
  for later: M-55.

#### M-53 · Staff resetting a map veto

- **Question:** a veto was started days early (Lunaria Esport v ORIGINS LEGION, cup, on
  1 December 2026) and ran out on the clock. Can staff reset a veto, until when, and who leads it
  after?
- **Answer (maintainer, 2 December 2026):** league or division staff may reset a veto, finished or
  not, while the match is `scheduled`, with a reason (audit log, and Discord). The veto's steps,
  the games it made and the frozen sides are cleared; a new start works out the lead, side chooser
  and host again from that day's standings, with a new coin toss between equal ranks. Ligo also
  refuses a reset once evidence or a replay was uploaded for the match.

#### M-52 · Filling Season 3's rosters from the team roles

- **Question:** Season 3's teams were loaded by Ligo, and their players are known only from the
  hand-made team roles of LFR's server. Can the rosters be filled from those roles instead of
  each player joining through the roster's invitation link?
- **Answer (maintainer, 1 December 2026):** yes, for Season 3 only, as a temporary tool removed
  for Season 4 with `/handover` and `/roster-add`. When staff link a hand-made role to a roster
  (M-46), its holders are invited to the roster's lineup of the season, never added without their
  consent: each accepts or declines, by the bot's direct message or on `/me`. Bots, league staff,
  the lineup already, players of another roster's lineup and, since 3 December 2026, the
  roster's officials (club owner and managers, roster managers and coaches) are not invited: the
  owner holds the team's role even when not a player (maintainer, 3 December 2026). Decided with it:
  - accepting needs no Ubisoft account or nationality on `/me` (as `/roster-add`); the reply
    sends the player to `/me` to fill them, which replays and MOSS need;
  - until they answer, the invited keep the role. Declining, an invitation expiring, or staff
    unlinking the role lets the next sync take it. Officials not yet recorded in Ligo would be
    invited like players, so the sync page warns staff to add the team's officials first;
  - an invitation lasts the league's `registration.invite_days` (7 days);
  - the team's officials choose starter or substitute while it is pending (starter by default);
    when the lineup is full (starters plus substitutes), the next to accept is refused and the
    invitation stays open for the officials to make room;
  - accepting one team cancels the person's other invitations of the season.
  - the bot's direct messages go out one a second after the save, not in the page's request
    (relinking LFR's roles invites about a hundred people, and a burst of DMs looks like spam);
    a refused one (closed DMs) is shown on the team's page and the sync page, and `/me` still
    answers. Unsent ones resume when the bot reconnects.
- **Incident (1 December 2026):** LFR's 17 roles were linked on production before this existed,
  and the sync took them from 116 members; they were restored from Discord's audit log the same
  night. Roles linked before M-52 have no invitations: unlink and link them again before turning
  management back on.
- **Where:** design doc section 6, "Reconciler"; `role_invite` (migrations 0040 and 0041).

#### M-51 · What two teams' recordings of a round must share

- **Raised (maintainer, 24 November 2026):** an R6 replay is what one player's game recorded, not
  what the server saw. Two teams' recordings of the same round differ slightly, through lag. The
  end-of-round scoreboard should be the same in both, but little else is sure.
- **Answer (maintainer, 30 November 2026):** no pair of online recordings could be had. Two
  recordings of a round must have the same winner, and nothing more: the kill feed, its order and
  its timings are not compared. The first complete recording stored gives the round's facts.
  Revisit if real pairs show a stricter check is safe.
- **Built:** `packages/core/src/replay-groups.ts` (5-11). A round whose recordings name different
  winners flags the game for staff (`recordings_agree`).

#### M-50 · Plants and defuses the parser misses

- **Found (23 November 2026, phase 5-1):** on 411 official pro rounds, the r6-dissect fork
  reports far fewer completed plants than the rounds show. Every round won by a defuse had a
  plant first, yet the Esports World Cup set (Y11S2) has 5 rounds won by a defuse and 2 plants
  reported; the Salt Lake City (Y11S1) and Europe MENA (Y11S3) sets are alike. Once, a plant is
  credited to a defender and a defuse to nobody. Kills, deaths, assists, headshots, team kills
  and round winners agree with the rounds.
- **Question:** how do plants and defuses count in Ligo's stats until the parser finds them all?
- **Options:** (a) one step on the fork's plant detection before the normaliser (5-3),
  time-boxed, checked against the win conditions; (b) leave `plants` and `defuses` out of the
  stats until the parser is reliable, and only mark a round as planted from its win condition;
  (c) both: (b) now, (a) when time allows.
- **Answer (maintainer, 24 November 2026):** (c). `plants` and `defuses` stay out of the stats
  until the parser finds them all, and a round counts as planted from its win condition only. A
  time-boxed step on the fork's plant detection comes later, checked against the win conditions
  of the 411 test rounds.
- **KOST meanwhile (maintainer, 24 November 2026):** KOST counts a kill, a survival or a trade,
  without the objective, the same for every player. Every page that shows it carries a footnote
  saying objective detection is not reliable yet and is planned. A re-parse after the fork's fix
  restores the objective.

#### M-49 · What "replays are mandatory" requires

- **Question:** replays are mandatory in Season 4 (O-20). What does a team owe, and what happens
  when one is missing?
- **Answer (maintainer, 23 November 2026):**
  - Each team uploads its own recording of every map it played, on the website.
  - Within 24 hours of the match (a setting, `replays.deadline_hours`).
  - A missing replay blocks validation, as MOSS files do (M-47): the teams cannot validate
    without them; league staff may validate anyway with a written reason, audited.
  - A replay that cannot exist (a game crash, files lost) is waived by staff the same way, with a
    reason.
  - A setting, `replays.required`: on for LFR, off by default for a new league. A forfeit needs
    none.
- **Where:** design doc sections 4 and 8; built in 5-11 (`apps/server/src/services/validation-gates.ts`:
  each team's own recording of every game not forfeited, in a lobby stitched into it).

#### M-48 · Points for overtime

- **Question:** should a team that takes a match to overtime earn something for it, and what
  counts as overtime when a match is a series?
- **Answer (maintainer, 23 November 2026):**
  - Two settings next to the points of a win and a loss: the points of an overtime win and of an
    overtime loss. Left empty, they are the usual points, so a league changes nothing until it
    sets them. Example: 3 points for a win, 1 for a team that lost 6-8. LFR plans to use it later.
  - A one-map match counts as overtime when its map went to overtime (8-6, 8-7 in R6). A series
    counts as overtime when every map was played (2-1 in a BO3, 3-2 in a BO5). A forfeit never
    does.
  - They are scoring settings: under the scoring lock (M-40) once a result counts.
- **Where:** design doc section 5, "Standings"; built in `packages/core` (`isOvertimeMatch`,
  standings) and on the rules and season pages. League standings take one-map matches only
  today; the series rule applies when a league phase plays series.

#### M-45 · How the rounds of a round robin become weeks

- **Question:** a division's round robin has n − 1 rounds (n with an odd count), which may not
  fit the season's dates: 12 teams need 11 rounds, Season 4's placeholder dates hold 10 weeks,
  and holidays may need weeks off. How do rounds map to weeks?
- **Answer (maintainer, 20 November 2026):** weeks follow rounds. Each play week holds
  `rounds_per_week` rounds (1 in LFR). On the draft calendar, staff mark weeks off (a holiday
  break); the play weeks skip them, and the last week follows. When it passes the season's end
  date, Ligo warns, and staff move the dates or give a week two rounds. Weeks are numbered by play
  week (`w1`, `w2`, …), not by calendar week. With an odd count, one team rests each round.
- **Where:** design doc section 5, "Scheduling"; built in phase 4 (4-1, 4-4).

#### M-47 · MOSS files: where, how long, and before validation

- **Question:** the rulebook asks for MOSS files in a `Moss-[équipe]` Discord channel, which the
  design doc kept as one private channel per team. Discord's attachment limit is below a usual
  MOSS file (two screens). Where do they go, how long are they kept, and what do they block?
- **Answer (maintainer, 20 November 2026):**
  - MOSS files are uploaded on the website, never in Discord: no MOSS channels.
  - One file per player who played the match (substitutes who came in included); the player
    uploads it, or a team official for them. Never public; staff only.
  - A match cannot be validated until every MOSS file is there. The teams can never validate
    without them; league staff may, with a written reason, audited. A forfeit needs none.
  - A setting, `moss.required`: on for LFR, off by default for a new league.
  - They are only kept in case of suspected cheating: every MOSS file of a season is deleted
    when staff close the season, or earlier, a number of days after its upload, when the league
    sets one (off by default).
  - Staff may hold a match's MOSS files during an investigation (with a reason, audited): held
    files are not deleted until staff release them.
- **Who sends one (maintainer, 24 November 2026):** a league setting, `moss.players_from`.
  - `lineup`, the default: the players each team announced for the match. Until it announces
    any, its season roster's starters; before playing, its officials or captain may name others
    of the roster on the match page (a substitute in a starter's place), until the result is
    reported; staff at any time. Every one of them has a Ligo account.
  - `replays`, only where replays are required (LFR): the players the match's replays show on
    each side, by their Ubisoft profile ID, normally 5 per team plus a substitute who came in.
    Until a side's replays show its players, its MOSS files cannot be checked, and the result
    waits. A player the replays show but Ligo does not know (no account) cannot send one: staff
    decide.
  - Either way only those players have a file to send, so nobody else of the team can upload a
    stand-in.
- **The file (maintainer, 24 November 2026):** MOSS keeps everything in one zip file; Ligo takes
  a `.zip` only, and checks its first bytes once stored.
- **Confirmation (maintainer, 24 November 2026):** where the opponent's confirmation validates,
  a confirmation made while files are missing leaves the match `confirmed`; Ligo validates it by
  itself when the last file arrives. Staff may validate earlier with a written reason.
- **Where:** design doc sections 4, 6 and 7; the MOSS channels are dropped from phase 4 (4-8);
  the upload, the check before validation, deletion and holding come with phase 5, with the
  replay uploader (5-10).

#### M-46 · Team roles on a server that already has them

- **Question:** LFR's real server already has a role per team, made by hand. When Ligo manages a
  server's team roles, does it create its own, adopt the existing ones, or both?
- **Answer (maintainer, 20 November 2026):** Ligo creates a role for each roster that has none,
  named and coloured after it. On the admin page, staff may link an existing role to a roster
  instead; Ligo then manages who holds it. Ligo never deletes a role or a channel it did not
  create.
- **Where:** design doc section 6, "Reconciler"; built in phase 4 (4-6).

#### M-05 · Several staff roles

- **Question:** depending on O-08, should the platform store several staff roles with different
  rights, or keep one?
- **Answer (partial, maintainer, 14 November 2026):** three levels: tier (division) staff,
  competition staff, and group staff (MLB Group, every competition). Each level can do what the
  levels below it can.
- **Answer (partial, maintainer, 19 November 2026):** group staff is the organisation's owner,
  stored in Ligo (M-20). Division (tier) staff come with phase 4, with each division's own
  Discord roles; until then, competition staff act for every division.
- **Answer (maintainer, 20 November 2026):** on the division's admin page, staff pick an existing
  role of the competition's server as the division's staff role (`division.staff_role_id`,
  optional). Its holders act for that division only: its matches, results, forfeits, times and
  sanctions, and its teams' requests. The competition's settings, seasons, registrations and
  mercato windows stay with competition staff. Without a role, competition staff act for the
  division, as today.
- **Where:** design doc sections 4 and 7; built in phase 4 (4-6).

#### M-44 · When match channels open and close, and their names

- **Question:** when does the bot create a match's channel and close it, and how is it named?
- **Answer (maintainer, 19 November 2026):**
  - It opens `open_days_before_week` days before the match week starts (2 by default and in
    LFR).
  - It closes `archive_hours_after_result` hours after the result counts (validated, forfeit or
    annulled; 48 by default and in LFR), never by the calendar: extra time from staff, the
    extension, a new time or a dispute keep it open. Closing removes Send Messages from the team
    roles, who keep reading, and moves it to an archive category.
  - At the season's end its transcript is saved, then the channel is deleted (design doc
    section 6).
  - Its name is a format string stored in the competition's settings, `w{week}-{tagA}-{tagB}` by
    default; a league may drop the week (`{tagA}-{tagB}`). The week's category is one too,
    `{division} · Semaine {week}` by default.
- **Where:** design doc section 6; built in phase 4.

#### M-42 · What a player page shows

- **Question:** who has a public player page, does it show game accounts and ranks, and which
  matches does it list, when Ligo knows who played a map only from a stat sheet (later a
  replay)?
- **Answer (maintainer, 19 November 2026):**
  - Every account has a page at `/players/<slug>`, even an empty one.
  - It shows each game account's in-game name and rank, marked as declared unless verified.
    Never the Ubisoft profile ID, birth date, Discord ID or email.
  - It lists only the matches a stat sheet (later a replay) names the player in: a lineup kept
    without stats does not claim a player played.
- **Where:** design doc section 7; built in phase 3i.

#### M-20 · Who opens the admin panel

- **Question:** who may open each level of the admin panel (design doc section 7)? A
  competition's staff, from their Discord role, for the competition and its leagues? And for
  the organisation level (MLB Group: its competitions and Discord servers), a list of
  organisation admins kept in Ligo, or the owners of the Discord servers?
- **Why it matters:** the staff role itself is a setting of the panel, so someone must be able
  to set it without already holding it, and a new competition needs someone to create it.
- **Answer (partial, maintainer, 14 November 2026):** it follows the staff levels (M-05): tier
  staff open their division, competition staff their competition and its divisions, group staff
  everything. Teams likewise: roster officials their roster, club officials the club and every
  roster. Still open: who holds group staff first, so that someone can set the other roles.
- **Answer (partial, maintainer, 15 November 2026):** a league's Discord settings (its server,
  staff role and invitation link) are changed by whoever may manage its current server in
  Discord: the owner, or the Manage Server permission. A competition created on the website is
  linked to a server by its creator first, so the bot must be installed before.
- **Answer (maintainer, 19 November 2026):** an organisation's owner is the Ligo account that
  created it, stored in Ligo, not taken from Discord: an organisation has several competitions,
  each on its own server. The organisation may give an optional Discord invitation. Any
  logged-in user who may manage a Discord server where the bot is installed may create an
  organisation; the server is only checked. The owner opens everything in the organisation;
  competition staff (the server's staff role) open their competition. MLB Group's owner is set
  by migration 0026 (phase 3h-2).

#### M-40 · Changing scoring settings during a season

- **Question:** standings, forfeit counts and exclusions are computed from the settings, so
  changing points, tie-breakers, forfeit scores or forfeit thresholds during a season rewrites the
  table already played. What may the admin panel allow?
- **Answer (maintainer, 19 November 2026):** those settings cannot change for a season once it
  has a counted result (validated or forfeit), except by the organisation's owner, with a reason.
  Every other setting can change at any time. Every change is audited.

#### M-39 · The manual stat grid

- **Question:** the design doc gives the stat grid's columns and checks, but not: the technology
  (a Preact island needs a bundler the project has not got), who enters each side and who
  confirms, whether the check across sides (kills against the other side's deaths) blocks, and
  until when stats can be entered.
- **Answer (maintainer, 19 November 2026):**
  1. htmx and a short paste script, no Preact island: no new dependency, no build step, and the
     checks are written once, on the server. Preact stays for the replay uploader (phase 5).
  2. A team's officials and captains enter their own side, which stands at once; a side entered
     by the opponent waits for its own team's confirmation; staff enter or correct any side.
  3. The per-player ranges block; the check across sides only warns the teams and staff
     (tolerance 3, a setting).
  4. A setting, `stats.entry_days` after validation, with no deadline by default (LFR too).

#### O-35 · The mercato's moves

- **Question:** the rulebook gives 3 moves per team per window and a one-day block, but not:
  1. what counts as one move: is a swap (one player in, one out) one move or two? Do a starter
     becoming a substitute, or a change of captain, count?
  2. what the one-day block blocks: the transferred player playing any official match for 24 hours
     after the move is approved?
  3. whether the incoming player must accept the move with their own account (as with a roster's
     invitation link), or whether the official's request is enough;
  4. who opens a window and for how long, and whether the schema's `lock_hours` is the one-day
     block or something else;
  5. whether a team can change a player outside a window at all, for example with an exception
     granted by staff.
- **Why it matters:** the mercato (phase 3f) counts moves against the window's limit, blocks
  players and decides what the request form asks.
- **Answer:** Well, first of all, the mercato is not required to exist for a tournament. e.g. Someone hosting a small league that doesn't care about players' moves can just make it available at all time (meaning the mercato window is ALWAYS open in a sense). Second of all, to answer the questions in order:
  1. A swap is considered to be one move so it's cleaner and we can have the "X replaced Y in the roster" instead of having "X left" "Y arrived" in the history. A change of captain and a starter becoming a substitute is not move blocked by the mercato as it doesn't change the players, they are still in the same roster. But it can be counted as a move (at least for the history of the team, not necessarily to be shown on the mercato quick access menu)
  2. Yes, it makes the player unavailable to play for 24 full hours. The reason is to avoid one player jumping from one team to another all the time during the mid season mercato window and just, idk, stomp/carry some teams.
  3. The incoming player must accept the move when he is invited to join. When he is kicked out of a team, he can't give consent. The official request creates an invite link for the player. This is to avoid someone being claimed by a team they don't want to play in.
  4. The tournament staff opens the window and decides for how long. And yes, I believe the schema's lock_hours is the amount of hours a player is blocked.
  5. A team can change a player in their official roster with an exception granted by staff.
- **Follow-up answers (maintainer, 19 November 2026):**
  1. The incoming player gives consent by joining the roster's own players through its
     invitation link; the move then picks among them. No link per move.
  2. A player in another roster's lineup in the same competition leaves it when the move is
     approved; the move counts for the receiving roster only, and the old one is told.
  3. The block applies to every incoming player.
  4. A new competition's mercato is always open by default, with no limit, no block and staff
     approval; LFR has windows, 3 moves per team and a 24-hour block.
  5. Staff exceptions: staff apply the move themselves, with a reason, at any time; it is not
     counted against the window's limit.

#### M-22 · Rosters of one club in the same league

- **Question:** in Season 3, Greed has two rosters in Ligue 1 and Nova two in Ligue 2. Is there a
  limit on rosters of one club per division? May a player move between rosters of the same club
  during a season, and does that count as a mercato move? In a match between two rosters of one
  club, may a club official report the result for one side and confirm it for the other?
- **Why it matters:** registration checks, the mercato, and the permission check on match
  actions: today someone acting for both sides counts for side A.
- **Until answered:** no limit per division (a setting, empty by default). A move between rosters
  of one club is an ordinary mercato move. In a match between two rosters of one club, club
  officials may act for neither side: each roster's own officials report and confirm.
- **Answer (partial, maintainer, 14 November 2026):** several rosters of one club in a division
  must be possible (Greed Academy won Ligue 2 in Season 3 and was promoted next to Greed), with
  the limit as a setting. Moves between rosters of one club must be settings too, to cover the
  possible cases: a move like any other mercato move, a player of the academy standing in for some
  matches of the main roster, or a promotion from the academy to the main roster. A season of
  almost three months is long for a grassroots team to keep the same five. Still open: those
  settings' exact values, designed with the mercato (phase 3f). The intra-club match rule is kept.
- **Answer (maintainer, 16 November 2026):** make it as lenient as possible in settings, so any
  level of competition can be played: the grassroots case above is the starting point, but an
  amateur league where teams keep the same five (prize money or other incentives) must be
  possible too, with moves between a club's rosters limited or closed by its settings. The
  settings themselves are designed with the mercato step.
- **Answer (maintainer, 19 November 2026):** a setting `intra_club_moves` with three values:
  `counted` (an ordinary mercato move; default and LFR), `free` (no window needed, not counted)
  and `closed` (refused). Loans, an academy player standing in for some matches of the main
  roster, will come later: the design doc says so, and they need each match's lineup (phase 5).

#### M-35 · A roster's players during a season under way

- **Question:** a roster playing a season under way changes its lineup only in a mercato window
  (M-29). Is its own list of players, which prepares its next registration, closed too? Closed,
  a Season 3 roster could not gather its Season 4 players before Season 3 ends.
- **Answer (decided by Claude at the maintainer's request, 15 November 2026; open to change):**
  the roster's own players stay open all year: the list is a preparation and changes nothing
  being played. Only a season's lineup (`roster_entry`), who may play its matches, follows the
  mercato. A player joining a roster during a season does not play for it that season.

#### M-34 · How many players a roster in no competition may have

- **Question:** a roster in no competition has no league setting for its size. How many players
  may it have before registering (the filer then picks the lineup among them)?
- **Answer (maintainer, 15 November 2026):** a setting of the group, 10 players by default.

#### M-33 · A club and its rosters before any competition

- **Question:** people must be able to create a club and a roster that belong to no competition,
  and set them up for the next season before asking a league to approve them (maintainer,
  15 November 2026). Today the club and roster only exist once staff approve a registration. What
  can be set up before (officials, players), and does a registration then enter an existing
  roster with its players?
- **Why it matters:** the registration flow (3d-4 to 3d-7) creates the club and the roster at
  approval; this moves their creation earlier, and changes what approval does.
- **Answer (maintainer, 15 November 2026):** anyone logged in creates a club and rosters on the
  website, in no competition, and sets up each roster's officials and players; players join
  through an invitation link and complete their own profile, as today. No mercato limit applies
  to a roster in no competition. The registration form then offers the rosters the filer leads
  (or a new one); the roster's players are the registration's lineup, checked as today, and the
  filer sets starters and the captain. Any official who may register the roster (not the
  coach) may change the lineup or withdraw the registration, not the filer only (maintainer,
  15 November 2026). Approval adds the slot and the season's roster entries; it
  no longer creates the club and roster. Built right after 3e-2.

#### M-32 · Telling the other team about what is done on the website

- **Question:** when a team acts on the website (proposes a time, reports a result, starts a
  veto), there is no Discord channel to reply in, as there is for a bot command. How does the
  other team hear about it on Discord, until phase 4 brings match channels?
- **Answer (maintainer, 15 November 2026):** a post in the league's schedule channel, mentioning
  the other side's officials and captain, with the same buttons as the bot's own messages.

#### O-30b · The captain for one match

- **Question:** when a team's captain cannot play a match, another player is captain for that
  match (O-30). Who names that player, and does the usual captain keep acting for that match?
- **Answer (maintainer, 15 November 2026):** the team's officials or its usual captain name a
  starter or a substitute of the roster, until the result is reported. The usual captain keeps
  acting too; the stand-in is added for that match only.

#### O-32 · When lineups lock before the season

- **Question:** how many days before Season 4 starts are LFR lineups locked? From then on, a
  lineup changes only during a mercato window.
- **Answer (maintainer, 15 November 2026):** 0 days: lineups may change until the season starts
  (`lineup_lock_days`, a setting).

#### O-33 · How the minimum age is checked

- **Question:** LFR requires players to be 16 or older (O-31). On which date must they be 16, and
  is a birth date needed, or is a declaration enough?
- **Answer (maintainer, 15 November 2026):** each player gives their birth date on `/me`; nobody
  else sees it (staff see only whether the player is old enough); the age counts on the season's
  first day.

#### M-31 · Eligibility settings other leagues need

- **Question:** the Benelux league needs players aged 18 or older, at least 3 starters living in
  the Benelux, PC only, and a club based in the Benelux (O-31). Are these built with LFR's age
  check, or when the Benelux league comes to Ligo?
- **Answer (maintainer, 15 November 2026):** only the minimum age is built now, as a setting; the
  design document lists the others as settings to come.

#### O-29 · One player in two registrations

- **Answer (maintainer, 14 November 2026):** a player may be on rosters of several teams only if
  those rosters do not play in the same competition. Every division of a competition counts as
  one, since promotion and relegation join them. Playing the same game in two competitions of
  the group is allowed. This is a hard rule, not a setting. Joining a registration is refused
  for it, and staff refuse a team's entry for it at approval.

#### O-30 · Who may be captain

- **Answer (maintainer, 14 November 2026):** only a starter may be captain, since the captain is
  part of the main roster. When the captain cannot play a match, another player of the match's
  lineup becomes a temporary captain for it (with M-19, in the match steps).

#### O-31 · Conditions on players

- **Answer (maintainer, 14 November 2026):** LFR requires players aged 16 or older, nothing else.
  Other leagues have other conditions, so they are settings. The Benelux league, for example,
  requires players aged 18 or older, at least 3 starters living in the Benelux, PC only, and a
  club based in the Benelux. How age is checked: O-33. When the other settings are built: M-31.

#### M-29 · When staff see a registration, and changes after it

- **Answer (maintainer, 14 November 2026):** staff see a registration as soon as it is filed,
  without a notification. Its lineup may change until a set number of days before the season
  starts (`lineup_lock_days`, a setting; LFR's number: O-32), then only during mercato windows. A
  league without mercato windows changes lineups only between seasons; that period is always
  open.

#### M-30 · Membership of the league's Discord server

- **Answer (maintainer, 14 November 2026):** yes. A player who is not a member of the league's
  Discord server cannot join a registration: Ligo says so, with the server's invitation link, and
  accepts them once they have joined.

#### M-28 · Looking a player's rank up

- **Question:** could Ligo read each player's R6 rank from a tracker (R6 Tracker Network), stored
  and refreshed whenever someone looks at it?
- **What was found:** scraping r6.tracker.network is against its terms and behind Cloudflare;
  Tracker Network's public API does not clearly cover R6; R6 tools read Ubisoft's unofficial API,
  which needs a Ubisoft account login on the server and can change without notice; hosted
  services (r6data) need a key and have unknown terms. All of them need the player's `profileID`.
- **Answer (maintainer, 14 November 2026):** not worth it if it is not reliably possible. Each
  player declares their rank on `/me` and keeps it up to date themselves.

#### O-28 · Both teams forfeit

- **Question:** two teams that are not excluded both fail to show up. What is recorded: a forfeit
  loss for both (0 points each, counted as played and as a forfeit for each, towards the warning
  and the exclusion), the match cancelled, or something else?
- **Why it matters:** Ligo records one team per forfeit. score7 has the same limit, which is why
  staff typed a 0–0 draw for two excluded teams (O-01).
- **Until answered:** staff can record a forfeit for one team only, or leave the match without
  result.
- **Answer (maintainer, 14 November 2026, leaving the choice to Ligo "as long as it is fair"):**
  each team gets a forfeit loss, exactly what it would get had it forfeited alone: 0 points, the
  losing side of the forfeit score (0–7 in LFR), a match played, and a forfeit that counts
  towards its warning and exclusion. Nobody wins the match. Both teams failed in the same way, so
  each is treated like any team that does not show up, and no other team gains or loses from it.
  Staff record it with `/staff match forfeit`, `team` set to both teams.

#### O-01 · Nightwolves against Outsouki, week 5

- **Question:** score7 shows this match as a 0–0 draw with one point each. A draw cannot happen,
  so this is an entry error. Which team forfeits? If neither team played, what should be
  recorded: a loss for both, no result at all, something else?
- **Why it matters:** it is the only difference left between Ligo's tables and score7's. Giving
  either team the win awards 3 points to a team that seems to have left.
- **Until answered:** the match has no result in Ligo. Both teams show one match and one point
  fewer than on score7.
- **Answer (maintainer, 14 November 2026):** both teams had been excluded, and score7 cannot
  record a forfeit by both sides, so staff typed a 0–0 draw. The match has no result in Ligo:
  under the 50% rule, a match between two excluded teams counts for neither. Two teams that are
  not excluded and both forfeit each get a forfeit loss (O-28).

#### O-26 · Where a new roster starts

- **Answer (maintainer, 14 November 2026):** a newly registered roster usually starts in Ligue 2.
  When too many teams leave Ligue 1, staff may place new rosters directly in Ligue 1. A roster
  that does not come back loses its division's place: returning, it registers again like a new
  roster. It is a grassroots league: strong teams leave for higher levels and others split up, so
  the rules must expect places to free up between seasons.

#### M-19 · What the captain may do

- **Question:** from phase 3, each team has one captain, who must be a player. May the captain
  act for the team in matches (propose a time, run the veto, report and confirm a result) like
  its officials, or is the captain only a title on the roster?
- **Why it matters:** the permission check on match commands, and the roster form (phase 3).
- **Until answered:** rosters are not in Ligo yet; only the owner, managers and coach act.
- **Answer (maintainer, 14 November 2026):** the captain acts for the roster in matches like its
  officials: proposes and accepts a time, runs the veto, reports and confirms a result. By default
  it is the captain's job, but an official can always do it too.

#### M-21 · Clubs and rosters: what belongs where

- **Question:** a team is a club with one or more rosters (design doc section 4). Which details
  belong to the club and which to each roster: name, tag, logo, colours, city, legal status,
  socials, team Discord, streaming? How is a roster shown in standings: its own name ("GREED
  Academy"), or the club's name and the roster's ("Not Scam Katsuki")? Can one club have rosters
  in several titles (an R6 roster in LFR, a Valorant one in LFV)?
- **Why it matters:** the `club` table and the registration form (phase 3d).
- **Until answered:** the club holds the city, legal status, socials, team Discord, and the
  default logo and colours; each roster has its own name and tag, and may have its own logo and
  colours. A roster is shown by its own name. A club belongs to the group and may have rosters in
  any of its competitions.
- **Answer (maintainer, 14 November 2026):** the defaults, as they are. A club usually has a main
  roster and an academy roster per game, so a club has rosters in several titles.

#### O-11 · Ban order

- **Answer (maintainer, 14 November 2026):** LFR follows BLAST's map-ban process: the [BLAST R6
  global rulebook, Season 2025](https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/53GxmEddEWemHwz8BBbJpZ/96a6decc0ca03defc9c1ae9e06bd0809/BLASTR6_GLOBALRULEBOOK_SEASON_2025.pdf),
  section 5.1.3.2. Its sequences are the ones Ligo already uses (BO1: eight alternate bans; BO3:
  4 bans, 2 picks, 2 bans; BO5: 2 bans, 2 picks, 2 bans, 2 picks). After a coin toss, the winner
  of a BO1 chooses either side selection or who bans first, and the other team makes the other
  choice; in a BO3 or BO5 the winner chooses who bans first. The side of a picked map goes to the
  team that did not pick it, and a new coin toss gives the side of the decider. The team without
  side selection on a map picks its overtime side.

#### O-12 · Side choice between teams of equal rank

- **Answer (maintainer, 14 November 2026):** BLAST's coin toss (O-11), used only between teams of
  equal rank. Teams of different rank keep the ranking rule: the lower-ranked team picks the
  starting side and bans first, the higher-ranked team hosts. When the coin decides, Ligo names no
  host: the two teams agree on it.

#### O-13 · Deadlines

- **Answer (maintainer, 14 November 2026):** confirmed for Season 4. One week of extension; as
  soon as it starts, the bot sets the match to Sunday 21:00 Paris time and says that the teams can
  still agree another time, which then replaces it.

#### O-14 · Re-hosts

- **Answer (maintainer, 14 November 2026):** one re-host per team per map. Staff may allow more,
  at their discretion, when there is a real problem: a game bug, a serious incident at a player's
  home. Built with replays (phase 5).
- **How Ligo applies it (maintainer, 24 November 2026):**
  - The number of re-hosts per team and map is a league setting, `replays.rehosts_per_team`
    (1 by default, LFR's rule).
  - When uploading replays, a team may say which team called each re-host. It is optional; it
    lets staff check passively that each team keeps to its share.
  - A map with more re-hosts than the setting allows (in all, or for one team as declared) can
    still be uploaded, but its replays wait for staff approval on the website, even when staff
    already agreed on Discord or out loud.

#### O-15 · Barrages

- **Answer (maintainer, 14 November 2026):** barrages, for a place in the higher division, are
  played before the Coupe de France, as a BO1. The format is a setting (a BO3 is possible).

#### O-16 · Promotion and relegation places

- **Answer (maintainer, 13 and 14 November 2026):** counts from the bottom, never fixed ranks. The
  last 2 teams of a division that has a lower division go down at the end of the regular season;
  the team just above them plays a barrage against the lower division's 3rd, the winner taking the
  higher place; the lower division's first 2 go up. A division with no lower one sends nobody
  down. A division holds at most 12 teams: with one match a week, 12 teams already make a regular
  season of about 2.6 months, which must fit inside an R6 season and leave room for the cup. Every
  number is a setting (`ruleset_json.promotion`, and the division maximum).

#### O-20 · Replays and stats consent

- **Answer (maintainer, 14 November 2026):** uploading replays is mandatory in Season 4, and
  accepting public player statistics is a requirement at registration. Replays (phase 5) are
  therefore needed before Season 4.

#### O-21 · Scouting pages

- **Answer (maintainer, 14 November 2026):** public. Pro teams get the same from paid analysts,
  and it is public information already for anyone who watches every match; most teams have neither
  the time nor the people to do it.

#### O-24 · A time outside the week and its extension

- **Answer (maintainer, 14 November 2026):** only staff can set a time outside the week and its
  extension, when both teams agree to it. Teams cannot propose one themselves.

#### O-25 · Who enters the Coupe de France

- **Answer (maintainer, 14 November 2026):** every team registered in LFR, Ligue 1 and Ligue 2.

#### M-01 · Hosting for the first test with real teams

- **Answer (maintainer, 14 November 2026):** the VPS and the domain are bought the week of
  16 November; development stays on localhost until then. Phase 2's acceptance week, a full week of
  results through teams, runs during the Season 3 shadow run alongside phase 3 instead of blocking
  it.
- **Update (18 November 2026):** the domain `ligoleague.eu` is bought (Porkbun). The VPS follows;
  until it runs, nothing is served on the domain and development stays on localhost.

#### M-07 · Image templates without JSX

- **Answer (maintainer, 14 November 2026):** no JSX and no build step. Website pages are Hono
  `html` tagged templates, which escape every value; images stay plain element trees.

#### O-07 · Who reports for a team

- **Question:** who may report and confirm results for a team: its manager only, or its staff
  members too (the rulebook allows one manager and up to three staff)? May players do it?
- **Why it matters:** the permission check on team commands (phase 2).
- **Until answered:** the manager and the team's staff can; players cannot.
- **Answer (maintainer, 13 November 2026):** a team has an owner, managers and a coach (its
  officials); all of them report, confirm, propose times and run the veto. Players do not; the
  captain comes with rosters in phase 3 (M-19). Design doc section 5, "Team officials".

#### O-10 · Current map pool

- **Answer (maintainer, 13 November 2026):** the official competitive pool of the current Ubisoft
  season: Bank, Chalet, Clubhouse, Nighthaven Labs, Lair, Villa, Kafe Dostoyevsky, Border,
  Fortress. Stored in the season settings by `pnpm seed`.

#### M-15 · Announcing results entered by staff

- **Answer (maintainer, 13 November 2026):** every result that counts is announced in the
  results channel: validated reports, results typed by staff (and their corrections), and
  forfeits.

#### The website and the bot

- **Answer (maintainer, 13 November 2026):** the website is the main tool and every bot action
  can also be done there. The bot is for quick access inside Discord (staff setup, teams
  reporting from their call) and stays feature complete for what it covers. Discord's one-line
  descriptions are not enough, so `/help` explains each command. Design doc section 3.

#### Team commands and staff commands

- **Answer (maintainer, 13 November 2026):** two commands, because Discord can hide a whole
  command only: `/match` for teams, visible to everyone, and a hidden `/staff` for staff.

#### Points per win in Season 3

- **Answer (maintainer, 13 November 2026):** 3 points per win, as score7 is configured.

#### Walkovers on score7

- **Answer (maintainer, 13 November 2026):** a win without a score ("W.O.") is a forfeit by the
  other team. It counts as a match played, a win and a loss, with no rounds.
- **Corrected (maintainer, 14 November 2026):** a forfeit is 7–0 in rounds, not "no rounds"
  (O-27).

#### Draws

- **Answer (maintainer, 13 November 2026):** a draw never happens. The one on score7 is an entry
  error (see O-01 for what replaces it).

#### How a map is won

- **Answer (maintainer, 13 November 2026):** 12 rounds, first to 7; at 6–6 a best-of-3 overtime,
  so 8–6 or 8–7. Stored as a setting so other games can differ.

#### Screenshot when staff enter a result

- **Answer (maintainer, 13 November 2026):** optional for staff. It stays mandatory when a team
  reports.

#### M-71 · Who may run a map veto

- **Question:** a team's captain and officials may all be away when the veto is due, and its
  players can only watch. Who else may act?
- **Answer (maintainer, 14 December 2026):** every player of the team's season lineup, starter or
  substitute, may start the veto and take their team's choices
  (`ruleset.veto.players_can_act`, on by default, read at each click). The match's league or
  division staff may choose for whichever team's turn it is, audited (`match.veto_choice`); staff
  who play in the match or act for one of its teams choose for their own side only. Changes M-19
  for the veto only: players still do not propose times, report or confirm results.

#### M-72 · Who is the MVP on stream

- **Question:** how does Ligo choose the MVP of a map and of a match for the casters?
- **Answer (maintainer, 17 December 2026):** by a weighted score, the weights a league setting
  (`ruleset.mvp`). A map's MVP is the best player of either team, the match's comes from the
  winners, and the SVP is the best player of the other team. Casters can show another player. A
  player without stats consent can be MVP. With replays missing, the scene still shows and says so.
  Ligo's own choice, to confirm: equal scores are ordered by kills, then fewer deaths, then KOST
  rounds.
