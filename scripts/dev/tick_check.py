"""Detect a steady ticking pulse (like a clock) in an audio file.

Usage: python3 -I tick_check.py <media-file> [start_seconds] [length_seconds]

Decodes the audio to mono, keeps only the high frequencies where clock ticks live, builds an
onset envelope at 10 ms resolution, and autocorrelates it over lags of 0.4 to 2.1 s.
Prints the strongest lag and its normalized score: a score above about 0.25 means a regular pulse.
"""

import array
import subprocess
import sys

path = sys.argv[1]
start = sys.argv[2] if len(sys.argv) > 2 else "0"
length = sys.argv[3] if len(sys.argv) > 3 else "60"
RATE, HOP = 8000, 80  # 10 ms frames

raw = subprocess.run(
    ["ffmpeg", "-v", "error", "-ss", start, "-t", length, "-i", path, "-ac", "1", "-ar", str(RATE),
     "-af", "highpass=f=2500,highpass=f=2500", "-f", "s16le", "-"],
    check=True, capture_output=True,
).stdout
samples = array.array("h", raw)

energy = []
for i in range(0, len(samples) - HOP, HOP):
    frame = samples[i:i + HOP]
    energy.append(sum(abs(s) for s in frame) / HOP)

onset = [max(0.0, energy[i] - energy[i - 1]) for i in range(1, len(energy))]
mean = sum(onset) / len(onset)
x = [v - mean for v in onset]
var = sum(v * v for v in x) or 1.0

best_lag, best = 0, -1.0
for lag in range(40, 211):
    score = sum(x[i] * x[i + lag] for i in range(len(x) - lag)) / var
    if score > best:
        best_lag, best = lag, score

print(f"{path.rsplit('/', 1)[-1]}: strongest pulse every {best_lag / 100:.2f}s, score {best:.2f}")
