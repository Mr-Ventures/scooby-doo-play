#!/usr/bin/env python3
"""Time each word of a song's karaoke file to the singing in its recording.

A downloaded LRC file times whole lines. This script runs whisper.cpp (local speech recognition,
nothing leaves the machine) on the sound's built audio with one timestamp per word, matches the
recognized words to the lyric words line by line, and rewrites the file as enhanced LRC, where
every word carries its own time: [mm:ss.xx]<mm:ss.xx>word <mm:ss.xx>word ... A word followed
by a pause also gets an end time right after it (<start>word<end>), so the fill stops with the
singing instead of creeping through the pause.

A line the first pass mostly missed is recognized again on its own short clip, with its own
words as the prompt. Words whisper still didn't recognize get times spread between their
recognized neighbours. Run it on a freshly downloaded file (build_media.py --force <id>), since
it starts from the file's line times. Lines
outside the sound's cue (Thriller is cut from the middle of the song) keep their line times.
Accuracy, measured on test tracks of spoken words at known times over the site's music beds:
word starts land within 0.08 s on average, and 80% within -0.08 to +0.16 s. Words heard
from competing vocals can land far off, so matches only count inside their own line's time.
The script prints only counts, never the lyrics.

Usage (from family-play/scooby-doo/):
  python3 scripts/align_lyrics.py whats-new-scooby-doo thriller

Needs whisper.cpp (brew install whisper-cpp) and a model file, by default
~/.cache/whisper-cpp/ggml-large-v3-turbo.bin (from huggingface.co/ggerganov/whisper.cpp), or
set WHISPER_MODEL to another ggml model.
"""

import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODEL = Path(os.environ.get("WHISPER_MODEL", Path.home() / ".cache/whisper-cpp/ggml-large-v3-turbo.bin"))
STAMP = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")


def norm(word):
    return re.sub(r"[^a-z0-9']", "", word.lower().replace("’", "'")).strip("'")


def fmt(t):
    m = int(t // 60)
    return f"{m:02d}:{t - m * 60:05.2f}"


def read_lines(path):
    """[(time, [words])] from an LRC file, dropping any existing word tags."""
    lines = []
    for row in path.read_text().splitlines():
        times = [int(m) * 60 + float(s) for m, s in STAMP.findall(row)]
        text = re.sub(r"<[^>]*>", "", STAMP.sub("", row)).split()
        lines += [(t, text) for t in times]
    return sorted(lines, key=lambda line: line[0])


# Tuning: ALIGN_FILTER (ffmpeg audio filter before recognition) and ALIGN_ARGS (extra
# whisper-cli arguments).
FILTER = os.environ.get("ALIGN_FILTER", "highpass=f=150,lowpass=f=6000")  # trims bass and cymbals off the voice
EXTRA = os.environ.get("ALIGN_ARGS", "-bs 8 -bo 8").split()  # wider beam search
# whisper's DTW time for a word comes about 0.25 s after the word starts: measured on test
# tracks of spoken words at known times over the site's music beds (median +0.25 s, 80% of
# words between +0.17 and +0.41 s). Word starts are moved earlier by this much.
DTW_LAG = float(os.environ.get("ALIGN_DTW_LAG", "0.25"))


def recognize(audio, prompt, start=0.0, length=None):
    """Words [(start, end, word)] in seconds heard by whisper.cpp in audio[start:start+length].

    Times come from whisper's DTW token alignment (--dtw, which needs flash attention off). The
    plain segment timestamps can be off by seconds in music. DTW times run a steady DTW_LAG
    late, which is subtracted from each word's start.
    """
    cut = ["-ss", f"{start:.3f}"] + (["-t", f"{length:.3f}"] if length else [])
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "in.wav"
        subprocess.run(["ffmpeg", "-v", "error", *cut, "-i", audio, *(["-af", FILTER] if FILTER else []),
                        "-ac", "1", "-ar", "16000", wav], check=True)
        subprocess.run(
            ["whisper-cli", "-m", MODEL, "-f", wav, "-l", "en", "-ojf", "-of", Path(tmp) / "out",
             "--prompt", prompt, "-np", "--dtw", "large.v3.turbo", "-nfa", *EXTRA],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        data = json.loads((Path(tmp) / "out.json").read_text())
    # Tokens are word pieces; a token that starts with a space begins a new word.
    words = []
    for seg in data.get("transcription", []):
        for tok in seg.get("tokens", []):
            text, t = tok["text"], tok.get("t_dtw", -1)
            if text.startswith("[") or t < 0:
                continue
            t = start + t / 100
            if text.startswith(" ") or not words:
                words.append([t, t, text])
            else:
                words[-1][1], words[-1][2] = t, words[-1][2] + text
    result = []
    for k, (a, b, w) in enumerate(words):
        nxt = words[k + 1][0] if k + 1 < len(words) else b + 1
        end = min(nxt, b + 0.25)  # the last piece's time plus a short sung tail
        if norm(w):
            result.append((a - DTW_LAG, max(end, a + 0.1), norm(w)))
    return result


def match_line(mine, near):
    """{word index: (start, end)} for a line's words found, in order, among the heard words."""
    matcher = difflib.SequenceMatcher(None, mine, [w for *_, w in near], autojunk=False)
    found = {block.a + n: near[block.b + n][:2]
             for block in matcher.get_matching_blocks() for n in range(block.size)}
    # A match that goes back in time (a common word heard somewhere else) is dropped.
    kept, last = {}, float("-inf")
    for k in sorted(found):
        if found[k][0] > last:
            kept[k], last = found[k], found[k][0]
    return kept


def align(sid):
    spec = json.loads((ROOT / "scenes.json").read_text())["sounds"][sid]
    lrc = ROOT / spec["lyrics"]["file"]
    audio = ROOT / spec["file"]
    offset = spec["lyrics"].get("offset", 0)  # song time = audio time + offset
    length = float(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", audio],
        check=True, capture_output=True, text=True).stdout)
    lines = read_lines(lrc)

    # Lines sung inside the audio; the others are written back unchanged.
    inside = [i for i, (t, words) in enumerate(lines) if words and offset - 0.5 <= t < offset + length]
    total_words = sum(len(lines[i][1]) for i in inside)
    prompt = " ".join(" ".join(lines[i][1]) for i in inside)[:800]  # helps whisper spell the words
    heard = [(a + offset, b + offset, w) for a, b, w in recognize(audio, prompt)]

    # Match each line's words to the words heard during that line. A line
    # the whole-song pass mostly missed is listened to again on its own, with just its words as
    # the prompt; the better of the two matches is kept.
    times = {}
    relistened = 0
    for i in inside:
        line_start = lines[i][0]
        line_end = next((t for t, _ in lines[i + 1:] if t > line_start), line_start + 8)
        mine = [norm(w) for w in lines[i][1]]
        in_line = lambda h: line_start - 0.6 <= h[0] < line_end  # the line's own time, little slack
        found = match_line(mine, [h for h in heard if in_line(h)])
        if len(found) < 0.7 * len(mine):
            relistened += 1
            clip_start = max(0.0, line_start - 0.6 - offset)
            again = [(a + offset, b + offset, w) for a, b, w in
                     recognize(audio, " ".join(lines[i][1]), clip_start, line_end + 0.4 - line_start + 0.6)]
            better = match_line(mine, [h for h in again if in_line(h)])
            if len(better) > len(found):
                found = better
        times.update({(i, k): t for k, t in found.items()})

    matched = 0
    out = []
    for i, (t, words) in enumerate(lines):
        if i not in inside:
            out.append(f"[{fmt(t)}]{' '.join(words)}")
            continue
        line_end = next((u for u, _ in lines[i + 1:] if u > t), t + 8)
        known = {k: times[(i, k)] for k in range(len(words)) if (i, k) in times}
        matched += len(known)
        # The line starts at its first sung word when whisper heard it, kept near the
        # downloaded line time, which people synced by ear.
        start = min(max(known[0][0] if 0 in known else t, t - 0.6), t + 0.8)
        starts = {k: max(v[0], start) for k, v in known.items()}
        ends = {k: v[1] for k, v in known.items()}
        # Unheard words: spread by length between the nearest known times around them.
        starts[0] = start
        sung_end = min(line_end - 0.1, start + 0.35 * len(" ".join(words)))
        if len(words) - 1 in ends:
            sung_end = min(line_end - 0.05, max(ends[len(words) - 1], start + 0.2))
        pos = [0]
        for w in words:
            pos.append(pos[-1] + len(w) + 1)  # character position where each word starts
        word_times = []
        for k in range(len(words)):
            if k in starts:
                word_times.append(starts[k])
                continue
            ka = max(j for j in starts if j < k)
            kb = min([j for j in starts if j > k], default=len(words))
            ta, tb = starts[ka], starts.get(kb, max(sung_end, starts[ka] + 0.2))
            word_times.append(ta + (tb - ta) * (pos[k] - pos[ka]) / (pos[kb] - pos[ka]))
        for k in range(1, len(words)):  # keep the times in order
            word_times[k] = max(word_times[k], word_times[k - 1] + 0.05)
        # Each word ends where the next starts, unless whisper heard it end earlier (a pause);
        # then an end tag stops the fill there. The last word always gets an end tag.
        tags = []
        for k, (wt, w) in enumerate(zip(word_times, words)):
            nxt = word_times[k + 1] if k + 1 < len(words) else sung_end
            end = min(ends.get(k, nxt), nxt)
            if k == len(words) - 1:
                end = max(sung_end, wt + 0.15)
            tag = f"<{fmt(wt)}>{w}"
            if nxt - end > 0.2 or k == len(words) - 1:
                tag += f"<{fmt(max(end, wt + 0.1))}>"
            tags.append(tag)
        out.append(f"[{fmt(word_times[0])}]" + " ".join(tags))
    lrc.write_text("\n".join(out) + "\n")
    print(f"{sid}: timed {matched} of {total_words} words from the singing in {len(inside)} lines; "
          f"({relistened} lines listened to again); the rest are spread between them")


def main():
    if not shutil.which("whisper-cli"):
        sys.exit("whisper-cli not found; install it with: brew install whisper-cpp")
    if not MODEL.exists():
        sys.exit(f"no whisper model at {MODEL}; download ggml-large-v3-turbo.bin from "
                 "https://huggingface.co/ggerganov/whisper.cpp into ~/.cache/whisper-cpp/")
    for sid in sys.argv[1:] or ["whats-new-scooby-doo", "thriller"]:
        align(sid)


if __name__ == "__main__":
    main()
