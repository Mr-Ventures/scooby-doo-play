"""Build a test track: single spoken words (macOS `say`) at known start times over a music bed.
Usage: make_truth.py <out-dir> <music-file> <music-start> <music-gain-db>
Writes track.m4a and truth.txt (start time and word per line)."""
import random, subprocess, sys
from pathlib import Path
out, music, mstart, gain = Path(sys.argv[1]), sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
out.mkdir(parents=True, exist_ok=True)
WORDS = ("mystery machine rolling down the road tonight with every friend we know looking for clues "
         "inside the haunted mansion near the misty lake shaggy wants a giant sandwich velma finds her "
         "glasses fred sets a clever trap daphne opens the secret door").split()
random.seed(int(__import__("os").environ.get("SEED", "7")))
t, truth, inputs, chains = 1.0, [], [], []
for i, w in enumerate(WORDS):
    aiff, wav = out / f"w{i}.aiff", out / f"w{i}.wav"
    subprocess.run(["say", "-v", __import__("os").environ.get("VOICE", "Samantha"), "-r", __import__("os").environ.get("RATE", "170"), "-o", aiff, w], check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", aiff, "-af",
                    "silenceremove=start_periods=1:start_threshold=-50dB,aresample=48000", "-ac", "1", wav], check=True)
    d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav],
                             capture_output=True, text=True).stdout)
    truth.append((t, t + d, w))
    inputs += ["-i", wav]
    chains.append(f"[{i + 1}:a]adelay={int(t * 1000)}:all=1[d{i}]")
    t += d + 0.08 + random.random() * (0.9 if i % 6 == 5 else 0.3)
length = t + 1
graph = ";".join(chains) + f";[0:a]atrim={mstart}:{mstart + length},asetpts=PTS-STARTPTS,aresample=48000,volume={gain}dB[m];" \
    + "[m]" + "".join(f"[d{i}]" for i in range(len(WORDS))) + f"amix=inputs={len(WORDS) + 1}:normalize=0:duration=first[a]"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", music, *inputs, "-filter_complex", graph, "-map", "[a]",
                "-ac", "2", "-c:a", "aac", out / "track.m4a"], check=True)
(out / "truth.txt").write_text("".join(f"{a:.3f} {b:.3f} {w}\n" for a, b, w in truth))
print(f"{len(WORDS)} words over {length:.1f}s")
