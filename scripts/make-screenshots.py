#!/usr/bin/env python3
"""Render the four BotArena screenshots from real engine data.

Preferred method is a real headless Chrome capture of game/index.html
(see README). This fallback exists for environments without a usable
browser: it runs the shipped engine in Node, then draws the four
screens with PIL using the app's own layout/colours and the exact
computed duel data (seed + log hash included). It does not invent
results — every number comes from game/engine.js.
"""
import json
import subprocess
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "screenshots"
W, H = 1600, 1050
BG, PANEL, PANEL2, LINE = (11, 16, 32), (21, 29, 56), (26, 36, 71), (42, 55, 102)
TEXT, MUTED, FAINT = (232, 236, 248), (154, 167, 199), (107, 122, 163)
CYAN, AMBER, GOOD, BAD, ACCENT = (34, 211, 238), (251, 191, 36), (52, 211, 153), (248, 113, 113), (129, 140, 248)
FDIR = "/usr/share/fonts/truetype/dejavu/"


def font(size, bold=False, mono=False):
    name = ("DejaVuSansMono-Bold.ttf" if bold else "DejaVuSansMono.ttf") if mono else \
           ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")
    return ImageFont.truetype(FDIR + name, size)


def data():
    js = """
const E = require('./game/engine.js');
function snap(log, step){
  const steps = log.legs[0].steps.concat(log.legs[1].steps);
  const cur = steps[step-1];
  let tx=0, ty=0, wx=0, wy=0;
  for(let i=0;i<step;i++){const s=steps[i];
    if(s.winnerId===log.botX.id){tx+=s.profit;wx++;}
    if(s.winnerId===log.botY.id){ty+=s.profit;wy++;}}
  const xSeat = cur.leg===1?'A':'B', ySeat = cur.leg===1?'B':'A';
  return {log, step, cur, totals:{X:tx,Y:ty}, wins:{X:wx,Y:wy},
    legScore:{X:cur.scoreAfter[xSeat],Y:cur.scoreAfter[ySeat]},
    capacity:{X:cur.capacityAfter[xSeat],Y:cur.capacityAfter[ySeat]}};
}
const duel = E.runDuel('arena-2026','taktik','marge');
const league = E.runLeaderboard('league-1');
const cmp = E.compareVersions('taktik','taktik','taktik-v2','compare-1',5);
console.log(JSON.stringify({
  arena: snap(duel,14), replay: snap(duel,44),
  league:{baseSeed:league.baseSeed, rows:league.rows,
    duels:league.duels.map(d=>({x:d.botX.label,y:d.botY.label,tx:d.totals.X,ty:d.totals.Y,seed:d.seed,hash:d.hash}))},
  compare:{summary:cmp.summary, scoreDelta:cmp.scoreDelta, changed:cmp.changedOrders.length,
    matches:cmp.matches.map(m=>({opp:m.opponentLabel,seed:m.seed,x:m.logX.totals,y:m.logY.totals,delta:m.delta})),
    changedOrders:cmp.changedOrders.slice(0,8)}
}));
"""
    out = subprocess.run(["node", "-e", js], cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def canvas(title, active_tab, pill=None):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    for i in range(H):  # subtle vertical gradient
        t = i / H
        d.line([(0, i), (W, i)], fill=(int(17 - 6 * t), int(24 - 8 * t), int(48 - 16 * t)))
    d.rounded_rectangle([40, 34, 104, 98], 16, fill=(30, 58, 138), outline=LINE, width=2)
    d.text((58, 46), "BA", font=font(30, True), fill=CYAN)
    d.text((122, 36), "Bot", font=font(40, True), fill=TEXT)
    d.text((198, 36), "Arena", font=font(40, True), fill=CYAN)
    d.text((124, 84), "Replayable delivery-order duels  ·  30 orders x 2 legs  ·  seats swapped",
           font=font(19), fill=MUTED)
    if pill:
        tw = d.textlength(pill, font=font(21, mono=True))
        d.rounded_rectangle([W - 40 - tw - 36, 42, W - 40, 92], 25, fill=PANEL, outline=LINE, width=2)
        d.text((W - 40 - tw - 18, 55), pill, font=font(21, mono=True), fill=TEXT)
    tabs = ["Arena", "Replay", "Leaderboard", "Version comparison", "Developer"]
    x = 40
    for t in tabs:
        tw = d.textlength(t, font=font(20, True)) + 44
        active = t == active_tab
        d.rounded_rectangle([x, 122, x + tw, 172], 25,
                            fill=(55, 48, 163) if active else PANEL, outline=LINE, width=2)
        d.text((x + 22, 134), t, font=font(20, True), fill=(255, 255, 255) if active else MUTED)
        x += tw + 12
    d.text((40, H - 38), title, font=font(17), fill=FAINT)
    return img, d


def panel(d, box, fill=PANEL):
    d.rounded_rectangle(box, 16, fill=fill, outline=LINE, width=2)


def wrap(d, text, f, width):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if d.textlength(trial, font=f) <= width:
            cur = trial
        else:
            lines.append(cur); cur = w
    if cur:
        lines.append(cur)
    return lines


def bot_card(d, box, label, tag, side, snap):
    color = CYAN if side == "X" else AMBER
    panel(d, box)
    d.rounded_rectangle(box, 16, outline=color, width=3)
    x, y = box[0] + 24, box[1] + 20
    d.text((x, y), label, font=font(30, True), fill=color)
    leg = snap["cur"]["leg"]
    seat = "A" if (side == "X") == (leg == 1) else "B"
    badge = f"SEAT {seat}" + (" · TIE PRIORITY" if seat == "A" else "")
    bw = d.textlength(badge, font=font(15, True)) + 24
    d.rounded_rectangle([box[2] - 24 - bw, y + 2, box[2] - 24, y + 34], 16, fill=MUTED)
    d.text((box[2] - 24 - bw + 12, y + 8), badge, font=font(15, True), fill=BG)
    for i, line in enumerate(wrap(d, tag, font(18), box[2] - box[0] - 48)[:2]):
        d.text((x, y + 48 + i * 24), line, font=font(18), fill=MUTED)
    d.text((x, y + 104), str(snap["totals"][side]), font=font(58, True), fill=TEXT)
    tw = d.textlength(str(snap["totals"][side]), font=font(58, True))
    d.text((x + tw + 12, y + 136), "total pts", font=font(19), fill=MUTED)
    d.text((x, y + 178), f"Leg {leg} score {snap['legScore'][side]}    Orders won {snap['wins'][side]}",
           font=font(19), fill=MUTED)
    cap = snap["capacity"][side]
    d.text((x, y + 214), f"Capacity left (leg {leg})", font=font(17, True), fill=MUTED)
    d.text((box[2] - 90, y + 214), f"{cap} / 24", font=font(17, True), fill=TEXT)
    d.rounded_rectangle([x, y + 242, box[2] - 24, y + 260], 9, fill=(13, 20, 48), outline=LINE)
    d.rounded_rectangle([x, y + 242, x + (box[2] - 24 - x) * cap / 24, y + 260], 9, fill=color)
    # bid chip
    s = snap["cur"]
    bid = s["bids"][seat]; valid = s["validity"][seat]
    win = s["winnerSeat"] == seat
    chip = [x, y + 282, box[2] - 24, y + 392]
    d.rounded_rectangle(chip, 12, fill=(16, 42, 38) if win else (13, 20, 48),
                        outline=GOOD if win else LINE, width=2)
    d.text(((chip[0] + chip[2]) / 2, chip[1] + 12), f"SEAT {seat} BID", font=font(15, True),
           fill=FAINT, anchor="ma")
    value = "PASS" if valid["reason"] == "pass" else str(bid)
    d.text(((chip[0] + chip[2]) / 2, chip[1] + 36), value, font=font(42, True),
           fill=GOOD if win else (BAD if not valid["valid"] and valid["reason"] != "pass" else TEXT), anchor="ma")
    note = (f"wins · profit +{s['profit']} · -{s['order']['size']} capacity" if win else
            "sat this order out" if valid["reason"] == "pass" else
            f"invalid: {valid['reason'].replace('-', ' ')}" if not valid["valid"] else "valid, but not the lowest")
    d.text(((chip[0] + chip[2]) / 2, chip[1] + 88), note, font=font(17), fill=MUTED, anchor="ma")


def duel_screen(snap, screen, filename):
    log, cur = snap["log"], snap["cur"]
    pill = f"seed {log['seed']}  ·  hash {log['hash']}"
    img, d = canvas(f"BotArena — {screen} screen  ·  seed {log['seed']}  ·  log hash {log['hash']}",
                    screen, pill)
    # controls bar
    panel(d, [40, 192, W - 40, 262])
    ctrl = (f"Bot X: {log['botX']['label']}    vs    Bot Y: {log['botY']['label']}    "
            f"Seed: {log['seed']}        Order {snap['step']} / 60 · leg {cur['leg']}")
    d.text((64, 212), ctrl, font=font(22, True), fill=TEXT)
    y = 282
    bot_card(d, [40, y, 540, y + 430], log["botX"]["label"],
             "Adaptive — learns opponent margins, undercuts, paces capacity.", "X", snap)
    bot_card(d, [1060, y, 1560, y + 430], log["botY"]["label"],
             "Margin hunter — demands a healthy margin per unit or passes.", "Y", snap)
    # order card
    panel(d, [560, y, 1040, y + 430], fill=(24, 34, 72))
    d.rounded_rectangle([560, y, 1040, y + 430], 16, outline=ACCENT, width=3)
    cx = 800
    d.text((cx, y + 22), f"LEG {cur['leg']} · ORDER {cur['orderIndex'] + 1} OF 30",
           font=font(18, True), fill=ACCENT, anchor="ma")
    d.text((cx, y + 54), f"{cur['order']['size']} capacity", font=font(52, True), fill=TEXT, anchor="ma")
    d.text((cx, y + 128), "■ " * cur["order"]["size"], font=font(30), fill=AMBER, anchor="ma")
    facts = [("CEILING", f"{cur['order']['ceiling']} pts"), ("COST (3/UNIT)", f"{cur['order']['cost']} pts"),
             ("MAX PROFIT", f"{max(0, cur['order']['ceiling'] - cur['order']['cost'])} pts"),
             ("ORDERS LEFT", str(29 - cur["orderIndex"]))]
    for i, (k, v) in enumerate(facts):
        fx = 584 + (i % 2) * 220; fy = y + 182 + (i // 2) * 86
        d.rounded_rectangle([fx, fy, fx + 204, fy + 74], 10, fill=(13, 20, 48), outline=LINE)
        d.text((fx + 102, fy + 8), k, font=font(14, True), fill=FAINT, anchor="ma")
        d.text((fx + 102, fy + 30), v, font=font(26, True), fill=TEXT, anchor="ma")
    if cur["winnerId"]:
        wlabel = log["botX"]["label"] if cur["winnerId"] == log["botX"]["id"] else log["botY"]["label"]
        wcolor = CYAN if cur["winnerId"] == log["botX"]["id"] else AMBER
        line = f"{wlabel} wins for {cur['winningBid']} (+{cur['profit']} pts)"
    else:
        line, wcolor = "Order unfilled — no valid bid", MUTED
    d.text((cx, y + 372), line, font=font(23, True), fill=wcolor, anchor="ma")
    # explanation
    ey = y + 450
    panel(d, [40, ey, W - 40, ey + 92])
    d.rectangle([40, ey, 46, ey + 92], fill=ACCENT)
    lines = wrap(d, "Why: " + cur["explanation"], font(20), W - 140)
    for i, line in enumerate(lines[:3]):
        d.text((66, ey + 14 + i * 27), line, font=font(20), fill=(219, 228, 255))
    # ladders
    ly = ey + 112
    for leg in (0, 1):
        lx = 40 + leg * 780
        panel(d, [lx, ly, lx + 740, ly + 132])
        seat_label = log["botX"]["label"] if leg == 0 else log["botY"]["label"]
        d.text((lx + 20, ly + 12), f"LEG {leg + 1} — {seat_label} in Seat A" +
               (" (seats swapped)" if leg else ""), font=font(16, True), fill=MUTED)
        for i, s in enumerate(log["legs"][leg]["steps"]):
            gx = lx + 20 + (i % 15) * 47; gy = ly + 44 + (i // 15) * 42
            revealed = leg * 30 + i < snap["step"]
            if revealed and s["winnerId"] == log["botX"]["id"]:
                fill, tc = (14, 52, 64), CYAN
            elif revealed and s["winnerId"] == log["botY"]["id"]:
                fill, tc = (64, 48, 12), AMBER
            else:
                fill, tc = (13, 20, 48), FAINT
            outline = (255, 255, 255) if leg * 30 + i == snap["step"] - 1 else LINE
            d.rounded_rectangle([gx, gy, gx + 40, gy + 36], 8, fill=fill, outline=outline,
                                width=3 if outline == (255, 255, 255) else 1)
            d.text((gx + 20, gy + 5), str(s["order"]["size"]), font=font(19, True), fill=tc, anchor="ma")
    img.save(OUT / filename)
    print(filename, log["seed"], log["hash"], "step", snap["step"])


def leaderboard_screen(league):
    img, d = canvas("BotArena — Leaderboard screen  ·  round-robin, 12 duels, league points 3/1",
                    "Leaderboard", f"base seed {league['baseSeed']}")
    panel(d, [40, 192, W - 40, 262])
    d.text((64, 212), f"League base seed: {league['baseSeed']}      Run round-robin",
           font=font(22, True), fill=TEXT)
    panel(d, [40, 282, W - 40, 600])
    d.text((64, 300), f"League table · base seed “{league['baseSeed']}”", font=font(27, True), fill=TEXT)
    cols = [("Bot", 64), ("Played", 560), ("W", 700), ("D", 780), ("L", 860),
            ("League pts", 950), ("Avg score", 1140), ("For", 1300), ("Against", 1400), ("Diff", 1500)]
    for name, x in cols:
        d.text((x, 352), name.upper(), font=font(16, True), fill=MUTED, anchor="ma" if x > 64 else "la")
    medals = ["1.", "2.", "3.", "4."]
    for i, r in enumerate(league["rows"]):
        ry = 392 + i * 50
        if i == 0:
            d.rounded_rectangle([56, ry - 6, W - 56, ry + 40], 10, fill=(18, 52, 44))
        vals = [f"{medals[i]}  {r['label']}", r["played"], r["wins"], r["draws"], r["losses"],
                r["points"], f"{r['averageScore']:.1f}", r["scoreFor"], r["scoreAgainst"],
                f"{r['scoreDiff']:+d}"]
        for (name, x), v in zip(cols, vals):
            d.text((x, ry), str(v), font=font(22, i == 0), fill=TEXT, anchor="ma" if x > 64 else "la")
        d.line([(64, ry + 42), (W - 64, ry + 42)], fill=LINE)
    # duel cards
    for i, duel in enumerate(league["duels"]):
        cx = 40 + (i % 3) * 520; cy = 624 + (i // 3) * 92
        panel(d, [cx, cy, cx + 500, cy + 80])
        d.text((cx + 20, cy + 12), f"{duel['x']} {duel['tx']} : {duel['ty']} {duel['y']}",
               font=font(21, True), fill=TEXT)
        d.text((cx + 20, cy + 46), f"seed {duel['seed']} · hash {duel['hash']}",
               font=font(16, mono=True), fill=MUTED)
    img.save(OUT / "03-leaderboard.png")
    print("03-leaderboard.png", league["baseSeed"])


def compare_screen(cmp):
    img, d = canvas("BotArena — Version comparison screen  ·  same opponents, same seeds",
                    "Version comparison", "base seed compare-1")
    panel(d, [40, 192, W - 40, 262])
    d.text((64, 212), "Family: Taktik    Version X: Taktik v1  ->  Version Y: Taktik v2    Base seed: compare-1",
           font=font(22, True), fill=TEXT)
    for i, (key, label) in enumerate([("X", "Taktik v1"), ("Y", "Taktik v2")]):
        s = cmp["summary"][key]
        bx = 40 if i == 0 else 1060
        panel(d, [bx, 282, bx + 500, 462])
        d.rounded_rectangle([bx, 282, bx + 500, 462], 16, outline=CYAN if i == 0 else AMBER, width=3)
        d.text((bx + 24, 302), label, font=font(30, True), fill=CYAN if i == 0 else AMBER)
        d.text((bx + 24, 348), str(s["scoreFor"]), font=font(54, True), fill=TEXT)
        tw = d.textlength(str(s["scoreFor"]), font=font(54, True))
        d.text((bx + 36 + tw, 380), "pts scored", font=font(19), fill=MUTED)
        d.text((bx + 24, 420), f"{s['wins']}W · {s['draws']}D · {s['losses']}L    conceded {s['scoreAgainst']}",
               font=font(20), fill=MUTED)
    panel(d, [560, 282, 1040, 462])
    d.text((800, 300), "Score difference Y - X", font=font(19), fill=MUTED, anchor="ma")
    d.text((800, 330), f"{cmp['scoreDelta']:+d}", font=font(64, True),
           fill=GOOD if cmp["scoreDelta"] > 0 else BAD, anchor="ma")
    d.text((800, 412), f"over 15 duels · {cmp['changed']} orders changed",
           font=font(19), fill=MUTED, anchor="ma")
    # matches table (first 9) + changed orders
    panel(d, [40, 482, 790, 992])
    d.text((64, 500), "Same opponents, same seeds", font=font(24, True), fill=TEXT)
    for i, m in enumerate(cmp["matches"][:9]):
        ry = 548 + i * 48
        d.text((64, ry), m["opp"], font=font(19), fill=TEXT)
        d.text((300, ry), m["seed"], font=font(17, mono=True), fill=MUTED)
        d.text((520, ry), f"{m['x']['X']}:{m['x']['Y']} -> {m['y']['X']}:{m['y']['Y']}",
               font=font(19), fill=TEXT)
        d.text((760, ry), f"{m['delta']:+d}", font=font(19, True),
               fill=GOOD if m["delta"] > 0 else BAD if m["delta"] < 0 else MUTED, anchor="ra")
    panel(d, [810, 482, 1560, 992])
    d.text((834, 500), f"Orders where the result changed ({cmp['changed']})", font=font(24, True), fill=TEXT)
    for i, c in enumerate(cmp["changedOrders"]):
        ry = 548 + i * 54
        def outcome(o, p):
            return "unfilled" if not o else (f"won +{p}" if o == "version" else "opp won")
        d.text((834, ry), f"{c['opponentLabel']} · {c['seed']}", font=font(18), fill=TEXT)
        d.text((834, ry + 26), f"Leg {c['leg']} #{c['orderIndex'] + 1} · size {c['size']} / ceiling {c['ceiling']}"
               f" · v1 {outcome(c['xOutcome'], c['xProfit'])} -> v2 {outcome(c['yOutcome'], c['yProfit'])}",
               font=font(17), fill=MUTED)
    img.save(OUT / "04-version-comparison.png")
    print("04-version-comparison.png delta", cmp["scoreDelta"], "changed", cmp["changed"])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    d = data()
    duel_screen(d["arena"], "Arena", "01-arena-live-duel.png")
    duel_screen(d["replay"], "Replay", "02-replay.png")
    leaderboard_screen(d["league"])
    compare_screen(d["compare"])


if __name__ == "__main__":
    main()
