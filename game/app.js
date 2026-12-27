/* BotArena UI — vanilla JS, no network, no build step. */
(function () {
  "use strict";
  var E = window.BotArena;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(n, digits) {
    return Number(n).toFixed(digits == null ? 0 : digits);
  }

  /* ---------- URL parameters (deep-linking / screenshots) ---------- */
  var params = new URLSearchParams(window.location.search);
  if (window.location.hash.length > 1) {
    var hashPart = window.location.hash.slice(1);
    var q = hashPart.indexOf("?");
    var hashParams = new URLSearchParams(q >= 0 ? hashPart.slice(q + 1) : "");
    hashParams.forEach(function (v, k) { if (!params.has(k)) params.set(k, v); });
    if (!params.has("screen") && q !== 0) params.set("screen", q >= 0 ? hashPart.slice(0, q) : hashPart);
  }
  function param(name, fallback) { return params.get(name) || fallback; }

  /* ---------- bot selectors ---------- */
  function fillBotSelect(sel, selectedId) {
    sel.innerHTML = "";
    E.listBots().forEach(function (b) {
      var opt = document.createElement("option");
      opt.value = b.id;
      opt.textContent = b.label + (b.canonical ? "" : " · experimental");
      sel.appendChild(opt);
    });
    if (selectedId && E.getBot(selectedId)) sel.value = selectedId;
  }
  function refreshBotSelects() {
    [["arenaBotA"], ["arenaBotB"], ["replayBotA"], ["replayBotB"]].forEach(function (pair) {
      var sel = $(pair[0]);
      fillBotSelect(sel, sel.value);
    });
  }

  /* ---------- duel state ---------- */
  function makePlayer(viewId, labelId, scrubId) {
    return {
      log: null, step: 0, timer: null,
      view: $(viewId), label: $(labelId), scrub: $(scrubId),
      onStep: null
    };
  }
  var arena = makePlayer("arenaView", "arenaStepLabel", "arenaScrub");
  var replay = makePlayer("replayView", "replayStepLabel", "replayScrub");

  function flatSteps(log) { return log.legs[0].steps.concat(log.legs[1].steps); }

  // Snapshot of the duel after `step` revealed orders (0..60).
  function snapshot(log, step) {
    var steps = flatSteps(log);
    var totals = { X: 0, Y: 0 }, legScore = { X: 0, Y: 0 };
    var wins = { X: 0, Y: 0 }, capacity = { X: E.START_CAPACITY, Y: E.START_CAPACITY };
    var current = step > 0 ? steps[step - 1] : null;
    var leg = current ? current.leg : 1;
    for (var i = 0; i < step; i++) {
      var s = steps[i];
      var xSeat = s.leg === 1 ? "A" : "B";
      var ySeat = s.leg === 1 ? "B" : "A";
      if (s.winnerId === log.botX.id) { totals.X += s.profit; wins.X++; }
      if (s.winnerId === log.botY.id) { totals.Y += s.profit; wins.Y++; }
      if (s.leg === leg) {
        legScore.X = s.scoreAfter[xSeat];
        legScore.Y = s.scoreAfter[ySeat];
        capacity.X = s.capacityAfter[xSeat];
        capacity.Y = s.capacityAfter[ySeat];
      }
    }
    if (step === 30) { leg = 1; } // end of leg 1: keep leg-1 capacities on screen
    var next = step < 60 ? steps[step] : null;
    return { steps: steps, current: current, next: next, leg: leg,
             totals: totals, legScore: legScore, wins: wins, capacity: capacity };
  }

  function bidChip(log, snap, side) {
    // side: "X" | "Y"
    var s = snap.current;
    if (!s) return '<div class="bid-chip"><div class="bid-label">Hidden bid</div>' +
      '<div class="bid-value">···</div><div class="bid-note">Press play or step forward</div></div>';
    var seat = (side === "X") === (s.leg === 1) ? "A" : "B";
    var bid = s.bids[seat], v = s.validity[seat];
    var isWin = s.winnerSeat === seat;
    var cls = "bid-chip" + (isWin ? " win" : (!v.valid && v.reason !== "pass" ? " invalid" : ""));
    var value = v.reason === "pass" ? "PASS" : esc(bid);
    var note;
    if (isWin) note = "🏆 wins · profit +" + s.profit + " · −" + s.order.size + " capacity";
    else if (v.reason === "pass") note = "sat this order out";
    else if (!v.valid) note = "invalid: " + esc(v.reason.replace(/-/g, " "));
    else note = "valid, but not the lowest";
    return '<div class="' + cls + '"><div class="bid-label">Seat ' + seat + ' bid</div>' +
      '<div class="bid-value">' + value + '</div><div class="bid-note">' + note + "</div></div>";
  }

  function botCard(log, snap, side, finished) {
    var bot = side === "X" ? log.botX : log.botY;
    var def = E.getBot(bot.id);
    var seat = (side === "X") === (snap.leg === 1) ? "A" : "B";
    var cap = snap.capacity[side];
    var isWinner = finished && log.winnerId === bot.id;
    return '<div class="bot-card ' + side.toLowerCase() + (isWinner ? " winner" : "") + '">' +
      '<div class="bot-name"><span>' + esc(bot.label) + '</span>' +
      '<span class="seat-badge">Seat ' + seat + (seat === "A" ? " · tie priority" : "") + "</span></div>" +
      '<div class="bot-tag">' + esc(def ? def.tagline : "Imported / custom bot.") + "</div>" +
      '<div class="big-score">' + snap.totals[side] + ' <small>total pts</small></div>' +
      '<div class="stat-row"><span>Leg ' + snap.leg + ' score <b>' + snap.legScore[side] + "</b></span>" +
      "<span>Orders won <b>" + snap.wins[side] + "</b></span></div>" +
      '<div class="cap-label"><span>Capacity left (leg ' + snap.leg + ")</span><span>" +
      cap + " / " + E.START_CAPACITY + "</span></div>" +
      '<div class="cap-bar"><div class="cap-fill" style="width:' +
      Math.round((cap / E.START_CAPACITY) * 100) + '%"></div></div>' +
      bidChip(log, snap, side) + "</div>";
  }

  function ladder(log, snap, step, playerKey) {
    function legChips(legIdx) {
      var html = "";
      log.legs[legIdx].steps.forEach(function (s, i) {
        var globalIdx = legIdx * 30 + i;
        var revealed = globalIdx < step;
        var cls = "chip";
        var title = "Leg " + (legIdx + 1) + " · order " + (i + 1) + " · size " + s.order.size +
          " · ceiling " + s.order.ceiling;
        if (revealed) {
          if (!s.winnerId) cls += " none";
          else cls += s.winnerId === log.botX.id ? " x" : " y";
          title += s.winnerId ? " · won by " + (s.winnerId === log.botX.id ? log.botX.label : log.botY.label) +
            " for " + s.winningBid + " (+" + s.profit + ")" : " · unfilled";
        }
        if (globalIdx === step - 1) cls += " current";
        html += '<button class="' + cls + '" data-jump="' + playerKey + ":" + (globalIdx + 1) +
          '" title="' + esc(title) + '">' + s.order.size + "<small>≤" + s.order.ceiling + "</small></button>";
      });
      return html;
    }
    var seatNote1 = log.botX.label + " in Seat A (tie priority)";
    var seatNote2 = log.botY.label + " in Seat A (tie priority)";
    return '<div class="ladder-wrap">' +
      '<div class="ladder"><h3>Leg 1 — ' + esc(seatNote1) + '</h3><div class="chips">' + legChips(0) + "</div></div>" +
      '<div class="ladder"><h3>Leg 2 — seats swapped · ' + esc(seatNote2) + '</h3><div class="chips">' + legChips(1) + "</div>" +
      '<div class="legend"><span><span class="dot x"></span>' + esc(log.botX.label) + '</span>' +
      '<span><span class="dot y"></span>' + esc(log.botY.label) + '</span>' +
      '<span><span class="dot none"></span>unfilled</span><span>number = size · ≤ = ceiling · click to jump</span></div></div></div>';
  }

  function scoreChart(log, step) {
    var steps = flatSteps(log);
    var x = [0], y = [0], tx = 0, ty = 0;
    steps.forEach(function (s) {
      if (s.winnerId === log.botX.id) tx += s.profit;
      if (s.winnerId === log.botY.id) ty += s.profit;
      x.push(tx); y.push(ty);
    });
    var max = Math.max(10, tx, ty);
    var W = 1180, H = 150, pad = 8;
    function points(series, upto) {
      var pts = [];
      for (var i = 0; i <= upto; i++) {
        pts.push((pad + (i / 60) * (W - pad * 2)).toFixed(1) + "," +
          (H - pad - (series[i] / max) * (H - pad * 2)).toFixed(1));
      }
      return pts.join(" ");
    }
    var midX = pad + 0.5 * (W - pad * 2);
    return '<div class="chart-panel"><h3>Running total — ' + esc(log.botX.label) +
      ' (cyan) vs ' + esc(log.botY.label) + ' (amber) · leg break at order 30</h3>' +
      '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" height="150" role="img" aria-label="Running score chart">' +
      '<line x1="' + midX + '" y1="4" x2="' + midX + '" y2="' + (H - 4) + '" stroke="#2a3766" stroke-dasharray="5 5"/>' +
      '<polyline fill="none" stroke="#fbbf24" stroke-width="3" stroke-linejoin="round" points="' + points(y, step) + '"/>' +
      '<polyline fill="none" stroke="#22d3ee" stroke-width="3" stroke-linejoin="round" points="' + points(x, step) + '"/>' +
      "</svg></div>";
  }

  function renderDuel(player, playerKey) {
    var log = player.log, step = player.step;
    if (!log) { player.view.innerHTML = ""; return; }
    var snap = snapshot(log, step);
    var finished = step >= 60;
    var shown = snap.current || snap.next;
    var order = shown.order;
    var crates = "";
    for (var i = 0; i < order.size; i++) crates += "📦";
    var winnerLine, winnerCls;
    if (!snap.current) {
      winnerLine = "Bids are hidden — step forward to reveal order 1";
      winnerCls = "none";
    } else if (!snap.current.winnerId) {
      winnerLine = "Order unfilled — no valid bid";
      winnerCls = "none";
    } else {
      var wSide = snap.current.winnerId === log.botX.id ? "X" : "Y";
      winnerLine = "🏆 " + (wSide === "X" ? log.botX.label : log.botY.label) +
        " wins for " + snap.current.winningBid + " (+" + snap.current.profit + " pts)";
      winnerCls = wSide.toLowerCase();
    }
    var resultBanner = "";
    if (finished) {
      resultBanner = '<div class="result-banner">' + (log.result === "draw"
        ? "🤝 Draw — " + log.totals.X + " : " + log.totals.Y
        : "🏆 " + esc(log.result === "X" ? log.botX.label : log.botY.label) + " wins the duel " +
          Math.max(log.totals.X, log.totals.Y) + " : " + Math.min(log.totals.X, log.totals.Y)) +
        "</div>";
    }
    var explanation = snap.current
      ? "<b>Why:</b> " + esc(snap.current.explanation)
      : "<b>How it works:</b> both bots bid in secret. Lowest valid bid (above cost, at or below the ceiling, capacity permitting) wins the order; equal bids go to Seat A. The winner spends capacity and earns bid − cost.";
    player.view.innerHTML =
      '<div class="panel">' +
      '<div class="duel-head"><div class="duel-title"><span class="x">' + esc(log.botX.label) +
      '</span> vs <span class="y">' + esc(log.botY.label) + "</span></div>" +
      '<div class="duel-meta">seed <b>' + esc(log.seed) + '</b> · log hash <b>' + esc(log.hash) +
      "</b> · final " + log.totals.X + " : " + log.totals.Y + "</div></div>" +
      resultBanner +
      '<div class="scoreboard">' + botCard(log, snap, "X", finished) +
      '<div class="order-card"><div class="order-kicker">Leg ' + shown.leg + " · Order " +
      (shown.orderIndex + 1) + " of 30" + (snap.current ? "" : " · up next") + "</div>" +
      '<div class="order-size">' + order.size + " <small>capacity</small></div>" +
      '<div class="crates">' + crates + "</div>" +
      '<div class="order-facts">' +
      '<div class="fact"><div class="k">Ceiling</div><div class="v">' + order.ceiling + " pts</div></div>" +
      '<div class="fact"><div class="k">Cost (3/unit)</div><div class="v">' + order.cost + " pts</div></div>" +
      '<div class="fact"><div class="k">Max profit</div><div class="v">' +
      Math.max(0, order.ceiling - order.cost) + " pts</div></div>" +
      '<div class="fact"><div class="k">Orders left in leg</div><div class="v">' +
      (30 - shown.orderIndex - (snap.current ? 1 : 0)) + "</div></div>" +
      "</div>" +
      '<div class="winner-line ' + winnerCls + '">' + esc(winnerLine) + "</div></div>" +
      botCard(log, snap, "Y", finished) + "</div>" +
      '<div class="explanation">' + explanation + "</div>" +
      ladder(log, snap, step, playerKey) +
      scoreChart(log, step) +
      "</div>";
    player.label.textContent = "Order " + step + " / 60" +
      (step > 0 ? " · leg " + snap.leg : "");
    player.scrub.value = step;
    $("globalSeedPill").innerHTML = "seed <b>" + esc(log.seed) + "</b> · hash <b>" + esc(log.hash) + "</b>";
    player.view.querySelectorAll("[data-jump]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var parts = chip.getAttribute("data-jump").split(":");
        setStep(parts[0] === "arena" ? arena : replay, Number(parts[1]));
      });
    });
  }

  function setStep(player, step) {
    player.step = Math.max(0, Math.min(60, step));
    renderDuel(player, player === arena ? "arena" : "replay");
    if (player.step >= 60) stopPlay(player);
  }
  function stopPlay(player) {
    if (player.timer) { clearInterval(player.timer); player.timer = null; }
    var btn = player === arena ? $("arenaPlay") : $("replayPlay");
    btn.textContent = "▶ Play";
  }
  function togglePlay(player) {
    if (player.timer) { stopPlay(player); return; }
    if (player.step >= 60) setStep(player, 0);
    var speed = player === arena ? Number($("arenaSpeed").value) : 800;
    var btn = player === arena ? $("arenaPlay") : $("replayPlay");
    btn.textContent = "⏸ Pause";
    player.timer = setInterval(function () {
      if (player.step >= 60) { stopPlay(player); return; }
      setStep(player, player.step + 1);
    }, speed);
  }
  function wireTransport(player, prefix) {
    $(prefix + "Reset").addEventListener("click", function () { stopPlay(player); setStep(player, 0); });
    $(prefix + "Back").addEventListener("click", function () { stopPlay(player); setStep(player, player.step - 1); });
    $(prefix + "Fwd").addEventListener("click", function () { stopPlay(player); setStep(player, player.step + 1); });
    $(prefix + "End").addEventListener("click", function () { stopPlay(player); setStep(player, 60); });
    $(prefix + "Play").addEventListener("click", function () { togglePlay(player); });
    player.scrub.addEventListener("input", function () { stopPlay(player); setStep(player, Number(player.scrub.value)); });
  }

  /* ---------- leaderboard ---------- */
  function renderLeaderboard() {
    var baseSeed = $("leagueSeed").value.trim() || "league-1";
    var league = E.runLeaderboard(baseSeed);
    var medals = ["🥇", "🥈", "🥉", "4."];
    var rows = league.rows.map(function (r, i) {
      return '<tr class="' + (i === 0 ? "champion" : "") + '"><td><span class="rank">' + medals[i] +
        "</span> <b>" + esc(r.label) + "</b></td><td>" + r.played + "</td><td>" + r.wins +
        "</td><td>" + r.draws + "</td><td>" + r.losses + "</td><td><b>" + r.points +
        "</b></td><td>" + fmt(r.averageScore, 1) + "</td><td>" + r.scoreFor + "</td><td>" +
        r.scoreAgainst + "</td><td>" + (r.scoreDiff >= 0 ? "+" : "") + r.scoreDiff + "</td></tr>";
    }).join("");
    var duelCards = league.duels.map(function (log, i) {
      var winner = log.result === "draw" ? "Draw" :
        (log.result === "X" ? log.botX.label : log.botY.label) + " wins";
      return '<button class="duel-mini" data-duel="' + i + '"><div class="t">' +
        esc(log.botX.label) + " " + log.totals.X + " : " + log.totals.Y + " " + esc(log.botY.label) +
        '</div><div class="m">' + esc(winner) + " · seed " + esc(log.seed) + " · hash " + esc(log.hash) +
        " · click to replay</div></button>";
    }).join("");
    $("leagueView").innerHTML =
      '<div class="panel"><h2>League table · base seed “' + esc(baseSeed) + '”</h2>' +
      '<div class="scroll-x"><table><thead><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>' +
      "<th>League pts (3/1)</th><th>Avg score</th><th>Score for</th><th>Against</th><th>Diff</th></tr></thead>" +
      "<tbody>" + rows + "</tbody></table></div>" +
      '<div class="duel-list">' + duelCards + "</div></div>";
    $("leagueView").querySelectorAll("[data-duel]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var log = league.duels[Number(btn.getAttribute("data-duel"))];
        openReplay(log, 60);
        showScreen("replay");
      });
    });
  }

  /* ---------- version comparison ---------- */
  function fillVersionSelects() {
    var family = $("compareFamily").value;
    var versions = E.listBots().filter(function (b) { return b.family === family; });
    [["compareX", versions[0]], ["compareY", versions[1] || versions[0]]].forEach(function (pair) {
      var sel = $(pair[0]);
      sel.innerHTML = "";
      versions.forEach(function (b) {
        var opt = document.createElement("option");
        opt.value = b.id; opt.textContent = b.label;
        sel.appendChild(opt);
      });
      if (pair[1]) sel.value = pair[1].id;
    });
  }
  function summaryCard(title, sum, label) {
    return '<div class="bot-card"><div class="bot-name"><span>' + esc(label) + "</span>" +
      '<span class="seat-badge">' + esc(title) + "</span></div>" +
      '<div class="big-score">' + sum.scoreFor + ' <small>pts scored</small></div>' +
      '<div class="stat-row"><span>Record <b>' + sum.wins + "W · " + sum.draws + "D · " + sum.losses +
      'L</b></span><span>Conceded <b>' + sum.scoreAgainst + "</b></span>" +
      "<span>Avg <b>" + fmt(sum.scoreFor / sum.played, 1) + "</b></span></div></div>";
  }
  function renderCompare(showAll) {
    var family = $("compareFamily").value;
    var xId = $("compareX").value, yId = $("compareY").value;
    var baseSeed = $("compareSeed").value.trim() || "compare-1";
    var seedCount = Number($("compareSeedCount").value);
    var cmp = E.compareVersions(family, xId, yId, baseSeed, seedCount);
    var xLabel = E.getBot(xId).label, yLabel = E.getBot(yId).label;
    var delta = cmp.scoreDelta;
    var matchRows = cmp.matches.map(function (m) {
      return "<tr><td>" + esc(m.opponentLabel) + "</td><td>" + esc(m.seed) + "</td><td>" +
        m.logX.totals.X + " : " + m.logX.totals.Y + "</td><td>" +
        m.logY.totals.X + " : " + m.logY.totals.Y + '</td><td class="' +
        (m.delta > 0 ? "pos" : m.delta < 0 ? "neg" : "") + '">' +
        (m.delta > 0 ? "+" : "") + m.delta + "</td></tr>";
    }).join("");
    var limit = showAll ? cmp.changedOrders.length : Math.min(60, cmp.changedOrders.length);
    var changedRows = cmp.changedOrders.slice(0, limit).map(function (c) {
      function outcome(o, profit, bid) {
        if (!o) return "unfilled";
        return (o === "version" ? "won +" + profit : "opponent won") +
          " (bid " + (bid == null ? "pass" : bid) + ")";
      }
      return "<tr><td>" + esc(c.opponentLabel) + "</td><td>" + esc(c.seed) + "</td><td>Leg " +
        c.leg + " · #" + (c.orderIndex + 1) + "</td><td>" + c.size + " / ≤" + c.ceiling +
        "</td><td>" + esc(outcome(c.xOutcome, c.xProfit, c.xBid)) + "</td><td>" +
        esc(outcome(c.yOutcome, c.yProfit, c.yBid)) + "</td></tr>";
    }).join("");
    $("compareView").innerHTML =
      '<div class="summary-cards">' + summaryCard("Version X", cmp.summary.X, xLabel) +
      '<div class="delta-card"><div class="hint" style="margin:0">Score difference<br>Y − X over ' +
      cmp.summary.X.played + ' duels</div><div class="big ' + (delta > 0 ? "pos" : delta < 0 ? "neg" : "") +
      '">' + (delta > 0 ? "+" : "") + delta + '</div><div class="hint" style="margin:0">' +
      (delta > 0 ? yLabel + " scores more" : delta < 0 ? xLabel + " scores more" : "dead even") +
      " · " + cmp.changedOrders.length + " orders changed</div></div>" +
      summaryCard("Version Y", cmp.summary.Y, yLabel) + "</div>" +
      '<div class="panel"><h2>Same opponents, same seeds</h2>' +
      '<div class="scroll-x"><table><thead><tr><th>Opponent</th><th>Seed</th><th>' + esc(xLabel) +
      " duel</th><th>" + esc(yLabel) + ' duel</th><th>Δ version score</th></tr></thead><tbody>' +
      matchRows + "</tbody></table></div></div>" +
      '<div class="panel"><h2>Orders where the result changed (' + cmp.changedOrders.length + ")</h2>" +
      '<div class="scroll-x scroll-y"><table><thead><tr><th>Opponent</th><th>Seed</th><th>Order</th>' +
      "<th>Size / ceiling</th><th>" + esc(xLabel) + "</th><th>" + esc(yLabel) +
      "</th></tr></thead><tbody>" + changedRows + "</tbody></table></div>" +
      (cmp.changedOrders.length > limit
        ? '<div class="row"><button id="compareShowAll">Show all ' + cmp.changedOrders.length + " changed orders</button></div>"
        : "") +
      "</div>";
    var btn = $("compareShowAll");
    if (btn) btn.addEventListener("click", function () { renderCompare(true); });
  }

  /* ---------- developer ---------- */
  var INTERFACE_TEXT = [
    "// A bot is a function: visible state in, integer bid or null out.",
    "function bid(state) {",
    "  // state.seed            duel seed (string)",
    "  // state.leg             1 or 2 (seats swap in leg 2)",
    "  // state.seat            \"A\" (tie priority) or \"B\"",
    "  // state.orderIndex      0..29 within the leg",
    "  // state.ordersRemaining including the current order",
    "  // state.order           { index, size 1-5, ceiling 8-28, cost }",
    "  // state.ownCapacity     your remaining capacity this leg",
    "  // state.ownScore        your score this leg",
    "  // state.history         revealed steps of this leg so far",
    "  //                       (orders, both bids, validity, winner)",
    "  return null; // pass — or an integer bid with",
    "               // cost < bid <= ceiling and size <= ownCapacity",
    "}",
    "",
    "// In the engine, bots are factories so stateful bots can seed",
    "// themselves per duel/leg and stay deterministic:",
    "//   factory({ seed, leg, botId }) -> bid(state)",
    "// See game/engine.js (BOT_DEFS) and README.md for examples."
  ].join("\n");

  function registerCustom() {
    var name = $("customName").value.trim() || "MyBot";
    var code = $("customCode").value.trim();
    var status = $("customStatus");
    try {
      // Local-only evaluation of the user's own code, by design.
      var fn = new Function('"use strict"; return (' + code + ");")();
      if (typeof fn !== "function") throw new Error("Code must evaluate to a function.");
      // Smoke-test it once so syntax/runtime errors surface immediately.
      var probe = fn({ seed: "probe", leg: 1, seat: "A", orderIndex: 0, ordersRemaining: 30,
        order: { index: 0, size: 2, ceiling: 14, cost: 6 }, ownCapacity: 24, ownScore: 0, history: [] });
      if (probe !== null && probe !== undefined &&
          (typeof probe !== "number" || Math.floor(probe) !== probe)) {
        throw new Error("Bot must return an integer bid or null (probe returned " + JSON.stringify(probe) + ").");
      }
      var id = "custom-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      E.registerCustomBot(id, name, fn);
      refreshBotSelects();
      status.className = "status";
      status.textContent = "✅ Registered “" + name + "” — it now appears in the Arena and Replay bot lists.";
      return id;
    } catch (err) {
      status.className = "status err";
      status.textContent = "⚠ " + err.message;
      return null;
    }
  }

  function currentDuelJson() {
    return JSON.stringify(arena.log, null, 2);
  }
  function importLog(text) {
    var status = $("ioStatus");
    try {
      var log = JSON.parse(text);
      if (!log || log.format !== "botarena-duel/1" || !Array.isArray(log.legs) || log.legs.length !== 2) {
        throw new Error("Not a botarena-duel/1 log.");
      }
      var recomputed = E.hashLog(log);
      var hashNote = recomputed === log.hash
        ? "hash verified (" + log.hash + ")"
        : "⚠ stored hash " + log.hash + " ≠ recomputed " + recomputed + " — log may have been edited";
      openReplay(log, 0);
      showScreen("replay");
      status.className = "status";
      status.textContent = "✅ Imported duel " + log.botX.label + " vs " + log.botY.label +
        " (seed " + log.seed + "), " + hashNote + ".";
    } catch (err) {
      status.className = "status err";
      status.textContent = "⚠ Import failed: " + err.message;
    }
  }

  /* ---------- screens / wiring ---------- */
  function showScreen(name) {
    document.querySelectorAll(".tab").forEach(function (t) {
      t.classList.toggle("active", t.getAttribute("data-screen") === name);
    });
    document.querySelectorAll(".screen").forEach(function (s) {
      s.classList.toggle("active", s.id === "screen-" + name);
    });
  }
  function openReplay(log, step) {
    stopPlay(replay);
    replay.log = log;
    if (E.getBot(log.botX.id)) $("replayBotA").value = log.botX.id;
    if (E.getBot(log.botY.id)) $("replayBotB").value = log.botY.id;
    $("replaySeed").value = log.seed;
    setStep(replay, step == null ? 0 : step);
  }
  function newArenaDuel(step) {
    stopPlay(arena);
    arena.log = E.runDuel($("arenaSeed").value.trim() || "arena-2026",
      $("arenaBotA").value, $("arenaBotB").value);
    setStep(arena, step == null ? 0 : step);
  }

  function init() {
    fillBotSelect($("arenaBotA"), param("a", "taktik"));
    fillBotSelect($("arenaBotB"), param("b", "marge"));
    fillBotSelect($("replayBotA"), param("a", "taktik"));
    fillBotSelect($("replayBotB"), param("b", "marge"));
    $("arenaSeed").value = param("seed", "arena-2026");
    $("replaySeed").value = param("replaySeed", param("seed", "arena-2026"));
    $("leagueSeed").value = param("leagueSeed", "league-1");
    $("compareSeed").value = param("compareSeed", "compare-1");
    if (param("family")) $("compareFamily").value = param("family");
    $("interfaceCode").textContent = INTERFACE_TEXT;

    document.querySelectorAll(".tab").forEach(function (t) {
      t.addEventListener("click", function () { showScreen(t.getAttribute("data-screen")); });
    });
    wireTransport(arena, "arena");
    wireTransport(replay, "replay");
    $("arenaSpeed").addEventListener("change", function () {
      if (arena.timer) { stopPlay(arena); togglePlay(arena); }
    });
    $("arenaNew").addEventListener("click", function () { newArenaDuel(0); });
    $("arenaRandomSeed").addEventListener("click", function () {
      $("arenaSeed").value = "duel-" + Math.floor(Math.random() * 100000);
      newArenaDuel(0);
    });
    ["arenaBotA", "arenaBotB"].forEach(function (id) {
      $(id).addEventListener("change", function () { newArenaDuel(arena.step); });
    });
    $("arenaSeed").addEventListener("change", function () { newArenaDuel(0); });
    $("replayLoad").addEventListener("click", function () {
      openReplay(E.runDuel($("replaySeed").value.trim() || "arena-2026",
        $("replayBotA").value, $("replayBotB").value), 0);
    });
    $("leagueRun").addEventListener("click", renderLeaderboard);
    $("compareFamily").addEventListener("change", function () { fillVersionSelects(); renderCompare(false); });
    $("compareRun").addEventListener("click", function () { renderCompare(false); });
    $("customRegister").addEventListener("click", registerCustom);
    $("customTest").addEventListener("click", function () {
      var id = registerCustom();
      if (!id) return;
      $("arenaBotA").value = id;
      $("arenaBotB").value = "taktik";
      newArenaDuel(0);
      showScreen("arena");
    });
    $("exportLog").addEventListener("click", function () {
      var blob = new Blob([currentDuelJson()], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "botarena-" + arena.log.seed + "-" + arena.log.hash + ".json";
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      $("ioStatus").className = "status";
      $("ioStatus").textContent = "✅ Exported duel log (seed " + arena.log.seed + ", hash " + arena.log.hash + ").";
    });
    $("copyLog").addEventListener("click", function () {
      var done = function () {
        $("ioStatus").className = "status";
        $("ioStatus").textContent = "✅ Duel JSON copied to clipboard.";
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(currentDuelJson()).then(done, function () {
          $("importText").value = currentDuelJson(); done();
        });
      } else { $("importText").value = currentDuelJson(); done(); }
    });
    $("importTextBtn").addEventListener("click", function () { importLog($("importText").value); });
    $("importFile").addEventListener("change", function () {
      var file = $("importFile").files[0];
      if (!file) return;
      file.text().then(importLog);
    });

    fillVersionSelects();
    if (param("x")) $("compareX").value = param("x");
    if (param("y")) $("compareY").value = param("y");

    var screen = param("screen", "arena");
    var step = Math.max(0, Math.min(60, Number(param("step", "0")) || 0));
    newArenaDuel(screen === "arena" ? step : 0);
    openReplay(E.runDuel($("replaySeed").value, $("replayBotA").value, $("replayBotB").value),
      screen === "replay" ? step : 0);
    renderLeaderboard();
    renderCompare(false);
    if (["arena", "replay", "leaderboard", "compare", "developer"].indexOf(screen) >= 0) {
      showScreen(screen);
    }
    if (param("autoplay") === "1") togglePlay(screen === "replay" ? replay : arena);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
