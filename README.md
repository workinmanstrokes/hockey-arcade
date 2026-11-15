# Mutant Hockey League

A real-time, behind-the-boards 3rd-person arcade hockey game built with `pygame`,
mutant-monster edition. Control a horned, spiked, clawed skater, shoot, check, and
deke your way past an AI team across three periods. No refs. No mercy.

## Running it

```
pip install -r requirements.txt
python hockey_arcade.py
```

## Team size

**3 skaters + 1 goalie per side (3v3 skaters, 4v4 including goalies).** You control
one mutant skater, marked with a gold chevron above their head so you can find
yourself after a turnover or faceoff. Teammates skate support lanes when you
have the puck; pass to them with **Q**, or switch control to the teammate
nearest the puck with **Tab** (only when you do not have the puck).

## Controls (locked)

These bindings are fixed and are shown on the title screen and the pause screen,
so the in-game list and this table always agree.

| Key | Action |
|---|---|
| WASD / Arrow keys | Skate |
| Shift | Sprint |
| Space | Shoot |
| Q | Pass to teammate (furthest up-ice) |
| Tab | Switch controlled skater |
| E or F | Deke |
| C | Check |
| Ctrl | Strafe (face the puck while moving freely) |
| P | Pause |
| Enter | Start match (from title screen) |
| R | Rematch (from full-time screen) / restart (from pause) |
| N | Next match (from full-time screen, difficulty steps up) |
| Esc | Quit |

### Gamepad

Any pygame-compatible joystick works (Xbox-style layout assumed, bindings are
not remappable yet): left stick / D-pad to skate, **A** shoot, **X** pass,
**B** deke, **Y** check, **LB / RB** sprint, **Start** pause.

### Touch controls (browser build only)

On-screen touch controls (joystick + SHOOT/DEKE/CHECK/SPR buttons) appear only
in the pygbag/browser build, or after a real touch event is detected. They are
hidden on the PC `.exe` — keyboard and gamepad are the PC controls.

## Camera readability

The chase camera is the game's single biggest risk, so it now has three aids
instead of only a puck trail:

- **Puck arrow** — a gold `PUCK` arrow at the screen edge points at the puck
  whenever it is off-screen or behind the camera.
- **Goal-direction cue** — a white `GOAL` arrow points at the goal you are
  attacking whenever it is out of frame.
- **Camera pull-back** — the camera backs away from your skater as the puck
  gets further from you, so more of the rink stays in frame.

These do not replace a real playtest: see `playtest_log.md`. The camera
readability playtest (5 fresh PC players, full match each) has **not been run
yet** — it is the first milestone below, and the chase cam ships as the only
view only after that playtest passes.

## Match format

- **Scoreboard, period clock and period indicator** are on screen during play
  (1st / 2nd / 3rd / OT, with a dot per period).
- **3 periods of 60 seconds** (arcade length).
- **Overtime:** tied after 3 periods goes to 60 seconds of golden-goal
  overtime — next goal wins.
- **Shootout:** still tied after overtime goes to a best-of-3 shootout
  (your shot, then the CPU's, alternating; sudden-death rounds if still tied
  after 3). You get 8 seconds per attempt; Space shoots.
- **Full-time result screen** shows the final score, the winner (including
  shootout score), the difficulty, and the rematch / next-match options.

## Difficulty

Three AI levels, picked on the title screen with **1 / 2 / 3** (default Pro):

| Level | Opponent speed | Opponent shooting | Goalie save chance |
|---|---|---|---|
| Rookie | 0.85x | 0.75x | 40% |
| Pro | 1.0x | 1.0x | 55% |
| Mutant | 1.15x | 1.25x | 68% |

Difficulty also scales how often the AI shoots and checks, and how well it
steals. **Next match (N)** steps the difficulty up one level, so the second
match is not identical to the first; **Rematch (R)** replays at the same level.

## Building a standalone executable

To produce a double-click-able `.exe` with no Python install required (for sharing or uploading to itch.io):

```
pip install -r requirements.txt pyinstaller
pyinstaller --onefile --windowed --name HockeyArcade hockey_arcade.py
```

The executable lands in `dist/HockeyArcade.exe`.

## Playing in a browser / on a phone

The game also runs in any modern browser (including mobile) via [pygbag](https://github.com/pygame-web/pygbag),
which compiles it to WebAssembly. On-screen touch controls (joystick + buttons) kick in automatically for touch input.

```
pip install pygbag
python -m pygbag .
```

This starts a local dev server (default `http://localhost:8000`) you can open on your phone
if it's on the same network as your computer. Pass `--build` instead to produce a static
`build/web/` folder you can host anywhere (GitHub Pages, itch.io, etc.), or `--archive` to
produce a `build/web.zip` ready to upload to itch.io directly.

## Features

- Behind-the-boards chase camera projecting a top-down simulation into 3rd-person,
  with puck arrow, goal-direction cue and distance pull-back
- AI opponents with positioning, checking, shooting, and goalie saves, at three
  difficulty levels (Rookie / Pro / Mutant)
- Passing (Q) and player-switching (Tab) with a gold controlled-skater marker
- Scoreboard, period clock and period indicator; full-time result screen;
  golden-goal overtime and a best-of-3 shootout
- Puck motion trail, hit-impact particle bursts, and camera shake on checks
- A slow-motion freeze/zoom celebration beat on goals, with a deferred faceoff reset
- Procedurally synthesized sound effects and music (no external audio assets)
- Title screen, pause screen (P) with the full control list, and a rematch /
  next-match flow from full time
- On-screen touch controls for the browser/pygbag build only, alongside
  keyboard and gamepad on PC
- Mutant-monster skater design: horned skulls, spiked jerseys, clawed stick hands

## What is unfinished

- **Camera-readability playtest not run.** The puck arrow, goal cue and
  pull-back are implemented but unproven with fresh players — see
  `playtest_log.md`. Until 5 fresh players pass it, the chase cam is the
  only view and that is a known single-point-of-failure risk.
- **Single match only.** The name promises a "League", but there is one AI
  team and one match loop — no season, tournament, standings, or second team.
  A short season/league mode is the milestone after the playtest passes.
- **No local two-player, stats, or progression.** Rematch / next-match and
  difficulty are the only replay hooks.
- **Gamepad bindings are not remappable**, and keyboard bindings are fixed.
- **No monetization, store, or release path beyond itch.io.** The game is a
  free prototype; there is no price, store page, or payment set up.

## What was actually tested

| Build | Result |
|---|---|
| PC `.exe` (PyInstaller) on a clean PC | **Not tested yet.** The last verified run was the source build on a dev machine. |
| pygbag browser build | **Not tested yet.** The asyncio/pygbag conversion is in the code, but no browser run has been logged. |
| Source run (`python hockey_arcade.py`) | Headless smoke test after the tester update: title → match → passing, player-switching, pause, overtime, shootout, and rematch/next-match paths all exercised without errors. See the commit message for the date. |

No playtest results exist yet. Do not treat the feature list above as proof
the game plays well — it is a list of what the code does, not what players
have confirmed.

## Next milestone

1. Recruit 5 fresh PC players and run the full-match camera-readability
   playtest in `playtest_log.md`, logging every puck-loss, far-goal and
   off-screen-hit event.
2. Fix whatever the playtest finds (arrow/cue/pull-back tuning, or a fallback
   camera) and retest until it passes.
3. Only then: smoke-test a clean-PC `.exe` and the pygbag build, log the
   results in the table above, and start the short season/league mode.

## Release path

Free prototype for now: PyInstaller `.exe` and pygbag web build, distributed
via itch.io (the existing upload path). No store listing, price, or
monetization is set up — that decision comes after the playtest milestone.
## AI commentary (optional)

If [Ollama](https://ollama.com) is running on this machine with the `qwen2.5-coder:3b` model
(`ollama pull qwen2.5-coder:3b`), the game shows a generated one-line call after each goal and at
the final whistle. Without Ollama, and in the browser build, the game plays exactly as before.
The model and timeout are set at the top of `ollama_commentator.py`.
