# LFR stream pack

Overlays for LFR's Twitch broadcasts, in the design of LFR's X banner (`../lfr-banner`): Ligo's
dark look over a height map drawn in code, tinted from LFR's blue to its red (maintainer,
13 December 2026; design doc sections 11 and 18). Made for the Coupe de France final (BO5); BO1
and BO3 are the same scenes with another setting.

This folder is not part of Ligo: no pnpm workspace, ESLint or Prettier, no Ligo database. It reads
the logos from `data/assets/` (not in git), the map pictures from Ligo's static files and the R6
map list from `packages/titles`.

## Running a broadcast

```
node design-proposals/lfr-stream/serve.mjs
```

Then open `http://localhost:4646/`. Node is the only requirement (no `pnpm install`).

- **Régie** (`/control`): teams (from Season 3's list, or typed), series length, the veto step by
  step (LFR's sequence for BO1, BO3 and BO5, docs/rules-season-4.md 4.2), each played map's winner
  and score, the countdown, the casters' and the interview's names. Every change shows on
  the scenes within a second. The state is kept in `state.json`, so a restart keeps the score.
- **Scenes**: in OBS or Streamlabs, add a *Browser* source per scene, with its URL
  (`http://localhost:4646/scene/<name>`), 1920 × 1080.

| Scene | URL | What it shows |
| --- | --- | --- |
| Starting soon | `/scene/starting` | LFR's logo, the title, a countdown, the two teams once named |
| Break | `/scene/pause` | "Pause", a countdown if set, the series score |
| Ending | `/scene/ending` | Thanks; the winner with the cup once the series is decided |
| Match-up | `/scene/matchup` | Both teams large, "VS" or the series score, best of N |
| Veto | `/scene/veto` | The whole pick and ban phase across the screen: 9 slanted slices in the rulebook's order, bans struck through |
| Series' maps | `/scene/maps` | Only the maps played or to play, narrower: who picked each, the one being played, played ones greyed with the winner's logo and the score |
| In game | `/scene/ingame` | A slim bar along the top: the competition's logo in the middle, a dot per map needed on each side (filled once won), each team's logo and tag, the series' maps on the right; optional player cams |
| Casters | `/scene/casters` | 1 to 3 webcams with names |
| Interview | `/scene/interview` | The guest large, up to 3 hosts beside |

### Webcams

A webcam window is transparent: put the camera source (a capture device, or a VDO.Ninja browser
source) **under** the scene in OBS's source list, in the window's place. Or paste an `https://`
link (VDO.Ninja's view link, for example) in the régie and the scene shows it in the window
itself. Player cams in game work the same way, five down each side, and stay hidden until
"Montrer les caméras des joueurs" is ticked.

## Still images

```
node design-proposals/lfr-stream/shot.mjs
```

writes `export/` (not in git):

- `twitch/`: the offline screen (1920 × 1080), the profile banner (1200 × 480) and the panel
  headers (320 × 80, drawn at 2×). Upload these in Twitch's settings; LFR's avatar on a dark
  background is `data/assets/brand/lfr-dark.png`.
- `frames/`: the scenes with no match data, transparent where a webcam goes, for a PC that cannot
  run the server.
- `preview/`: every scene with a made-up match, to review the design.

It uses the Chromium of `design-proposals/_tools` (see `../README.md`).

## Files

- `serve.mjs`: the local server (Node built-ins only; listens on 127.0.0.1 only; the state can be
  changed only from its own pages).
- `scene.html`, `control.html`, `index.html`: the pages.
- `shared/live.js`: the state, its defaults and the live connection. `shared/scenes.js`: every
  scene. `shared/topo.js`: the height map. `shared/stream.css`: the look.

## Maps

Maps always show as one band of slanted slices, the same on every scene: the whole veto on
`/scene/veto`, the series' maps alone elsewhere (`/scene/maps`, the break and ending screens, the
in-game box), never wider than they need (maintainer, 13 December 2026).
