# Camera-readability playtest log

Tester requirement (VEX, Game Test Lab): **run a camera-readability playtest
first** — 5 fresh players play a full match on PC, logging every time they
lose the puck, can't find the far goal, or get hit from off-screen — then add
a puck arrow/indicator, goal-direction cue, and camera pull-back when the
puck is far. Do not ship the chase cam as the only view until this passes.

The puck arrow, goal-direction cue and camera pull-back are implemented in
`hockey_arcade.py` (see `draw_puck_arrow`, `_offscreen_arrow`, and
`Camera.follow`). **This playtest has not been run yet — the log below is
empty on purpose. No results have been recorded, and none are claimed.**

## How to run it

1. Recruit 5 players who have never played this build.
2. Each plays one full match on PC (3 periods, default Pro difficulty).
3. The observer logs every event below as it happens. Do not coach the
   player — if they lose the puck, that is the data.
4. After all 5 matches, count the events and decide pass/fail.

## Pass / fail

- **Pass:** across all 5 matches, fewer than 3 puck-loss events per match on
  average, zero matches where a player cannot find the far goal for more
  than ~5 seconds, and no more than 2 off-screen hits per match on average.
  If it passes, the chase cam stays as the only view.
- **Fail:** anything worse. Fix what the log shows (arrow/cue/pull-back
  tuning, or a fallback camera such as a top-down view), then retest with
  5 fresh players. Log the retest in a new section below.

## Event types

| Code | Meaning |
|---|---|
| PUCK-LOSS | Player says (or visibly shows) they cannot find the puck |
| FAR-GOAL | Player cannot find the far goal / which way to attack |
| OFF-SCREEN-HIT | Player is checked / loses the puck to something they could not see |

## Log

| Player | Match date | PUCK-LOSS | FAR-GOAL | OFF-SCREEN-HIT | Notes |
|---|---|---|---|---|---|
| 1 | _not run_ | — | — | — | |
| 2 | _not run_ | — | — | — | |
| 3 | _not run_ | — | — | — | |
| 4 | _not run_ | — | — | — | |
| 5 | _not run_ | — | — | — | |

**Result: NOT RUN. No pass/fail decision has been made.**
