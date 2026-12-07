"""Search LRCLIB and print only metadata (no lyric text): id, artist, track, album, duration, synced line count."""
import json, sys, urllib.parse, urllib.request
q = urllib.parse.urlencode({"q": sys.argv[1]})
req = urllib.request.Request(f"https://lrclib.net/api/search?{q}", headers={"User-Agent": "local-family-play/1.0"})
for r in json.load(urllib.request.urlopen(req, timeout=20))[:12]:
    synced = r.get("syncedLyrics") or ""
    first = synced.split("\n", 1)[0][:10] if synced else ""
    print(r["id"], "|", r["artistName"], "|", r["trackName"], "|", r["albumName"], "|", r["duration"], "| lines:", synced.count("\n") + 1 if synced else 0, "| first stamp:", first)
