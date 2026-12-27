# botarena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/zhuangbb/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/zhuangbb/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A replayable duel arena where two deterministic bidding bots compete over 30 sealed-bid delivery orders, twice with seats swapped, with replay, leaderboard and version comparison screens.

## Run it

```sh
open game/index.html
```

---

# BotArena — a replayable duel arena

Two bidding bots. Thirty delivery orders. Hidden bids, scarce capacity,
and a rematch with the seats swapped. Every duel is fully deterministic:
**same seed + same bots ⇒ byte-identical duel log**, verified by a short
hash shown on the Arena and Replay screens.

![Arena — live duel](screenshots/01-arena-live-duel.png)

## Open the app

No build step, no dependencies, no network requests.

- Double-click **`game/index.html`**, or open it in desktop Chrome via
  `file://…/game/index.html`.
- Optionally serve the folder with any static server, e.g.
  `python3 -m http.server` and visit `http://localhost:8000/game/`.

Deep links open a specific screen/step (handy for screenshots):

```
game/index.html?screen=arena&a=taktik&b=marge&seed=arena-2026&step=14
game/index.html?screen=replay&a=taktik&b=marge&seed=arena-2026&step=44
game/index.html?screen=leaderboard&leagueSeed=league-1
game/index.html?screen=compare&family=taktik&compareSeed=compare-1
game/index.html?screen=developer
```

`step` is the number of revealed orders, 0–60 (30 per leg).
Hash form also works: `game/index.html#replay?seed=arena-2026&step=44`.

## Rules (as implemented)

- Exactly **30 orders per leg**. Each order needs **1–5 capacity** and has
  a price **ceiling of 8–28 points**. Orders are generated deterministically
  from the seed (ceiling anchored to cost with a −1…+12 margin spread,
  clamped to 8–28, so a few orders are unprofitable and should be passed).
- Each bot starts every leg with **24 capacity**. Cost is **3 points per
  capacity unit**.
- Both bots see the order size, the ceiling and their **own** remaining
  capacity (plus own score and the revealed history of the leg), then
  submit a **hidden integer bid or pass**.
- A bid is valid only if it is an integer, **> cost**, **≤ ceiling**, and
  the bot has enough capacity. Invalid bids are recorded with the reason
  (`pass`, `at-or-below-cost`, `above-ceiling`, `not-integer`,
  `insufficient-capacity`, `bot-error`) and never win.
- **Lowest valid bid wins. Equal valid bids: fixed seat priority — Seat A
  wins ties.** The winner spends the order's capacity and earns
  **bid − cost**.
- The **same 30-order sequence is played twice** (leg 1 and leg 2) with
  **seats swapped** and capacity reset, so each bot holds the tie priority
  for one leg. Higher combined total wins; equal totals are a **draw**.

## Screens

1. **Arena / live duel** — pick Bot X, Bot Y and a seed; play, pause, step
   forward/back, scrub, change speed. Both bids, the winner, capacity left
   and running score are shown per order, with an order ladder for both
   legs (click any order to jump) and a running-total chart.
2. **Replay** — open any finished duel from its seed and step through every
   order with a plain-language explanation of why it was won or lost.
   Seed + short log hash are displayed; imported JSON logs open here too.
3. **Leaderboard** — round-robin of the four built-in bots: every ordered
   pair plays a full two-leg duel (12 duels), so each pair meets in both
   seat orders. Wins/draws/losses, league points (3 for a win, 1 for a
   draw) and average score. Click any duel to replay it.
4. **Version comparison** — version X vs version Y of one bot family,
   each against the same three opponents on the same seeds. Shows the
   score difference, per-match results, and every order whose winner or
   profit changed (including capacity knock-on effects).
5. **Developer** — the bot interface, a live custom-bot editor (register
   your bot and duel it immediately), and JSON export/import of the full
   duel log (import verifies the stored hash).

## Built-in bots

| Bot | Style |
|---|---|
| **Sprint** | Low-volume sprinter: small orders only, thin margin, wins on price. |
| **Marge** | Margin hunter: demands ~1.7 points per capacity unit or passes. |
| **Taktik** | Adaptive: learns the opponent's revealed margins, undercuts, paces capacity across the leg. |
| **Zufall-fix** | Seeded pseudo-random: unpredictable, but perfectly replayable from the duel seed. |

Each family also ships an experimental **v2** (Sprint v2, Marge v2,
Taktik v2, Zufall-fix v2) for the version-comparison screen. All bots are
deterministic; Zufall-fix seeds its PRNG from `seed + botId + leg`.

## Bot interface — add a bot

A bot is a JavaScript function receiving the visible state and returning
an integer bid or `null` to pass:

```js
function bid(state) {
  // state.seed            duel seed (string)
  // state.leg             1 or 2 (seats swap in leg 2)
  // state.seat            "A" (tie priority) or "B"
  // state.orderIndex      0..29 within the leg
  // state.ordersRemaining including the current order
  // state.order           { index, size 1-5, ceiling 8-28, cost }
  // state.ownCapacity     your remaining capacity this leg
  // state.ownScore        your score this leg
  // state.history         revealed steps of this leg so far
  const o = state.order;
  if (o.size > state.ownCapacity) return null;
  const bid = o.cost + Math.max(1, Math.round(o.size * 1.5));
  return bid <= o.ceiling ? bid : null;
}
```

**In the browser:** paste it into the Developer screen and click
*Register & duel* — no reload needed.

**In the source:** add an entry to `BOT_DEFS` in `game/engine.js`. Bots
there are factories — `factory({ seed, leg, botId }) -> bid(state)` — so
stateful bots can seed themselves per duel/leg and stay deterministic.
Set `canonical: true` to include the bot in the leaderboard round-robin.

## Determinism & the log hash

Orders come from a mulberry32 PRNG seeded by an FNV-1a hash of the seed
string; bots are pure functions of the visible state (Zufall-fix seeds
from the duel seed). The duel log (`format: "botarena-duel/1"`) contains
the seed, both bots, all 30 orders, every step of both legs (bids,
validity, winner, profit, capacity/score after, explanation), totals and
the result. `hash` is an 8-hex-char short hash of the canonical JSON log
(excluding the hash field itself). Re-running or re-importing a duel must
reproduce the same hash — the Developer screen checks this on import.

## Tests

```sh
node tests/run-tests.mjs
```

53 checks against the exact engine shipped in `game/engine.js`:
order ranges, determinism (identical log + hash), 30×2 structure and seat
swap, bid-validity rules (including illegal/throwing bots and tie-breaks),
capacity never negative across 280 duels, leaderboard totals consistency,
version-comparison consistency, and JSON round-trip hash stability.

## `main.ts` (Node 22)

`main.ts` is a self-contained entry point that writes `game/`,
`screenshots/` and `dossier.json` to `/output` (override with
`OUTPUT_DIR` or a CLI argument for local testing):

```sh
node main.ts                 # -> /output
OUTPUT_DIR=/tmp/out node main.ts
```

It embeds the exact shipped files (base64), so it works standalone.
After changing anything under `game/` or `screenshots/`, regenerate it
with `python3 scripts/build-main.py`.

## Screenshots

`screenshots/` contains the four screens: live duel, replay at a specific
order, leaderboard, and version comparison (seed + hash readable in the
first two). Preferred capture is headless Chrome against the deep links
above. `scripts/make-screenshots.py` is a fallback renderer for
environments without a usable browser: it runs the shipped engine in
Node and draws the screens with PIL from the exact computed duel data —
every number in the images comes from `game/engine.js`.

## Project layout

```
game/index.html        app shell (open this)
game/style.css         dark arena theme
game/engine.js         deterministic engine + bots (browser & Node)
game/app.js            UI for the five screens
screenshots/           01 arena · 02 replay · 03 leaderboard · 04 comparison
tests/run-tests.mjs    automated checks (node tests/run-tests.mjs)
scripts/               screenshot renderer + main.ts generator
main.ts                Node 22 entry: writes game/, screenshots/, dossier.json to /output
dossier.json           title, description, how to run, features
LICENSE                MIT
```

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
