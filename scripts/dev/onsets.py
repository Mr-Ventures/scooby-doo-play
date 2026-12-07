"""List sharp transients (hits) in an audio file, to tell knocks from swells or drones.

Usage: python3 -I onsets.py <media-file> [length_seconds]

Prints each onset time and its jump in dB within 10 ms frames. Knocks show as a few large
jumps (more than about 15 dB) a few hundred ms apart; a swell shows no large jumps.
"""

import array
import math
import subprocess
import sys

path = sys.argv[1]
length = sys.argv[2] if len(sys.argv) > 2 else "12"
RATE, HOP = 8000, 80

raw = subprocess.run(
    ["ffmpeg", "-v", "error", "-t", length, "-i", path, "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
    check=True, capture_output=True,
).stdout
s = array.array("h", raw)
db = []
for i in range(0, len(s) - HOP, HOP):
    rms = math.sqrt(sum(v * v for v in s[i:i + HOP]) / HOP) or 1
    db.append(20 * math.log10(rms / 32768))

hits = []
for i in range(3, len(db)):
    jump = db[i] - min(db[i - 3:i])
    if jump > 15 and db[i] > -40 and (not hits or i - hits[-1][0] > 8):
        hits.append((i, jump, db[i]))
print(f"{path.rsplit('/', 1)[-1]}: {len(hits)} hits: " +
      " ".join(f"{i / 100:.2f}s(+{j:.0f}dB,{lvl:.0f})" for i, j, lvl in hits[:14]))
