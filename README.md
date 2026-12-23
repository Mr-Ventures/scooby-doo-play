# Scooby-Doo: Moonscar Island · TV backgrounds

A small local website for running the family play's TV: a looping ambient background video for
each scene, buttons for the music and sound-effect cues, a karaoke display for the sing-along, and
welcome and thank-you cards styled after the invitation. The scene list, cues and source links
come from the play notes (`Scooby Doo Play Notes.pdf`).

- **Scene list:** click a scene to play its background. The list follows the play order, from
  the welcome card before the countdown to the thank-you card after the curtain call. The
  **📜 Script** link at the top opens the play's script (a Google Doc) in a new tab.
- **Full screen or mini player:** a scene opens full screen. <kbd>Esc</kbd> or the **Mini**
  button shrinks the video to a corner of the page, still playing, so the whole scene list stays
  visible; clicking another scene switches the mini player. **Full** or <kbd>F</kbd> goes back
  to full screen, and <kbd>Esc</kbd> in the mini player stops and closes it.
- **Picture-in-picture:** the **PiP** button moves the video into the browser's floating
  window, which stays on top of other windows (Chrome and Safari).
- **Sound cues:** scenes with music or sound effects show a ♪ button for each one, both in the
  list and in the player. Click a button, or press its number key, to play the cue; click again
  to stop it. The buttons stay clickable for the whole scene, even while the other controls are
  hidden. While a song plays, the background video's sound and any music bed go silent; while a
  sound effect plays, they drop lower. Moving to another scene cuts off every cue that is still
  playing. A ring on each playing button fills clockwise, showing how much of the cue is left.
- **Thriller:** plays without lyrics for about 40 seconds, from just before the chorus until the
  song goes instrumental. It ends on a record scratch, also when you stop it early.
- **Countdown:** online, the count shows in the corner from the start and fills the screen for the last
  10 seconds, over a drum roll with a click on each number and a crash at zero. In the built video, the 1969 opening plays full screen. At 30 the film-leader countdown fades in
  as a small framed inset; when the opening ends the count reads 15, the countdown grows to
  fill the screen by 10, and every number from 15 down beeps louder than the last.
- **Thank-you slide:** "What's New Scooby-Doo" starts as soon as the slide opens, with no
  lyrics, and loops until you stop it. The second button is the Scooby goodbye.
- **Toy box** (<kbd>T</kbd> opens and closes it) sits in the bottom-left corner of every scene and holds
  sound effects to play at any time, starting with Bongo Run (<kbd>B</kbd>),
  Dun dun dun (<kbd>D</kbd>), the Laugh track (<kbd>L</kbd>), Applause (<kbd>C</kbd>) and a Frying pan smack (<kbd>P</kbd>). To add one, define it
  under `"sounds"` in `scenes.json`, give it a `"key"` if you like, and list it under `"toybox"`.
  `"carryOver": true` (the applause) keeps a sound playing when the scene changes, and fades it when stopped.
- **Background label:** in small text under the toy box are the scenes that the background showing
  now is meant for.
- **Loud songs:** `"fullVolume": true` (What's New Scooby-Doo, Thriller with its record scratch, and the
  closing songs) plays a sound at the
  player's maximum. Everything else is turned down 10 dB (`EFFECTS` in `app.js`), so set the TV's volume by these songs.
- **Your songs:** the button at the top of the scene list plays a loud song from your own file, about
  5 dB above YouTube's maximum. The file stays in that browser and is never uploaded, so pick it on the
  computer that runs the show. If the song starts in the wrong place, change "Starts at"
  (`"ownFile"` on a sound sets it for a recording of that length).
- **Loud effects:** music and scene videos play at 40% of the effects' volume (`MUSIC` in `app.js`), so sound effects are
  about 10 dB above them, twice as loud to the ear. `"boost"` on a music bed or a video raises it by that many dB
  (Celebration and the countdown have 10, twice as loud; the Warner Bros. intro has 16, three times). `"effectsOnTop": true` on a scene (the thank-yous) plays effects at full volume
  over the music, which doesn't dip.
- **BEWARE:** scene 4's first button plays the video of the text appearing. It holds on BEWARE
  (`"hold": true`) until you press the button again.
  The second button plays the pirate ghost over it (`"over"`), and brings up BEWARE too if it isn't
  showing. The ghost is a transparent WebM made by `scripts/dev/ghost.py` from the green-screen clip.
- **Even volume:** the build script levels each song from start to end. Online, where the audio
  can't be processed, `"levels"` on a `source` gives the player's volume (0 to 100) for each
  second of the YouTube video. A `"solo": true` effect (the Phantom stinger) silences everything else.
  `"keepBackground": true` (BEWARE and the pirate ghost) leaves the scene's sound playing under the cue.
- **Scene music beds:** a scene can have a looping music bed under its video. The conclusion
  plays Kool & The Gang's "Celebration". The buttons
  play the MxPx and First To Eleven covers. A closing song loops while the **↻ Loop** switch next to it
  is on, as it is at first (`"loopToggle": true`), and starting one
  stops the other.
- **Video cues** (BEWARE, the pirate ghost) are downloaded whole when the site opens.
- **Fast scene changes:** online, the site loads every scene ahead of time, nearest first (on a
  phone, only the scenes on either side), and keeps the old picture up until the new one moves.
- **Brightness:** the ☀ slider in the player's corner brightens or darkens the video; the
  setting is remembered.
- **Karaoke:** while a song with a karaoke file plays, its lyrics show over the scene's
  background on two rows, like a karaoke machine: the next line is already on screen while the
  current one is sung, and each word turns gold as it comes up. Dots count down the last three
  seconds before the singing starts. "What's New Scooby-Doo" in scene 6 has karaoke;
  the thank-you slide plays "What's New Scooby-Doo" without it.
- **Welcome and thank-you cards:** the title, tagline and cast from the invitation fade in over
  a moonlit castle loop, in the invitation's gold and navy.
- **Keyboard:** <kbd>←</kbd>/<kbd>→</kbd> previous or next scene, <kbd>1</kbd>–<kbd>9</kbd>
  sound cues, <kbd>Space</kbd> pause, <kbd>M</kbd> mute, <kbd>F</kbd> full screen or mini.
- **Theme:** the list page follows the system light or dark mode; the ◐ button overrides it
  and remembers the choice.

## Files

| Path | What it is |
|------|------------|
| `scenes.json` | The manifest: every video, sound cue and card, and every scene in play order. |
| `index.html`, `styles.css`, `app.js` | The site: plain HTML, CSS and JS with no build step. |
| `scripts/build_media.py` | Downloads every video and sound from its source and writes the processed files. |
| `lyrics-timer.html` | Page for timing a song's lyrics into a karaoke file (linked as **🎤 Lyrics** on the scene list). |
| `scripts/align_lyrics.py` | Times each word of a karaoke file to the singing, with local speech recognition. |
| `scripts/package.py` | Writes `data.js` (for opening from disk) and the zip with everything. |
| `scripts/dev/` | Test tools for agents and debugging; `AGENTS.md` describes them. |
| `AGENTS.md`, `CLAUDE.md` | Notes for a coding agent that works on this folder. |
| `scripts/serve.py` | Local web server with HTTP Range support, which `<video>` needs to seek and loop (Safari won't play without it). It also saves karaoke files from the lyrics timer. |
| `videos/`, `sounds/` | The built media. Git ignores it; it stays on this machine and is rebuilt from `scenes.json`. |
| `data.js` | The manifest and lyrics for opening from disk; written by `scripts/package.py`. Git ignores it. |
| `lyrics/` | Karaoke files (LRC), downloaded by the build script or made with the lyrics timer. Git ignores them. |

## Run it locally

1. **Install the tools once:** `brew install yt-dlp ffmpeg`.
2. **Build the media** (about 15 minutes the first time; existing files are skipped):

   ```sh
   cd family-play/scooby-doo
   python3 scripts/build_media.py
   ```

3. **Start the server and open the site:**

   ```sh
   python3 scripts/serve.py        # then open http://localhost:8000/
   ```

   `serve.py` serves its own folder, so it works from any directory.

**Without a server:** double-click `index.html`. Browsers block a page opened from disk from
reading `scenes.json` and the lyrics, so the page reads `data.js`, a copy that
`python3 scripts/package.py --data-only` writes. Run that again after editing `scenes.json` or a
lyrics file. From disk, the lyrics timer downloads its file instead of saving it into `lyrics/`.

**One zip with everything:** `python3 scripts/package.py` writes `data.js` and zips the site,
media, lyrics and scripts into `~/Downloads/scooby-doo-play.zip`. Unzip it anywhere and open
`index.html`.

For show night, open the site in Chrome or Safari on the laptop connected to the TV. Start on
the welcome card while guests arrive, then use the arrow keys or the small buttons to move
through the play.

## How the media is made

`build_media.py` processes each entry in `scenes.json`:

- **Looping videos** (`"loop": true`): yt-dlp downloads only the section from `start` to
  `start + duration + crossfade` seconds. ffmpeg crossfades the clip's last `crossfade` seconds
  into its first seconds, so the final frame flows straight into the first frame and the video
  loops without a visible jump or an audio click.
- **One-shot videos** (`"loop": false`, for the countdown and the WB intro): yt-dlp downloads
  the whole video and the site plays it once, holding on the last frame.
- **Replacement music** (`"music"` on a video): the music, starting at its `start`, is mixed
  over the video with the video's own audio kept quietly underneath (`originalVolume`). The
  music can be cut to land its climax at a chosen moment.
- **Sound cues** (`"sounds"`): yt-dlp downloads the audio, optionally only `start` to
  `start + duration`. ffmpeg optionally trims leading silence (`"trimSilence"`), fades out the
  end, and normalizes loudness so all cues play at a similar level.
- **Countdown takeover** (`"main"` and `"leader"` on a one-shot video): the `main` video fills
  the screen with its own audio, and the entry's `source` (a film-leader countdown) is lined up
  so the clock reads `growFrom` as the main video ends. The leader fades in as a gold-framed
  inset at `showAt` on the clock, grows to full screen between `growFrom` and `fullAt`, and holds
  `holdEnd` seconds after zero. `zeroAt` and `secondsPerNumber` describe the leader source.
- **Streamed cues** (`"stream"` on a sound): the address the public site plays when the built file
  isn't there, for a source that isn't on YouTube (Bongo Run, Dun dun dun, Applause, Frying pan).
  `"streamStart"` and `"streamEnd"` play only that part of it, in seconds.
- **On-screen cues** (`"showVideo": true` on a sound): the cue is built as a video, and the site
  plays it over the scene's background while the cue runs, such as the BEWARE video in the pantry.
  The video hides when it ends or when you move to another scene.
- **Extra audio filters** (`"filter"` on a sound): ffmpeg audio filters applied before the fade
  and loudness steps, such as the bass and echo that make the knock sound heavier.
- **Film-leader sound:** on the countdown takeover, each number from `growFrom` down to 1
  beeps, rising from `beepVolumeStart` to `beepVolumeEnd`, with a projector rattle
  (`projectorVolume`) once the main video ends. On a plain one-shot video, `"leader"` adds a beep
  at each time in `beeps` plus the rattle.
- **Hard ending** (`"fadeOut": 0` on a sound): the cue is cut without a fade, for a cue that ends
  on another sound. `"stopWith"` names that sound (Thriller's record scratch); the site plays
  it when the cue ends or is stopped.
- **Looping beds** (`"loop": true` on a sound): the section fades in and out over 2 s, so the
  jump back to the start is soft.
- **Karaoke files** (`"lyrics"` with an `"lrclibId"` on a sound): the script downloads the song's
  synced lyrics from [LRCLIB](https://lrclib.net) into `lyrics/`, which git ignores. Pick the
  LRCLIB record whose duration matches the source video, so the times line up. The lyrics are
  timed to the whole song, so a cue cut from the middle sets `offset` to its `start`.
- **Output format:** videos are 1920×1080, 30 fps, H.264 with AAC audio; sounds are AAC `.m4a`.

The code in `scripts/build_media.py` has the exact ffmpeg filters.

## Add or change scenes, videos and sounds

All changes go through `scenes.json`; the site reads the manifest on every page load.

**Point a scene at a different existing video:** change the scene's `"video"` to another key
under `"videos"`, then reload the page.

**Add a new video:**

1. Find an ambient video on YouTube. Long "N hours of ambience" uploads work best. Skip videos
   with on-screen text, people or creatures, or a steady ticking clock in the audio.
2. Add an entry under `"videos"`:

   ```json
   "graveyard-fog": {
     "file": "videos/graveyard-fog.mp4",
     "loop": true,
     "start": 600,
     "duration": 180,
     "crossfade": 4,
     "description": "Foggy graveyard at night with distant bells.",
     "source": { "url": "https://www.youtube.com/watch?v=VIDEO_ID", "title": "…", "channel": "…" }
   }
   ```

   `start` skips into the video past any intro titles; `duration` is the loop length in seconds.
3. Build only the new video: `python3 scripts/build_media.py graveyard-fog`.
4. Point one or more scenes at `"graveyard-fog"`.

**Add a sound cue:**

1. Add an entry under `"sounds"`:

   ```json
   "thunder": {
     "file": "sounds/thunder.m4a",
     "label": "Thunder",
     "kind": "sfx",
     "duration": 6,
     "trimSilence": true,
     "source": { "url": "https://www.youtube.com/watch?v=VIDEO_ID" }
   }
   ```

   `start` and `duration` cut a section out of a longer track; leave both out to use the whole
   file. Any URL yt-dlp supports works, including SoundCloud and many sound-button sites.
2. Build it: `python3 scripts/build_media.py thunder`.
3. Add `"thunder"` to the `"sounds"` list of each scene that uses it. The order of that list
   sets the number keys.

**Add karaoke to a song:** give the song's sound
`"lyrics": { "file": "lyrics/<sound-id>.lrc", "offset": 0, "lrclibId": <id> }`, using the
id of an LRCLIB record (search at lrclib.net) whose duration matches the source. Then run
`python3 scripts/build_media.py <sound-id>`; `--force` downloads the lyrics again.

LRCLIB times whole lines. After downloading, the build script runs
`scripts/align_lyrics.py`, which times every word to the singing with whisper.cpp speech
recognition, run locally on the built audio. It needs `brew install whisper-cpp` and the
`ggml-large-v3-turbo.bin` model in `~/.cache/whisper-cpp/`; without them the lyrics stay timed
by line. Run `python3 scripts/align_lyrics.py <sound-id>` by hand only on a freshly downloaded
file, since it starts from the file's line times. The script's docstring has the details and
the measured accuracy.

When LRCLIB has no synced lyrics for a song, leave out `lrclibId` and make the file with the
lyrics timer:

1. Open **🎤 Lyrics** on the scene list (`lyrics-timer.html`) and pick the song.
2. Paste the lyrics, one sung line per row.
3. Press **Start**, then press <kbd>Space</kbd> as each line starts. <kbd>B</kbd> marks a break
   where singing stops; <kbd>Backspace</kbd> undoes a tap and jumps back.
4. Press **Save**. The file goes into `lyrics/` (git ignores it), and the song's karaoke works
   on the next play.

Word timing within a line is estimated from word length. A hand-made LRC file also works,
including enhanced LRC with per-word `<mm:ss.xx>` times. If the words run early or late,
change `offset` (seconds; positive shows the words earlier).

**Start a cue when a scene opens:** set the scene's `"autoplay"` to one of its sounds. Use a
sound with `"variantOf"` and `"lyrics": null` to play a song without its lyrics, as the
thank-you slide does. It has its own `"file"` because it plays the whole song (`"duration": null`),
while the zombie chase plays the first 33.6 seconds.

**Add a music bed to a scene:** add a sound with `"loop": true` (and a `start` and `duration`
that cut a calm section), then set the scene's `"ambience"` to that sound's key. The bed starts
with the scene and stops when you move to another scene. `"ambienceVideoVolume"` (default
0.3) sets how loud the video's own sound plays under the bed.

**Re-cut an existing video or sound** (different start or length): edit its entry, then rebuild
with `python3 scripts/build_media.py <id> --force`.

**Edit the welcome or thank-you card:** change the text under `"cards"`. A scene shows a card
when it has `"card": "<name>"`.

**Add, remove or reorder scenes:** edit the `"scenes"` array. The array order is the play
order and the order the previous and next buttons follow. Each scene has:

- **`id`:** the scene number shown in the list, as text (for example `"9.5"`).
- **`badge`:** optional text shown instead of the id in the list, such as `"✦"` for the cards.
- **`title` and `location`:** shown in the list and the player.
- **`video`:** a key under `"videos"`.
- **`sounds`:** optional keys under `"sounds"`, shown as ♪ buttons.
- **`card`:** optional key under `"cards"`, shown over the video.
- **`cues`:** optional reminders shown under the scene in the list.

**Use a video that isn't from YouTube** (for example the custom "BEWARE" clips listed in the
play notes): put the MP4 in `videos/` and add a `"videos"` entry with only `file`, `loop` and
`description`. The build script skips entries without a `source` and reports a missing file.

## Still to make

The play notes also call for custom TV clips that aren't on YouTube. The cues for scenes 4 and
9.5 list them:

- "BEWARE" appearing, without the ghost.
- "BEWARE" appearing with a recording overlay and V as the pirate ghost.
- Moonscar, Simone and Lena fading away.

## Media sources

Each video's and sound's source URL, title and channel are in `scenes.json`. The media is for
a private family performance at home and stays on this machine.
