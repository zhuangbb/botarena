#!/usr/bin/env python3
"""Regenerate main.ts embedding the exact shipped files (base64).

Run after changing anything under game/, screenshots/ or dossier.json:
    python3 scripts/build-main.py
"""
import base64
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [
    "game/index.html", "game/style.css", "game/engine.js", "game/app.js",
    "screenshots/01-arena-live-duel.png", "screenshots/02-replay.png",
    "screenshots/03-leaderboard.png", "screenshots/04-version-comparison.png",
    "dossier.json",
]

HEADER = '''/**
 * BotArena — Node 22 entry point.
 *
 * Writes the submission output to /output:
 *   /output/game/          static browser app (open game/index.html)
 *   /output/screenshots/   four screen captures (PNG)
 *   /output/dossier.json   title, description, how to run, features
 *
 * The files are embedded (base64) so this entry point is self-contained;
 * they are byte-identical to the sources in this repository. Regenerate
 * after changing game/, screenshots/ or dossier.json:
 *   python3 scripts/build-main.py
 *
 * Usage:  node main.ts
 *         OUTPUT_DIR=/tmp/out node main.ts   (local testing override)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const FILES: Record<string, string> = {
'''

FOOTER = '''};

const outputDir: string = process.env.OUTPUT_DIR ?? process.argv[2] ?? "/output";

for (const [relativePath, base64] of Object.entries(FILES)) {
  const destination: string = join(outputDir, relativePath);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, Buffer.from(base64, "base64"));
  console.log(`wrote ${destination}`);
}
console.log(`BotArena output ready in ${outputDir} — open game/index.html in Chrome.`);
'''


def main():
    chunks = [HEADER]
    for rel in FILES:
        raw = (ROOT / rel).read_bytes()
        b64 = base64.b64encode(raw).decode()
        wrapped = "\n".join(textwrap.wrap(b64, 100))
        chunks.append(f'  "{rel}":\n    "{wrapped.replace(chr(10), chr(34) + " +" + chr(10) + chr(32)*4 + chr(34))}",\n')
    chunks.append(FOOTER)
    (ROOT / "main.ts").write_text("".join(chunks))
    print("main.ts written,", (ROOT / "main.ts").stat().st_size, "bytes,",
          len(FILES), "files embedded")


if __name__ == "__main__":
    main()
