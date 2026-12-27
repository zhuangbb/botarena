// BotArena automated checks. Run: node tests/run-tests.mjs
// Exercises the exact engine shipped in game/engine.js.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const E = require("../game/engine.js");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${detail}`); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

console.log("Orders");
for (const seed of ["arena-2026", "league-1", "x", "12345", "seed with spaces"]) {
  const orders = E.generateOrders(seed);
  check(`seed "${seed}": exactly 30 orders`, orders.length === 30);
  check(`seed "${seed}": size 1-5, ceiling 8-28, cost=3*size`,
    orders.every(o => o.size >= 1 && o.size <= 5 && o.ceiling >= 8 && o.ceiling <= 28 && o.cost === 3 * o.size));
}

console.log("Determinism");
{
  const a = E.runDuel("arena-2026", "taktik", "marge");
  const b = E.runDuel("arena-2026", "taktik", "marge");
  check("same seed+bots => identical log", eq(a, b));
  check("same seed+bots => identical hash", a.hash === b.hash && a.hash === E.hashLog(a));
  const c = E.runDuel("arena-2027", "taktik", "marge");
  check("different seed => different hash", c.hash !== a.hash);
  const z1 = E.runDuel("zufall-seed", "zufall", "sprint");
  const z2 = E.runDuel("zufall-seed", "zufall", "sprint");
  check("Zufall-fix seeded PRNG is deterministic", eq(z1, z2));
}

console.log("Duel structure");
{
  const log = E.runDuel("arena-2026", "taktik", "marge");
  check("2 legs x 30 orders = 60 steps",
    log.legs.length === 2 && log.legs.every(l => l.steps.length === 30));
  check("leg 2 seats swapped",
    log.legs[0].seatAId === "taktik" && log.legs[0].seatBId === "marge" &&
    log.legs[1].seatAId === "marge" && log.legs[1].seatBId === "taktik");
  check("same order sequence both legs",
    eq(log.legs[0].steps.map(s => s.order), log.legs[1].steps.map(s => s.order)));
  check("totals = sum of leg scores",
    log.totals.X === log.legs[0].score.A + log.legs[1].score.B &&
    log.totals.Y === log.legs[0].score.B + log.legs[1].score.A);
  check("winner/draw consistent with totals",
    (log.totals.X > log.totals.Y && log.result === "X" && log.winnerId === "taktik") ||
    (log.totals.Y > log.totals.X && log.result === "Y") ||
    (log.totals.X === log.totals.Y && log.result === "draw" && log.winnerId === null));
  let capOk = true, profitOk = true, lowestOk = true;
  for (const leg of log.legs) for (const s of leg.steps) {
    if (s.capacityAfter.A < 0 || s.capacityAfter.B < 0) capOk = false;
    if (s.capacityAfter.A > 24 || s.capacityAfter.B > 24) capOk = false;
    if (s.winnerSeat && s.profit !== s.winningBid - s.order.cost) profitOk = false;
    if (s.validity.A.valid && s.validity.B.valid) {
      const expect = s.bids.A <= s.bids.B ? "A" : "B"; // lowest, tie -> Seat A
      if (s.winnerSeat !== expect) lowestOk = false;
    }
  }
  check("capacity never negative / never above 24", capOk);
  check("profit = winning bid - cost", profitOk);
  check("lowest valid bid wins, ties to Seat A", lowestOk);
}

console.log("Bid validity");
{
  const order = { index: 0, size: 3, ceiling: 20, cost: 9 };
  check("pass is not valid", E.validateBid(null, order, 24).reason === "pass");
  check("bid == cost invalid", E.validateBid(9, order, 24).reason === "at-or-below-cost");
  check("bid < cost invalid", E.validateBid(5, order, 24).reason === "at-or-below-cost");
  check("bid > ceiling invalid", E.validateBid(21, order, 24).reason === "above-ceiling");
  check("non-integer invalid", E.validateBid(12.5, order, 24).reason === "not-integer");
  check("insufficient capacity invalid", E.validateBid(12, order, 2).reason === "insufficient-capacity");
  check("cost+1 valid", E.validateBid(10, order, 24).valid === true);
  check("ceiling bid valid", E.validateBid(20, order, 24).valid === true);

  // A bot that always bids illegally must never win or spend capacity.
  E.registerCustomBot("test-illegal", "Illegal", () => 999);
  E.registerCustomBot("test-throws", "Throws", () => { throw new Error("boom"); });
  const log = E.runDuel("validity", "test-illegal", "test-throws");
  check("illegal/throwing bots win nothing, score 0:0 draw",
    log.totals.X === 0 && log.totals.Y === 0 && log.result === "draw");
  check("bot errors recorded in log",
    log.legs[0].steps.every(s => s.validity.B.reason === "bot-error" && s.errors.B === "boom"));
  check("capacity untouched when nobody validly wins",
    log.legs.every(l => l.capacityLeft.A === 24 && l.capacityLeft.B === 24));

  // Tie-break: identical bots bidding identically -> Seat A wins ties,
  // and the swap means each bot gets one leg of priority.
  E.registerCustomBot("test-tie", "TieBot", (s) =>
    s.order.cost + 2 <= s.order.ceiling && s.order.size <= s.ownCapacity ? s.order.cost + 2 : null);
  const tie = E.runDuel("tie-seed", "test-tie", "test-tie");
  const tieSteps = tie.legs.flatMap(l => l.steps).filter(s => s.validity.A.valid && s.validity.B.valid && s.bids.A === s.bids.B);
  check("equal valid bids always go to Seat A",
    tieSteps.length > 0 && tieSteps.every(s => s.winnerSeat === "A"), `(${tieSteps.length} ties)`);
}

console.log("Built-in bots");
{
  check("at least 4 canonical built-ins", E.canonicalBots().length >= 4);
  check("canonical set is Sprint/Marge/Taktik/Zufall-fix",
    eq(E.canonicalBots().map(b => b.id), ["sprint", "marge", "taktik", "zufall"]));
  // Every pairing, several seeds: invariants hold, built-ins never bid invalidly.
  let ok = true, invalid = 0, draws = 0, duels = 0;
  for (const seed of ["s1", "s2", "s3", "arena-2026", "league-1"])
    for (const a of E.listBots().filter(b => b.family !== "custom"))
      for (const b of E.listBots().filter(x => x.family !== "custom")) {
        if (a.id === b.id) continue;
        const log = E.runDuel(seed, a.id, b.id); duels++;
        if (log.result === "draw") draws++;
        for (const leg of log.legs) for (const s of leg.steps) {
          if (s.capacityAfter.A < 0 || s.capacityAfter.B < 0) ok = false;
          for (const seat of ["A", "B"])
            if (!s.validity[seat].valid && s.validity[seat].reason !== "pass") invalid++;
        }
      }
  check(`${duels} duels (all versions x 5 seeds): capacity invariant holds`, ok);
  check("built-in bots never submit an invalid bid (only passes)", invalid === 0, `(${invalid} invalid)`);
  console.log(`    (${draws} draws in ${duels} duels)`);
}

console.log("Leaderboard");
{
  const league = E.runLeaderboard("league-1");
  check("12 duels (ordered pairs of 4 bots)", league.duels.length === 12);
  check("each bot played 6", league.rows.every(r => r.played === 6));
  check("W+D+L = played for every bot",
    league.rows.every(r => r.wins + r.draws + r.losses === r.played));
  check("points = 3W + D", league.rows.every(r => r.points === 3 * r.wins + r.draws));
  check("total wins = total losses",
    league.rows.reduce((s, r) => s + r.wins, 0) === league.rows.reduce((s, r) => s + r.losses, 0));
  check("total scoreFor = total scoreAgainst",
    league.rows.reduce((s, r) => s + r.scoreFor, 0) === league.rows.reduce((s, r) => s + r.scoreAgainst, 0));
  check("averageScore = scoreFor/played",
    league.rows.every(r => Math.abs(r.averageScore - r.scoreFor / r.played) < 1e-9));
  check("rows sorted by points desc",
    league.rows.every((r, i) => i === 0 || league.rows[i - 1].points >= r.points));
  const again = E.runLeaderboard("league-1");
  check("leaderboard deterministic", eq(league.rows, again.rows));
}

console.log("Version comparison");
{
  const cmp = E.compareVersions("taktik", "taktik", "taktik-v2", "compare-1", 5);
  check("3 opponents x 5 seeds = 15 duels per version",
    cmp.summary.X.played === 15 && cmp.summary.Y.played === 15);
  check("same seeds for X and Y",
    cmp.matches.every(m => m.logX.seed === m.seed && m.logY.seed === m.seed));
  check("scoreDelta = Y.scoreFor - X.scoreFor",
    cmp.scoreDelta === cmp.summary.Y.scoreFor - cmp.summary.X.scoreFor);
  check("changed orders listed with leg/order/outcomes",
    cmp.changedOrders.length > 0 && cmp.changedOrders.every(c =>
      c.leg >= 1 && c.leg <= 2 && c.orderIndex >= 0 && c.orderIndex < 30 &&
      (c.xOutcome !== c.yOutcome || c.xProfit !== c.yProfit)));
  const same = E.compareVersions("marge", "marge", "marge", "compare-1", 3);
  check("version vs itself: zero delta, zero changed orders",
    same.scoreDelta === 0 && same.changedOrders.length === 0);
}

console.log("JSON round-trip");
{
  const log = E.runDuel("arena-2026", "taktik", "marge");
  const revived = JSON.parse(JSON.stringify(log));
  check("export/import round-trip preserves hash", E.hashLog(revived) === log.hash);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
