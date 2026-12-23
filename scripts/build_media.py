#!/usr/bin/env python3
"""Build the local media in scenes.json: background videos and sound cues.

For every entry under "videos":
  1. yt-dlp downloads the source (only the needed section for looping clips) into .cache/.
  2. ffmpeg normalizes it to 1920x1080, 30 fps, H.264 + AAC.
  3. For "loop": true entries, the clip's tail is crossfaded into its head, so the last frame
     flows straight into the first frame and the clip loops without a jump.
  4. An optional "music" entry replaces the soundtrack: the music section is mixed over the
     clip, with the clip's own audio kept quietly underneath.

For every entry under "sounds":
  1. yt-dlp downloads the audio (optionally only start..start+duration).
  2. ffmpeg optionally trims leading silence, cuts to "duration", fades the end, and
     normalizes loudness, so every cue plays at a similar level.
  3. A sound with a "lyrics" entry that has an "lrclibId" gets its synced lyrics (LRC) downloaded
     from LRCLIB (lrclib.net) into lyrics/, which git ignores. The lyrics' times are for the
     whole song; the entry's "offset" lines them up with a cue cut from the middle of it.
     When whisper.cpp is installed, scripts/align_lyrics.py then times each word.

Usage (from family-play/scooby-doo/):
  python3 scripts/build_media.py                  # build everything that's missing
  python3 scripts/build_media.py bongo-run        # build only these video or sound ids
  python3 scripts/build_media.py --force thriller # rebuild even if the output exists

Needs yt-dlp and ffmpeg on PATH (brew install yt-dlp ffmpeg).
"""

import argparse
import json
import shutil
import subprocess
import urllib.request
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "scenes.json"
CACHE = ROOT / ".cache"

WIDTH, HEIGHT, FPS = 1920, 1080, 30
NORMALIZE = (
    f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,"
    f"pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,fps={FPS},format=yuv420p,setsar=1"
)
AUDIO = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"]
ENCODE = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", *AUDIO, "-movflags", "+faststart"]
LOUDNORM = "loudnorm=I=-16:TP=-1.5:LRA=11"
EVEN = "dynaudnorm=f=500:g=15:p=0.7:m=6"


def run(cmd):
    print("  $", " ".join(str(c) for c in cmd), flush=True)
    subprocess.run(cmd, check=True)


def probe_duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        check=True, capture_output=True, text=True,
    ).stdout
    return float(out.strip())


def download(name, url, fmt, start=None, end=None):
    """Download url (or its start..end section) into .cache/<name>.<ext> and return the path."""
    CACHE.mkdir(exist_ok=True)
    for old in CACHE.glob(f"{name}.*"):
        old.unlink()
    cmd = [
        "yt-dlp", "--no-playlist", "--quiet",
        # Progress bars only in a terminal; in a log file they are one huge line.
        *(["--progress"] if sys.stdout.isatty() else []),
        "-f", fmt, "-o", str(CACHE / f"{name}.%(ext)s"),
    ]
    if fmt.startswith("bv"):
        cmd += ["--merge-output-format", "mp4"]
    if start is not None or end is not None:
        cmd += ["--download-sections", f"*{start or 0}-{end if end is not None else 'inf'}"]
    run([*cmd, url])
    files = [p for p in CACHE.glob(f"{name}.*") if not p.name.endswith((".part", ".ytdl"))]
    if not files:
        sys.exit(f"yt-dlp produced no file for {name}")
    return files[0]


# ---- Videos --------------------------------------------------------------------------------------

def leader_graph(leader, length):
    """Filter graph text for synthesized film-leader sound: projector rattle plus countdown beeps.

    Returns graph chains that end in the labels [proj] and [beeps].
    """
    until = leader.get("projectorUntil", length)
    # Brown noise, band-passed and chopped at 24 Hz (one flicker per film frame), sounds like a
    # projector's gate rattling; a faint 48 Hz hum sits underneath.
    proj = (
        f"anoisesrc=color=brown:amplitude=0.6:duration={until},bandpass=f=1400:w=1800,"
        f"tremolo=f=24:d=0.85,volume={leader.get('projectorVolume', 0.15)},"
        f"afade=t=in:d=0.8,afade=t=out:st={max(until - 0.4, 0)}:d=0.4[rattle];"
        f"sine=frequency=48:duration={until},volume={leader.get('projectorVolume', 0.15) * 0.5}[hum];"
        f"[rattle][hum]amix=inputs=2:normalize=0,apad=whole_dur={length}[proj]"
    )
    gates = "+".join(f"between(t,{b},{b + 0.12})" for b in leader.get("beeps", [])) or "0"
    beeps = (
        f"aevalsrc='{leader.get('beepVolume', 0.35)}*sin(2*PI*1000*t)*({gates})':"
        f"s=48000:d={length}[beeps]"
    )
    return f"{proj};{beeps}"


def make_plain(src, out, music=None, leader=None):
    if music is None and leader is None:
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", NORMALIZE, *ENCODE, out])
        return
    length = probe_duration(src)
    inputs, layers, graph = ["-i", src], [], [f"[0:v]{NORMALIZE}[v]"]
    has_audio = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", src],
        capture_output=True, text=True,
    ).stdout.strip()
    if has_audio:
        volume = music[1].get("originalVolume", 0.25) if music else 1.0
        graph.append(f"[0:a]volume={volume}[orig]")
        layers.append("[orig]")
    if music:
        track, spec = music
        inputs += ["-i", track]
        graph.append(
            f"[1:a]atrim=0:{length},asetpts=PTS-STARTPTS,afade=t=in:d=1.5,"
            f"afade=t=out:st={max(length - 1.5, 0)}:d=1.5,volume={spec.get('volume', 1.0)}[mus]"
        )
        layers.insert(0, "[mus]")
    if leader:
        graph.append(leader_graph(leader, length))
        layers += ["[proj]", "[beeps]"]
    graph.append(f"{''.join(layers)}amix=inputs={len(layers)}:duration=first:normalize=0,{LOUDNORM}[a]")
    run([
        "ffmpeg", "-y", "-loglevel", "error", *inputs,
        "-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]", "-t", str(length), *ENCODE, out,
    ])


def make_loop(src, out, duration, fade):
    """Write a clip of `duration` seconds whose end runs seamlessly into its start.

    The source needs duration + fade seconds. The clip is source[0 : duration], except its
    first `fade` seconds blend from source[duration : duration + fade] into source[0 : fade].
    The clip ends on source[duration], and the blend at the start begins on that same moment,
    so the loop point has no jump.
    """
    have = probe_duration(src)
    if have < duration + fade:
        duration = have - fade
        print(f"  ! source is short, loop length reduced to {duration:.1f}s")
    total = duration + fade
    graph = (
        f"[0:v]{NORMALIZE},trim=0:{total},setpts=PTS-STARTPTS,split[v1][v2];"
        f"[v1]trim={duration}:{total},setpts=PTS-STARTPTS[vtail];"
        f"[v2]trim=0:{duration},setpts=PTS-STARTPTS[vmain];"
        f"[vtail][vmain]xfade=transition=fade:duration={fade}:offset=0[v];"
        f"[0:a]atrim=0:{total},asetpts=PTS-STARTPTS,asplit[a1][a2];"
        f"[a1]atrim={duration}:{total},asetpts=PTS-STARTPTS[atail];"
        f"[a2]atrim=0:{duration},asetpts=PTS-STARTPTS[amain];"
        f"[atail][amain]acrossfade=d={fade}:c1=tri:c2=tri[a]"
    )
    run([
        "ffmpeg", "-y", "-loglevel", "error", "-i", src,
        "-filter_complex", graph, "-map", "[v]", "-map", "[a]",
        "-t", str(duration), *ENCODE, out,
    ])


def make_composite(inset_src, main_src, out, main, leader):
    """The main video full height, then the film-leader countdown taking over the screen.

    The leader counts down from 60 (one number every `secondsPerNumber`, zero at `zeroAt` in the
    leader source). It is lined up so the clock reads `growFrom` just as the main video ends:
      - from `showAt` on the clock, the leader fades in as a gold-framed inset, bottom right;
      - from `growFrom` to `fullAt`, the inset grows to full screen while the main video fades out;
      - from `fullAt` to zero it fills the screen, then holds `holdEnd` seconds.
    Every number from `growFrom` down to 1 beeps, each beep louder than the one before. The
    audio is the main video's soundtrack (loudness-normalized), a projector rattle after it ends,
    and the beeps; the beeps are mixed after normalizing, so their crescendo is kept.
    """
    spn, zero = leader.get("secondsPerNumber", 1.0), leader["zeroAt"]
    show, grow, full = main.get("showAt", 30), main.get("growFrom", 15), main.get("fullAt", 10)
    main_len = probe_duration(main_src)
    shift = main_len - (zero - spn * grow)  # output time = leader time + shift
    at = lambda clock: shift + zero - spn * clock  # output time when the clock shows `clock`
    t_show, t_grow, t_full, t_zero = at(show), at(grow), at(full), at(0)
    length = t_zero + main.get("holdEnd", 1.0)
    if shift < 0 or t_show < 0:
        sys.exit("countdown: the main video is too short for these clock settings")

    w0 = main.get("insetWidth", 560)
    p = f"clip((t-{t_grow:.3f})/{t_full - t_grow:.3f},0,1)"
    ease = f"(1-pow(1-{p},3))"  # ease-out, so the growth settles gently at full screen
    # The 6 px gold frame is pushed just off screen once the countdown fills it.
    width = f"trunc(({w0}+{WIDTH - w0}*{ease})/2)*2"
    graph = [
        f"[1:v]scale=-2:{HEIGHT},fps={FPS},setsar=1,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:0:color=black,"
        f"tpad=stop_mode=clone:stop_duration={length},fade=t=out:st={t_grow:.3f}:d={t_full - t_grow:.3f},trim=0:{length}[bg]",
        f"[0:v]fps={FPS},scale={WIDTH}:{HEIGHT},setsar=1,setpts=PTS+{shift:.3f}/TB,"
        f"scale=w='{width}':h=-2:eval=frame,format=yuva420p,fade=t=in:st={t_show:.3f}:d=0.6:alpha=1[ins]",
        # The gold frame is a slightly larger box behind the inset, growing with it.
        f"color=0xE6C46A:s={WIDTH + 12}x{HEIGHT + 12}:r={FPS}:d={length},"
        f"scale=w='{width}+12':h=-2:eval=frame,format=yuva420p,fade=t=in:st={t_show:.3f}:d=0.6:alpha=1[frame]",
        f"[bg][frame]overlay=x='W-w-40*(1-{ease})+6*{ease}':y='H-h-40*(1-{ease})+6*{ease}':eval=frame:"
        f"enable='gte(t,{t_show:.3f})'[framed]",
        f"[framed][ins]overlay=x='W-w-6-40*(1-{ease})+6*{ease}':y='H-h-6-40*(1-{ease})+6*{ease}':eval=frame:"
        f"enable='gte(t,{t_show:.3f})',format=yuv420p[v]",
        f"[1:a]{LOUDNORM},aresample=48000,apad=whole_dur={length}[mainaudio]",
    ]
    v0, v1 = leader.get("beepVolumeStart", 0.05), leader.get("beepVolumeEnd", 0.4)
    beeps = []
    for n in range(grow, 0, -1):
        k = (grow - n) / max(grow - 1, 1)
        beeps.append(f"{v0 * (v1 / v0) ** k:.4f}*between(t,{at(n):.3f},{at(n) + 0.15:.3f})")
    graph.append(f"aevalsrc='sin(2*PI*1000*t)*({'+'.join(beeps)})':s=48000:d={length}[beeps]")
    rattle = t_zero - main_len
    pv = leader.get("projectorVolume", 0.12)
    graph.append(
        f"anoisesrc=color=brown:amplitude=0.6:duration={rattle:.3f}:sample_rate=48000,bandpass=f=1400:w=1800,"
        f"tremolo=f=24:d=0.85,volume={pv},afade=t=in:d=1.5,afade=t=out:st={rattle - 0.3:.3f}:d=0.3,"
        f"adelay={int(main_len * 1000)}:all=1,apad=whole_dur={length}[proj]"
    )
    graph.append("[mainaudio][proj][beeps]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[a]")
    print(f"  countdown: main {main_len:.1f}s, inset at {t_show:.1f}s, grows {t_grow:.1f}-{t_full:.1f}s, zero at {t_zero:.1f}s")
    run([
        "ffmpeg", "-y", "-loglevel", "error", "-i", inset_src, "-i", main_src,
        "-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]", "-t", f"{length:.3f}", *ENCODE, out,
    ])


def build_video(vid, spec, keep_cache):
    out = ROOT / spec["file"]
    fmt = "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b"
    if spec.get("loop"):
        start = spec.get("start", 0)
        # Grab a little extra so the crossfade has room after the keyframe snap.
        end = start + spec["duration"] + spec.get("crossfade", 0) + 2
        src = download(vid, spec["source"]["url"], fmt, start, end)
    else:
        src = download(vid, spec["source"]["url"], fmt)
    cached = [src]
    tmp = out.with_suffix(".tmp.mp4")
    if spec.get("loop"):
        make_loop(src, tmp, spec["duration"], spec.get("crossfade", 3))
    elif "main" in spec:
        main_src = download(f"{vid}-main", spec["main"]["url"], fmt)
        cached.append(main_src)
        make_composite(src, main_src, tmp, spec["main"], spec["leader"])
    else:
        music = None
        if "music" in spec:
            m = spec["music"]
            track = download(f"{vid}-music", m["url"], "ba/b", m.get("start", 0))
            cached.append(track)
            music = (track, m)
        make_plain(src, tmp, music, spec.get("leader"))
    tmp.replace(out)
    if not keep_cache:
        for path in cached:
            path.unlink(missing_ok=True)
    return out


# ---- Sounds -------------------------------------------------------------------------------------------

def build_sound(sid, spec, keep_cache):
    out = ROOT / spec["file"]
    start = spec.get("start")
    # Download a little past "duration" when silence is trimmed, so the cue still fills it.
    end = None
    if spec.get("duration"):
        end = (start or 0) + spec["duration"] + (4 if spec.get("trimSilence") else 0)
    video_cue = spec.get("showVideo")
    fmt = "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b" if video_cue else "ba/b"
    src = download(f"sound-{sid}", spec["source"]["url"], fmt, start, end)

    # yt-dlp sometimes ignores a section start near the beginning of a short file and downloads
    # from 0 s. Any extra length at the front is skipped, so the cut starts at the right moment.
    seek = []
    if end is not None:
        extra = probe_duration(src) - (end - (start or 0))
        if extra > 0.25:
            seek = ["-ss", f"{min(extra, start or 0):.3f}"]

    filters = []
    if spec.get("filter"):
        filters.append(spec["filter"])  # extra ffmpeg audio filters from the manifest
    if spec.get("trimSilence"):
        filters.append("silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05")
    if spec.get("duration"):
        d = spec["duration"]
        # A looping bed fades in and out over 2 s, so the jump back to the start is soft.
        fade = 2.0 if spec.get("loop") else 0.8
        fade_out = spec.get("fadeOut", fade)  # 0 cuts hard, for a cue that ends on another sound
        filters += [f"atrim=0:{d}", "asetpts=PTS-STARTPTS"]
        if fade_out:
            filters.append(f"afade=t=out:st={max(d - fade_out, 0)}:d={fade_out}")
        if spec.get("loop"):
            filters.append(f"afade=t=in:d={fade}")
    if spec.get("normalize") == "peak":
        # Short hits (knocks) keep their gaps: a fixed gain sets the loudest peak to -1 dBFS,
        # where loudnorm would compress the gaps between hits away.
        probe = subprocess.run(
            ["ffmpeg", "-nostats", *seek, "-i", src, "-af", ",".join([*filters, "volumedetect"]), "-f", "null", "-"],
            capture_output=True, text=True,
        ).stderr
        peak = float(probe.rsplit("max_volume:", 1)[1].split("dB")[0])
        filters.append(f"volume={-1 - peak:.1f}dB")
    else:
        if spec.get("kind") in ("music", "ambience"):
            filters.append(EVEN)  # songs and beds also keep a steady volume from start to end
        filters.append(LOUDNORM)

    out.parent.mkdir(parents=True, exist_ok=True)
    if video_cue:
        # A cue the site shows on screen while it plays, such as an official lyric video.
        tmp = out.with_suffix(".tmp.mp4")
        run(["ffmpeg", "-y", "-loglevel", "error", *seek, "-i", src, "-vf", NORMALIZE, "-af", ",".join(filters), *ENCODE, tmp])
    else:
        tmp = out.with_suffix(".tmp.m4a")
        run(["ffmpeg", "-y", "-loglevel", "error", *seek, "-i", src, "-vn", "-af", ",".join(filters), *AUDIO, tmp])
    tmp.replace(out)
    if not keep_cache:
        src.unlink(missing_ok=True)
    return out


# ---- Lyrics ------------------------------------------------------------------------------------

def fetch_lyrics(lyrics):
    """Download an LRCLIB record's synced lyrics into the lyrics file. Returns the line count."""
    req = urllib.request.Request(
        f"https://lrclib.net/api/get/{int(lyrics['lrclibId'])}",
        headers={"User-Agent": "local-family-play/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        synced = json.load(resp).get("syncedLyrics") or ""
    if not synced:
        sys.exit(f"LRCLIB record {lyrics['lrclibId']} has no synced lyrics")
    out = ROOT / lyrics["file"]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(synced if synced.endswith("\n") else synced + "\n")
    return synced.count("\n") + 1


# ---- Main ----------------------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", help="video or sound ids from scenes.json (default: all)")
    parser.add_argument("--force", action="store_true", help="rebuild even if the output exists")
    parser.add_argument("--keep-cache", action="store_true", help="keep downloaded sources in .cache/")
    args = parser.parse_args()

    for tool in ("yt-dlp", "ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            sys.exit(f"{tool} not found; install with: brew install yt-dlp ffmpeg")

    manifest = json.loads(MANIFEST.read_text())
    videos, sounds = manifest.get("videos", {}), manifest.get("sounds", {})
    unknown = set(args.ids) - set(videos) - set(sounds)
    if unknown:
        sys.exit(f"unknown ids: {', '.join(sorted(unknown))}")

    jobs = [("video", k, v) for k, v in videos.items()] + [("sound", k, v) for k, v in sounds.items()]
    for kind, key, spec in jobs:
        if args.ids and key not in args.ids:
            continue
        if spec.get("variantOf"):
            if "file" not in spec:
                continue  # plays another sound's file; nothing to build
            merged = {**sounds[spec["variantOf"]], **spec}
            spec = {k: v for k, v in merged.items() if v is not None}
        out = ROOT / spec["file"]
        if "source" not in spec:
            state = "exists" if out.exists() else "MISSING; add the file by hand"
            print(f"[skip] {key}: no source URL, {spec['file']} {state}")
        elif out.exists() and not args.force:
            print(f"[skip] {key}: {spec['file']} exists")
        else:
            print(f"[build] {kind} {key}")
            out.parent.mkdir(parents=True, exist_ok=True)
            built = build_video(key, spec, args.keep_cache) if kind == "video" else build_sound(key, spec, args.keep_cache)
            print(f"[done] {key}: {spec['file']} ({probe_duration(built):.1f}s)")
        lyrics = spec.get("lyrics")
        if lyrics and (args.force or not (ROOT / lyrics["file"]).exists()):
            if lyrics.get("lrclibId"):
                print(f"[lyrics] {key}: {lyrics['file']} ({fetch_lyrics(lyrics)} lines from LRCLIB)")
                time_words(key)
            else:
                print(f"[note] {key}: no karaoke file at {lyrics['file']}; make one with the lyrics timer")


def time_words(key):
    """Time each word of freshly downloaded lyrics (scripts/align_lyrics.py), if whisper.cpp is set up."""
    align = Path(__file__).with_name("align_lyrics.py")
    sys.stdout.flush()  # keep this script's messages in order with the aligner's
    result = subprocess.run([sys.executable, align, key])
    if result.returncode:
        print(f"[note] {key}: lyrics are timed by line only; for word timing see scripts/align_lyrics.py")

if __name__ == "__main__":
    main()
