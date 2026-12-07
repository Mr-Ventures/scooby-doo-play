#!/usr/bin/env python3
"""Package the play into one zip that works by double-clicking index.html.

Browsers block fetch() on pages opened from disk (file://), so the site can't read scenes.json
or the karaoke files there. This script writes data.js, a copy of the manifest and every lyrics
file that the page loads with a <script> tag instead, then zips the whole folder: the site,
the built videos and sounds, the lyrics, the scripts, and the README and agent notes.

Usage (from family-play/scooby-doo/):
  python3 scripts/package.py                      # writes ~/Downloads/scooby-doo-play.zip
  python3 scripts/package.py --out /path/to/play.zip
  python3 scripts/package.py --data-only          # only refresh data.js

data.js holds the lyrics, so git ignores it, like lyrics/. Run this again after changing
scenes.json or a lyrics file, or the from-disk page shows the old data.
"""

import argparse
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = "scooby-doo-play"  # top folder inside the zip
SKIP_DIRS = {".cache", "__pycache__", ".git"}
SKIP_SUFFIXES = (".tmp.mp4", ".tmp.m4a", ".part", ".ytdl", ".DS_Store")
STORED = {".mp4", ".m4a", ".mp3", ".png", ".jpg", ".zip"}  # already compressed


def write_data_js():
    manifest = json.loads((ROOT / "scenes.json").read_text())
    lyrics = {}
    for spec in manifest.get("sounds", {}).values():
        file = (spec.get("lyrics") or {}).get("file")
        if file and (ROOT / file).exists():
            lyrics[file] = (ROOT / file).read_text()
    bundle = {"manifest": manifest, "lyrics": lyrics}
    (ROOT / "data.js").write_text(
        "// Written by scripts/package.py from scenes.json and lyrics/; do not edit by hand.\n"
        "// Lets index.html work when opened straight from disk.\n"
        f"window.PLAY_BUNDLE = {json.dumps(bundle, ensure_ascii=False, indent=1)};\n"
    )
    return manifest, lyrics


def check_media(manifest):
    """Names of manifest files that aren't built, so the zip isn't silently incomplete."""
    missing = []
    for group in ("videos", "sounds"):
        for key, spec in manifest.get(group, {}).items():
            if "file" in spec and not (ROOT / spec["file"]).exists():
                missing.append(f"{key} ({spec['file']})")
    return missing


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path.home() / "Downloads" / f"{FOLDER}.zip")
    parser.add_argument("--data-only", action="store_true", help="only write data.js")
    args = parser.parse_args()

    manifest, lyrics = write_data_js()
    print(f"data.js: {len(manifest['scenes'])} scenes, {len(lyrics)} lyrics files")
    if args.data_only:
        return
    missing = check_media(manifest)
    if missing:
        print("warning: not built, so not in the zip:", ", ".join(missing))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.out.with_suffix(".zip.part")
    count = 0
    with zipfile.ZipFile(tmp, "w") as zf:
        for path in sorted(ROOT.rglob("*")):
            rel = path.relative_to(ROOT)
            if path.is_dir() or SKIP_DIRS & set(rel.parts) or path.name.endswith(SKIP_SUFFIXES):
                continue
            method = zipfile.ZIP_STORED if path.suffix.lower() in STORED else zipfile.ZIP_DEFLATED
            zf.write(path, f"{FOLDER}/{rel}", compress_type=method)
            count += 1
    tmp.replace(args.out)
    print(f"wrote {args.out} ({count} files, {args.out.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    main()
