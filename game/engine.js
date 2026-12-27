/*
 * BotArena engine — deterministic, dependency-free.
 * Works as a classic browser script (window.BotArena) and in Node
 * (module.exports) so the exact same code can be unit-tested.
 *
 * Rules implemented (see README.md):
 *  - Exactly 30 delivery orders per leg. Each order needs 1–5 capacity
 *    and has a price ceiling of 8–28 points.
 *  - Each bot starts every leg with 24 capacity.
 *  - Both bots see the order size, the ceiling and their own remaining
 *    capacity (plus their own score and the revealed history of the leg).
 *    They submit a hidden integer bid, or pass (null).
 *  - A bid is valid only if it is an integer, > cost (3 points per
 *    capacity unit), <= ceiling, and the bot has enough capacity.
 *  - Lowest valid bid wins. Equal valid bids: the fixed seat priority
 *    decides — Seat A wins ties. Because the sequence is replayed with
 *    seats swapped, each bot holds the tie priority for one leg.
 *  - The winner spends the order's capacity and earns bid − cost.
 *  - The same 30-order sequence is played twice (leg 1 and leg 2) with
 *    seats swapped and capacity reset. Higher combined total wins;
 *    equal totals are a draw.
 *  - Determinism: same seed + same bots => byte-identical duel log.
 */
(function (global) {
  "use strict";

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;

  /* ---------- deterministic hashing / PRNG ---------- */

  // FNV-1a 32-bit over a string. Stable across browsers and Node.
  function hashString(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // Short, human-readable hash of a duel log (8 hex chars).
  function shortHash(str) {
    // Two independent FNV passes (forward + salted) to reduce collisions.
    var a = hashString(str);
    var b = hashString("botarena:" + str.length + ":" + str);
    var hex = ("00000000" + a.toString(16)).slice(-8);
    var hex2 = ("00000000" + b.toString(16)).slice(-8);
    return hex.slice(0, 4) + hex2.slice(0, 4);
  }

  // mulberry32 PRNG seeded from any string/number seed.
  function makeRng(seed) {
    var state = hashString(String(seed)) || 0x9e3779b9;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- orders ---------- */

  function generateOrders(seed) {
    var rng = makeRng("orders:" + String(seed));
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      var size = 1 + Math.floor(rng() * 5); // 1..5
      var cost = size * COST_PER_UNIT;
      // Ceiling is anchored to cost with a spread of -1..+12 points of
      // potential margin, then clamped to the required 8..28 band.
      // A few orders are therefore unprofitable (ceiling <= cost) and
      // the correct play is to pass; most reward selective bidding.
      var ceiling = cost - 1 + Math.floor(rng() * 14);
      if (ceiling < 8) ceiling = 8;
      if (ceiling > 28) ceiling = 28;
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  /* ---------- bid validation ---------- */

  // Returns { valid, reason } — reason is a stable machine-readable code.
  function validateBid(bid, order, capacityLeft) {
    if (bid === null || bid === undefined) return { valid: false, reason: "pass" };
    if (typeof bid !== "number" || !isFinite(bid) || Math.floor(bid) !== bid)
      return { valid: false, reason: "not-integer" };
    if (order.size > capacityLeft) return { valid: false, reason: "insufficient-capacity" };
    if (bid <= order.cost) return { valid: false, reason: "at-or-below-cost" };
    if (bid > order.ceiling) return { valid: false, reason: "above-ceiling" };
    return { valid: true, reason: "ok" };
  }

  function explainStep(step) {
    var a = step.bids.A, b = step.bids.B;
    var va = step.validity.A, vb = step.validity.B;
    function describe(seat, bid, v) {
      if (v.reason === "pass") return seat + " passed";
      if (!v.valid) return seat + " bid " + bid + " (invalid: " + v.reason.replace(/-/g, " ") + ")";
      return seat + " bid " + bid;
    }
    var head = describe("Seat A", a, va) + "; " + describe("Seat B", b, vb) + ". ";
    if (!step.winnerSeat) {
      return head + "No valid bid, so the order is unfilled and nobody spends capacity or scores.";
    }
    var winnerName = step.winnerSeat === "A" ? step.seatAName : step.seatBName;
    var why;
    if (va.valid && vb.valid && a === b) {
      why = "Equal valid bids — fixed seat priority gives the order to Seat A (" + winnerName + ").";
    } else if (va.valid && vb.valid) {
      why = winnerName + " wins with the lowest valid bid.";
    } else {
      why = winnerName + " wins as the only valid bid.";
    }
    return head + why + " Profit " + step.profit + " (bid " + step.winningBid +
      " − cost " + step.order.cost + "), capacity spent " + step.order.size + ".";
  }

  /* ---------- built-in bots ----------
   * Bot interface: bid(state) -> integer bid | null (pass)
   * state = {
   *   seed, leg (1|2), seat ("A"|"B"), orderIndex, ordersRemaining
   *     (including current), order {index,size,ceiling,cost},
   *   ownCapacity, ownScore, history: [revealed steps of this leg]
   * }
   * A bot factory receives a context { seed, leg, botId } once per leg
   * and returns the bid function, so stateful bots (Zufall-fix) stay
   * deterministic. Simple bots ignore the context.
   */

  function clampBid(bid, state) {
    // Helper for built-ins: never emit an invalid bid.
    if (bid === null || bid === undefined) return null;
    bid = Math.round(bid);
    if (state.order.size > state.ownCapacity) return null;
    if (bid <= state.order.cost) bid = state.order.cost + 1;
    if (bid > state.order.ceiling) return null; // cannot bid profitably
    return bid;
  }

  // Sprint — low-volume: only small orders, thin margin, wins on price.
  function sprintFactory(params) {
    return function () {
      return function (state) {
        var o = state.order;
        if (o.size > params.maxSize) return null;
        var margin = params.margin + (o.size - 1);
        // Late in the leg, unused capacity is worthless: widen slightly.
        if (state.ordersRemaining <= 5 && state.ownCapacity >= o.size * 2) margin += 1;
        return clampBid(o.cost + margin, state);
      };
    };
  }

  // Marge — margin hunter: demands a healthy margin per capacity unit,
  // passes on thin orders even if it could win them.
  function margeFactory(params) {
    return function () {
      return function (state) {
        var o = state.order;
        var urgency = state.ordersRemaining <= 6 ? params.lateRelief : 0;
        var wanted = o.cost + Math.max(1, Math.round(o.size * (params.perUnit - urgency)));
        if (wanted > o.ceiling) {
          // Only stoop to the ceiling if it still clears a floor margin.
          if (o.ceiling - o.cost >= params.floorMargin && state.ordersRemaining <= 10) {
            return clampBid(o.ceiling, state);
          }
          return null;
        }
        return clampBid(wanted, state);
      };
    };
  }

  // Taktik — adaptive: learns the opponent's revealed winning margins,
  // undercuts the estimate, and paces capacity across the leg.
  function taktikFactory(params) {
    return function () {
      return function (state) {
        var o = state.order;
        if (o.size > state.ownCapacity) return null;
        // Estimate opponent margin from history (their valid bids).
        var oppMargins = [];
        for (var i = 0; i < state.history.length; i++) {
          var h = state.history[i];
          var oppSeat = state.seat === "A" ? "B" : "A";
          if (h.validity[oppSeat].valid) oppMargins.push((h.bids[oppSeat] - h.order.cost) / h.order.size);
        }
        var perUnit = params.basePerUnit;
        if (oppMargins.length >= 2) {
          var avg = oppMargins.reduce(function (s, x) { return s + x; }, 0) / oppMargins.length;
          // Bid just under the opponent's typical margin per unit.
          perUnit = Math.max(0.4, Math.min(params.maxPerUnit, avg - params.undercut));
        }
        // Capacity pacing: if capacity is plentiful relative to orders
        // left, bid keener; if scarce, protect it for better orders.
        var capacityPerOrder = state.ownCapacity / Math.max(1, state.ordersRemaining);
        if (capacityPerOrder > 1.6) perUnit = Math.max(0.4, perUnit - 0.3);
        if (capacityPerOrder < 0.7 && o.size >= 4) perUnit += 0.6;
        // Skip orders whose ceiling cannot pay the target margin,
        // unless the leg is nearly over and capacity would be wasted.
        var bid = o.cost + Math.max(1, Math.round(o.size * perUnit));
        if (bid > o.ceiling) {
          if (state.ordersRemaining <= 4 && o.ceiling > o.cost) return clampBid(o.ceiling, state);
          if (o.ceiling - o.cost >= 2 && capacityPerOrder > 1.8) return clampBid(o.ceiling, state);
          return null;
        }
        return clampBid(bid, state);
      };
    };
  }

  // Zufall-fix — seeded pseudo-random: same seed => same "random" bids.
  function zufallFactory(params) {
    return function (ctx) {
      var rng = makeRng("zufall:" + ctx.seed + ":" + ctx.botId + ":leg" + ctx.leg);
      return function (state) {
        var o = state.order;
        var roll = rng();
        if (roll < params.passChance) return null;
        var span = Math.max(1, o.ceiling - o.cost);
        var margin = 1 + Math.floor(rng() * Math.min(span, params.maxMargin));
        return clampBid(o.cost + margin, state);
      };
    };
  }

  var BOT_DEFS = [
    { id: "sprint", family: "sprint", version: "v1", name: "Sprint", label: "Sprint v1",
      tagline: "Low-volume sprinter — small orders only, thin margin, wins on price.",
      canonical: true, factory: sprintFactory({ maxSize: 2, margin: 3 }) },
    { id: "sprint-v2", family: "sprint", version: "v2", name: "Sprint", label: "Sprint v2",
      tagline: "Sprint, widened: also takes size-3 orders at a keener margin.",
      canonical: false, factory: sprintFactory({ maxSize: 3, margin: 2 }) },
    { id: "marge", family: "marge", version: "v1", name: "Marge", label: "Marge v1",
      tagline: "Margin hunter — demands ~2 points per capacity unit or passes.",
      canonical: true, factory: margeFactory({ perUnit: 1.7, floorMargin: 3, lateRelief: 0.5 }) },
    { id: "marge-v2", family: "marge", version: "v2", name: "Marge", label: "Marge v2",
      tagline: "Marge, greedier early, relents sooner late in the leg.",
      canonical: false, factory: margeFactory({ perUnit: 2.0, floorMargin: 2, lateRelief: 1.0 }) },
    { id: "taktik", family: "taktik", version: "v1", name: "Taktik", label: "Taktik v1",
      tagline: "Adaptive — learns opponent margins, undercuts, paces capacity.",
      canonical: true, factory: taktikFactory({ basePerUnit: 1.6, maxPerUnit: 2.6, undercut: 0.3 }) },
    { id: "taktik-v2", family: "taktik", version: "v2", name: "Taktik", label: "Taktik v2",
      tagline: "Taktik, sharper: undercuts harder and caps margin lower.",
      canonical: false, factory: taktikFactory({ basePerUnit: 1.35, maxPerUnit: 2.2, undercut: 0.55 }) },
    { id: "zufall", family: "zufall", version: "v1", name: "Zufall-fix", label: "Zufall-fix v1",
      tagline: "Seeded pseudo-random — unpredictable, perfectly replayable.",
      canonical: true, factory: zufallFactory({ passChance: 0.12, maxMargin: 10 }) },
    { id: "zufall-v2", family: "zufall", version: "v2", name: "Zufall-fix", label: "Zufall-fix v2",
      tagline: "Zufall-fix, bolder: passes less, bids keener.",
      canonical: false, factory: zufallFactory({ passChance: 0.06, maxMargin: 7 }) }
  ];

  var customBots = {}; // id -> def, registered from the Developer screen

  function getBot(id) {
    for (var i = 0; i < BOT_DEFS.length; i++) if (BOT_DEFS[i].id === id) return BOT_DEFS[i];
    return customBots[id] || null;
  }
  function listBots() { return BOT_DEFS.concat(Object.keys(customBots).map(function (k) { return customBots[k]; })); }
  function canonicalBots() { return BOT_DEFS.filter(function (b) { return b.canonical; }); }

  // Register a user bot. `bidFn(state)` returns an integer bid or null.
  function registerCustomBot(id, label, bidFn) {
    customBots[id] = {
      id: id, family: "custom", version: "custom", name: label, label: label,
      tagline: "Custom bot loaded in the Developer screen.", canonical: false,
      factory: function () { return bidFn; }
    };
    return customBots[id];
  }

  /* ---------- duel ---------- */

  function runLeg(seed, leg, orders, seatABot, seatBBot) {
    var bidA = seatABot.factory({ seed: seed, leg: leg, botId: seatABot.id });
    var bidB = seatBBot.factory({ seed: seed, leg: leg, botId: seatBBot.id });
    var capacity = { A: START_CAPACITY, B: START_CAPACITY };
    var score = { A: 0, B: 0 };
    var steps = [];
    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      function stateFor(seat) {
        return {
          seed: seed, leg: leg, seat: seat,
          orderIndex: i, ordersRemaining: orders.length - i,
          order: { index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost },
          ownCapacity: capacity[seat], ownScore: score[seat],
          history: steps.slice()
        };
      }
      var rawA = null, rawB = null, errA = null, errB = null;
      try { rawA = bidA(stateFor("A")); } catch (e) { errA = String(e && e.message || e); rawA = null; }
      try { rawB = bidB(stateFor("B")); } catch (e) { errB = String(e && e.message || e); rawB = null; }
      var vA = errA ? { valid: false, reason: "bot-error" } : validateBid(rawA, order, capacity.A);
      var vB = errB ? { valid: false, reason: "bot-error" } : validateBid(rawB, order, capacity.B);
      var winnerSeat = null;
      if (vA.valid && vB.valid) winnerSeat = rawA <= rawB ? "A" : "B"; // tie -> Seat A
      else if (vA.valid) winnerSeat = "A";
      else if (vB.valid) winnerSeat = "B";
      var winningBid = winnerSeat === "A" ? rawA : winnerSeat === "B" ? rawB : null;
      var profit = winnerSeat ? winningBid - order.cost : 0;
      if (winnerSeat) {
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
      }
      var step = {
        leg: leg, orderIndex: i,
        order: { index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost },
        seatAId: seatABot.id, seatBId: seatBBot.id,
        seatAName: seatABot.label, seatBName: seatBBot.label,
        bids: { A: rawA === undefined ? null : rawA, B: rawB === undefined ? null : rawB },
        validity: { A: vA, B: vB },
        errors: { A: errA, B: errB },
        winnerSeat: winnerSeat,
        winnerId: winnerSeat === "A" ? seatABot.id : winnerSeat === "B" ? seatBBot.id : null,
        winningBid: winningBid, profit: profit,
        capacityAfter: { A: capacity.A, B: capacity.B },
        scoreAfter: { A: score.A, B: score.B }
      };
      step.explanation = explainStep(step);
      steps.push(step);
    }
    return { leg: leg, seatAId: seatABot.id, seatBId: seatBBot.id,
             steps: steps, score: score, capacityLeft: capacity };
  }

  // Full duel: leg 1 botX in Seat A, leg 2 seats swapped, same orders.
  function runDuel(seed, botXId, botYId) {
    var botX = getBot(botXId), botY = getBot(botYId);
    if (!botX) throw new Error("Unknown bot: " + botXId);
    if (!botY) throw new Error("Unknown bot: " + botYId);
    seed = String(seed);
    var orders = generateOrders(seed);
    var leg1 = runLeg(seed, 1, orders, botX, botY);
    var leg2 = runLeg(seed, 2, orders, botY, botX);
    var totalX = leg1.score.A + leg2.score.B;
    var totalY = leg1.score.B + leg2.score.A;
    var log = {
      format: "botarena-duel/1",
      seed: seed,
      botX: { id: botX.id, label: botX.label },
      botY: { id: botY.id, label: botY.label },
      rules: { ordersPerLeg: ORDERS_PER_LEG, startCapacity: START_CAPACITY,
               costPerUnit: COST_PER_UNIT, tiePriority: "seat-A" },
      orders: orders,
      legs: [leg1, leg2],
      totals: { X: totalX, Y: totalY },
      winnerId: totalX > totalY ? botX.id : totalY > totalX ? botY.id : null,
      result: totalX > totalY ? "X" : totalY > totalX ? "Y" : "draw"
    };
    log.hash = shortHash(canonicalLogString(log));
    return log;
  }

  // Canonical string used for hashing (excludes the hash field itself).
  function canonicalLogString(log) {
    var copy = {};
    Object.keys(log).forEach(function (k) { if (k !== "hash") copy[k] = log[k]; });
    return JSON.stringify(copy);
  }
  function hashLog(log) { return shortHash(canonicalLogString(log)); }

  /* ---------- leaderboard ---------- */

  // Round-robin: every ordered pair of canonical bots plays a full
  // 2-leg duel (so each pair meets in both seat orders). Duel seeds are
  // derived deterministically from the base seed.
  function runLeaderboard(baseSeed) {
    var bots = canonicalBots();
    var table = {};
    bots.forEach(function (b) {
      table[b.id] = { id: b.id, label: b.label, played: 0, wins: 0, draws: 0,
                      losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0 };
    });
    var duels = [];
    bots.forEach(function (x) {
      bots.forEach(function (y) {
        if (x.id === y.id) return;
        var seed = String(baseSeed) + "-" + x.id + "-vs-" + y.id;
        var log = runDuel(seed, x.id, y.id);
        duels.push(log);
        var tx = table[x.id], ty = table[y.id];
        tx.played++; ty.played++;
        tx.scoreFor += log.totals.X; tx.scoreAgainst += log.totals.Y;
        ty.scoreFor += log.totals.Y; ty.scoreAgainst += log.totals.X;
        if (log.result === "X") { tx.wins++; ty.losses++; tx.points += 3; }
        else if (log.result === "Y") { ty.wins++; tx.losses++; ty.points += 3; }
        else { tx.draws++; ty.draws++; tx.points += 1; ty.points += 1; }
      });
    });
    var rows = bots.map(function (b) {
      var r = table[b.id];
      r.averageScore = r.played ? r.scoreFor / r.played : 0;
      r.scoreDiff = r.scoreFor - r.scoreAgainst;
      return r;
    }).sort(function (a, b) {
      return b.points - a.points || b.scoreDiff - a.scoreDiff ||
             b.averageScore - a.averageScore || (a.label < b.label ? -1 : 1);
    });
    return { baseSeed: String(baseSeed), rows: rows, duels: duels };
  }

  /* ---------- version comparison ---------- */

  // Version X vs version Y of one family, each against the same three
  // canonical opponents on the same seeds. Lists every order whose
  // outcome changed between the X-match and the Y-match.
  function compareVersions(family, versionXId, versionYId, baseSeed, seedCount) {
    seedCount = seedCount || 5;
    var opponents = canonicalBots().filter(function (b) { return b.family !== family; });
    var seeds = [];
    for (var s = 0; s < seedCount; s++) seeds.push(String(baseSeed) + "-" + (s + 1));
    var summary = {
      X: { id: versionXId, played: 0, wins: 0, draws: 0, losses: 0, scoreFor: 0, scoreAgainst: 0 },
      Y: { id: versionYId, played: 0, wins: 0, draws: 0, losses: 0, scoreFor: 0, scoreAgainst: 0 }
    };
    var matches = [], changedOrders = [];
    opponents.forEach(function (opp) {
      seeds.forEach(function (seed) {
        var logX = runDuel(seed, versionXId, opp.id);
        var logY = runDuel(seed, versionYId, opp.id);
        [["X", logX], ["Y", logY]].forEach(function (pair) {
          var sum = summary[pair[0]], log = pair[1];
          sum.played++;
          sum.scoreFor += log.totals.X; sum.scoreAgainst += log.totals.Y;
          if (log.result === "X") sum.wins++;
          else if (log.result === "Y") sum.losses++;
          else sum.draws++;
        });
        matches.push({ opponentId: opp.id, opponentLabel: opp.label, seed: seed,
                       logX: logX, logY: logY,
                       delta: logY.totals.X - logX.totals.X });
        for (var leg = 0; leg < 2; leg++) {
          for (var i = 0; i < ORDERS_PER_LEG; i++) {
            var sx = logX.legs[leg].steps[i], sy = logY.legs[leg].steps[i];
            // Normalise winner to "version bot" / "opponent" / null.
            function norm(step, versionId) {
              if (!step.winnerId) return null;
              return step.winnerId === versionId ? "version" : "opponent";
            }
            var wx = norm(sx, versionXId), wy = norm(sy, versionYId);
            var px = wx === "version" ? sx.profit : 0;
            var py = wy === "version" ? sy.profit : 0;
            if (wx !== wy || px !== py) {
              changedOrders.push({
                opponentLabel: opp.label, seed: seed, leg: leg + 1, orderIndex: i,
                size: sx.order.size, ceiling: sx.order.ceiling,
                xOutcome: wx, yOutcome: wy, xProfit: px, yProfit: py,
                xBid: leg === 0 ? sx.bids.A : sx.bids.B,
                yBid: leg === 0 ? sy.bids.A : sy.bids.B
              });
            }
          }
        }
      });
    });
    return { family: family, versionXId: versionXId, versionYId: versionYId,
             baseSeed: String(baseSeed), seeds: seeds,
             opponents: opponents.map(function (o) { return o.label; }),
             summary: summary, matches: matches, changedOrders: changedOrders,
             scoreDelta: summary.Y.scoreFor - summary.X.scoreFor };
  }

  var api = {
    ORDERS_PER_LEG: ORDERS_PER_LEG, START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    hashString: hashString, shortHash: shortHash, makeRng: makeRng,
    generateOrders: generateOrders, validateBid: validateBid,
    explainStep: explainStep, listBots: listBots, canonicalBots: canonicalBots,
    getBot: getBot, registerCustomBot: registerCustomBot,
    runDuel: runDuel, runLeaderboard: runLeaderboard,
    compareVersions: compareVersions, hashLog: hashLog,
    canonicalLogString: canonicalLogString
  };
  global.BotArena = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
