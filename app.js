// Scene navigator: reads scenes.json, lists the scenes, plays each scene's background video
// (full screen or in a mini player), shows the welcome and thank-you cards, plays sound cues,
// and shows karaoke lyrics for songs that have them.

const $ = (id) => document.getElementById(id);
const player = $("player");
const video = $("video");
const message = $("player-message");

let manifest = { scenes: [], videos: {}, sounds: {}, cards: {} };
let current = -1;
let shownIndex = -1; // the scene last shown in the player, reset when the player closes
let mode = "full"; // "full" or "mini"
let idleTimer = 0;
let lastFullscreenExit = 0;
// The background currently playing: the <video> element, or a YouTube player (YTMedia) when the
// built file isn't on this server, as on the public GitHub Pages copy.
let bg = video;
let bgYT = null;
let leader = null; // the countdown drawn over the opening online (countdown.js)

// ---- Theme -------------------------------------------------------------------------------------

$("theme-toggle").addEventListener("click", () => {
  const root = document.documentElement;
  const isDark = root.dataset.theme
    ? root.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = isDark ? "light" : "dark";
  localStorage.setItem("theme", root.dataset.theme);
});

// ---- Helpers -----------------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function getVideoFor(scene) {
  return manifest.videos[scene.video];
}

function getSoundsFor(scene) {
  return (scene.sounds || []).filter((id) => manifest.sounds[id]);
}

// The toy box, in the bottom-left corner of every scene: the cues listed under "toybox" in
// scenes.json.
function getToySounds() {
  return (manifest.toybox || []).filter((id) => manifest.sounds[id]);
}

// Opened straight from disk (file://), the browser blocks fetch, so the page reads the manifest
// and lyrics from data.js instead; scripts/package.py writes it. Over HTTP, data.js isn't used.
const FROM_DISK = location.protocol === "file:";

function loadBundle() {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "data.js";
    script.onload = () => (window.PLAY_BUNDLE ? resolve(window.PLAY_BUNDLE) : reject(new Error("data.js is empty")));
    script.onerror = () => reject(new Error("data.js is missing; run python3 scripts/package.py, or use scripts/serve.py"));
    document.head.append(script);
  });
}

// Resolves to true when a local file exists. Only found files are cached, so a file built while
// the page is open is picked up on the next check. From disk the check can't run, so every file
// counts as present (a missing one shows an error when played).
const existsCache = new Map();
function fileExists(path) {
  if (FROM_DISK) return Promise.resolve(true);
  if (!existsCache.has(path)) {
    const check = fetch(path, { method: "HEAD" }).then((r) => r.ok).catch(() => false);
    existsCache.set(path, check);
    check.then((ok) => ok || existsCache.delete(path));
  }
  return existsCache.get(path);
}

// On the public copy the built media isn't there, so each missing video or sound plays from its
// YouTube source instead. Filled in at start-up; empty when opened from disk.
const missingFiles = new Set();
function checkMissing() {
  if (FROM_DISK) return Promise.resolve();
  const files = new Set([
    ...Object.values(manifest.videos).map((v) => v.file),
    ...Object.values(manifest.sounds).map((s) => s.file),
  ].filter(Boolean));
  return Promise.all([...files].map((file) => fileExists(file).then((ok) => ok || missingFiles.add(file))));
}

// The YouTube section to play in place of a missing video or sound, or null.
function youtubeFallback(spec, isVideo) {
  if (FROM_DISK || typeof YTMedia === "undefined" || !spec || !missingFiles.has(spec.file)) return null;
  // The countdown is built from the 1969 opening plus a film leader; online it plays the opening.
  const source = isVideo && spec.main?.url ? spec.main : spec.source;
  const id = youtubeId(source?.url);
  if (!id) return null;
  const start = source === spec.source ? spec.start || 0 : 0;
  const end = !isVideo && spec.duration ? start + spec.duration : null;
  // "levels" evens out the volume online, where the audio can't be processed (see youtube.js).
  return { id, start, end, fade: (end && spec.fadeOut) || 0, levels: (!spec.fullVolume && source.levels) || null, key: `${id}@${start}` };
}

// Where to load a cue's audio from: its built file, or online its "stream" address when it has one
// (Bongo Run, whose source isn't on YouTube). Null when neither is there.
function isSoundCloud(spec) {
  return missingFiles.has(spec.file) && /^https:\/\/soundcloud\.com\//.test(spec.source?.url || "");
}

function audioUrl(spec) {
  return missingFiles.has(spec.file) ? spec.stream || null : spec.file;
}

// ---- Scene list --------------------------------------------------------------------------------

function renderList() {
  const list = $("scene-list");
  list.innerHTML = "";
  manifest.scenes.forEach((scene, index) => {
    const li = document.createElement("li");
    // A div with role="button", because the scene holds its own sound buttons.
    const item = el("div", "scene");
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.dataset.index = index;

    const info = getVideoFor(scene);
    item.append(
      el("span", "scene-num", scene.badge || scene.id),
      el("span", "scene-title", scene.title),
      el("span", "scene-meta", `${scene.location} · ${info ? info.description : "no video set"}`)
    );

    if (scene.cues && scene.cues.length) {
      const cues = el("ul", "scene-cues");
      for (const cue of scene.cues) cues.append(el("li", null, cue));
      item.append(cues);
    }

    const soundIds = getSoundsFor(scene);
    if (soundIds.length) {
      const row = el("div", "scene-sounds");
      for (const id of soundIds) row.append(makeSoundButton(id, "sound-chip"));
      item.append(row);
    }

    item.addEventListener("click", () => openScene(index));
    item.addEventListener("keydown", (event) => {
      if (event.target === item && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        openScene(index);
      }
    });
    li.append(item);
    list.append(li);

    if (info) fileExists(info.file).then((ok) => ok || youtubeFallback(info, true) || item.classList.add("missing"));
    else item.classList.add("missing");
  });
}

function highlightCurrent() {
  for (const item of document.querySelectorAll(".scene")) {
    item.classList.toggle("current", Number(item.dataset.index) === current && !player.hidden);
  }
}

// ---- Player modes ------------------------------------------------------------------------------

function setMode(next) {
  mode = next;
  player.classList.toggle("mini", mode === "mini");
  document.body.classList.toggle("has-mini", mode === "mini" && !player.hidden);
  $("size").textContent = mode === "mini" ? "Full" : "Mini";
  if (mode === "full" && !document.fullscreenElement) {
    player.requestFullscreen?.().catch(() => {});
  }
  if (mode === "mini" && document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  wakeControls();
}

function openScene(index) {
  if (player.hidden) {
    player.hidden = false;
    setMode(mode);
  }
  showScene(index);
}

function closePlayer() {
  video.pause();
  useYouTubeBackground(null);
  stopAllSounds();
  player.hidden = true;
  shownIndex = -1;
  document.body.classList.remove("has-mini");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  history.replaceState(null, "", location.pathname);
  highlightCurrent();
  document.querySelector(`.scene[data-index="${current}"]`)?.focus();
}

// Leaving browser full screen (the browser handles Esc itself) drops to the mini player.
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && !player.hidden && mode === "full") {
    lastFullscreenExit = Date.now();
    setMode("mini");
  }
});

$("size").addEventListener("click", () => setMode(mode === "mini" ? "full" : "mini"));
$("close").addEventListener("click", closePlayer);

if (document.pictureInPictureEnabled) {
  $("pip").addEventListener("click", () => {
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    else if (bg === video) video.requestPictureInPicture().then(() => setMode("mini")).catch(() => {});
  });
} else {
  $("pip").hidden = true;
}

// ---- Showing a scene ---------------------------------------------------------------------------

function showScene(index) {
  if (index < 0 || index >= manifest.scenes.length) return;
  current = index;
  const scene = manifest.scenes[index];
  const info = getVideoFor(scene);
  history.replaceState(null, "", `#scene=${encodeURIComponent(scene.id)}`);
  highlightCurrent();

  const label = scene.badge ? scene.title : `${scene.id} · ${scene.title}`;
  $("now-playing").textContent = label;
  const prev = manifest.scenes[index - 1];
  const next = manifest.scenes[index + 1];
  $("prev").disabled = !prev;
  $("next").disabled = !next;
  $("prev-label").textContent = prev ? (prev.badge ? prev.title : `${prev.id} ${prev.title}`) : "";
  $("next-label").textContent = next ? (next.badge ? next.title : `${next.id} ${next.title}`) : "";

  // Changing scene cuts off every cue and music bed, so nothing bleeds into the next scene. Only
  // a "carryOver" cue (the applause) plays on, since the scene often changes while it is heard.
  const entering = index !== shownIndex;
  if (entering) stopAllSounds({ carryOver: true });
  shownIndex = index;

  renderCard(scene);
  renderSoundBar(scene);
  // Load the scene's cues now, so each one starts quickly when pressed.
  for (const id of [...getSoundsFor(scene), ...getToySounds()]) {
    if (audioUrl(manifest.sounds[id]) || isSoundCloud(manifest.sounds[id]) || youtubeFallback(manifest.sounds[id], false)) getAudio(id);
  }
  setAmbience(scene);
  // A scene can start one of its cues on arrival (the thank-you slide's sing-along song); the
  // scene's own sound comes back up when the cue ends.
  if (entering && scene.autoplay && manifest.sounds[scene.autoplay] && !isPlaying(scene.autoplay)) {
    toggleSound(scene.autoplay);
  }

  if (!info) {
    useYouTubeBackground(null);
    showMessage(`Scene ${scene.id} has no video in scenes.json.`);
    return;
  }

  const fallback = youtubeFallback(info, true);
  if (fallback) {
    message.hidden = true;
    useYouTubeBackground(fallback, info.loop !== false);
    if (info.leader && info.main && !leader) {
      leader = new LeaderCountdown($("leader-layer"), bgYT, info.main, () => (video.muted ? 0 : Math.min(1, (bg.volume / MUSIC) * EFFECTS)));
    }
    bg.play().catch(() => {});
    updateVolumes();
    wakeControls();
    preloadScenes();
    return;
  }
  useYouTubeBackground(null);

  video.loop = info.loop !== false;
  // Adjacent scenes that share a video keep playing without a restart.
  const target = new URL(info.file, location.href).href;
  if (video.src !== target) {
    message.hidden = true;
    video.src = target;
  }
  video.play().catch(() => {});
  wakeControls();
}

// Online, each background has its own YouTube player, kept in this pool. A player loaded ahead of
// time plays on slowly, unseen, so its scene starts at once (see preloadScenes).
const pool = new Map(); // fallback key -> YTMedia

function getBackground(fallback, loop) {
  let media = pool.get(fallback.key);
  if (!media) {
    media = new YTMedia($("yt-bg"), fallback.id, {
      start: fallback.start, loop, levels: fallback.levels, prime: true, background: true,
    });
    media.key = fallback.key;
    media.addEventListener("playing", () => { if (media === bgYT) revealBackground(); });
    media.addEventListener("soundblocked", () => showToast("Click anywhere to turn the sound on."));
    media.addEventListener("error", () => { if (media === bgYT) showBackgroundError(); });
    pool.set(fallback.key, media);
  }
  media.loop = loop;
  return media;
}

function showBackgroundError() {
  message.classList.remove("toast");
  message.textContent = "This scene's video can't play here (YouTube doesn't allow it to be embedded).";
  message.hidden = false;
}

// Switch the background to a YouTube player for `fallback`, or back to the <video> element when
// it is null. The old scene's picture stays up, silent, until the new one is moving.
let revealTimer = 0;
function useYouTubeBackground(fallback, loop) {
  if (leader && leader.media.key !== fallback?.key) { leader.destroy(); leader = null; }
  if (!fallback) {
    bgYT = null;
    bg = video;
    video.hidden = false;
    revealBackground();
    return;
  }
  const next = getBackground(fallback, loop);
  if (next !== bgYT) {
    if (bgYT) bgYT.muted = true;
    video.pause();
    video.removeAttribute("src");
    video.load();
    bgYT = next;
    bgYT.volume = 0; // updateVolumes fades it in
    clearTimeout(revealTimer);
    revealTimer = setTimeout(revealBackground, 2500); // slow connection: show it loading
    if (next.failed) { revealBackground(); showBackgroundError(); }
  }
  bgYT.muted = video.muted;
  video.hidden = true;
  bg = bgYT;
}

// Fade to the current background, then stop the others and set them back to their start.
function revealBackground() {
  clearTimeout(revealTimer);
  // The old picture stays solid underneath while the new one fades in over it.
  for (const media of pool.values()) {
    const { classList } = media.box;
    classList.toggle("under", media !== bgYT && classList.contains("shown"));
    classList.toggle("shown", media === bgYT);
  }
  const stopOthers = () => {
    for (const media of pool.values()) media.box.classList.remove("under");
    for (const media of pool.values()) if (media !== bgYT && media.started) media.stop();
  };
  if (bgYT) setTimeout(stopOthers, 350); else stopOthers();
}

// ---- Loading scenes ahead ----------------------------------------------------------------------

// Load the other scenes' players one at a time, nearest to the current scene first. A phone has
// less memory, so there only the scenes on either side are loaded, and far ones are let go.
const NEARBY_ONLY = matchMedia("(pointer: coarse)").matches;
const preloaded = new Set(); // scene ids already handled
let preloadRunning = false;

// Cue videos in media/ (BEWARE, the pirate ghost) are downloaded whole, so they never wait for the
// network while they play. Each player is then made at once, with its video ready.
const downloaded = new Map(); // file -> blob address
let downloadsStarted = false;
function downloadVideoCues() {
  if (downloadsStarted) return;
  downloadsStarted = true;
  for (const [id, { file, showVideo }] of Object.entries(manifest.sounds)) {
    if (!showVideo || !file.startsWith("media/")) continue;
    fetch(file, { cache: "no-cache" })
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(response.status))))
      .then((blob) => {
        downloaded.set(file, URL.createObjectURL(blob));
        const media = getAudio(id);
        // Made before the download finished: switch it over, unless it is in use.
        if (media.paused && media.hidden && !media.src.startsWith("blob:")) media.src = downloaded.get(file);
      })
      .catch(() => {}); // the button then loads it from the site as usual
  }
}

async function preloadScenes() {
  if (preloadRunning || FROM_DISK) return;
  preloadRunning = true;
  downloadVideoCues();
  const until = async (test, seconds) => {
    for (let i = 0; i < seconds * 10 && !test(); i++) await new Promise((r) => setTimeout(r, 100));
  };
  const near = (i) => Math.abs(i - Math.max(0, current));
  try {
    for (;;) {
      // Let the scene on screen start first.
      await until(() => !bgYT || bgYT.failed || bgYT.box.classList.contains("shown"), 10);
      if (NEARBY_ONLY) releaseFarScenes(near);
      const next = manifest.scenes
        .map((scene, i) => ({ scene, far: near(i) - (i > current ? 0.5 : 0), i }))
        .filter(({ scene, i }) => !preloaded.has(scene.id) && (!NEARBY_ONLY || near(i) <= 1))
        .sort((a, b) => a.far - b.far)[0];
      if (!next) return;
      const { scene } = next;
      preloaded.add(scene.id);
      const info = getVideoFor(scene);
      const fallback = info && youtubeFallback(info, true);
      const media = [];
      if (fallback) media.push(getBackground(fallback, info.loop !== false));
      for (const id of [...getToySounds(), scene.ambience, ...getSoundsFor(scene)]) {
        if (!id) continue;
        if (ownSongs.has(id)) getAudio(id);
        else if (youtubeFallback(manifest.sounds[id], false)) media.push(getAudio(id));
      }
      await until(() => media.every((m) => m.failed || m.loaded || !m.paused), 12);
    }
  } finally {
    preloadRunning = false;
  }
}

function releaseFarScenes(near) {
  const keep = new Set(manifest.scenes.filter((_, i) => near(i) <= 1)
    .map((scene) => youtubeFallback(getVideoFor(scene), true)?.key));
  for (const [key, media] of pool) {
    if (media === bgYT || keep.has(key)) continue;
    media.destroy();
    pool.delete(key);
  }
  manifest.scenes.forEach((scene, i) => { if (near(i) > 1) preloaded.delete(scene.id); });
}

function showMessage(text) {
  message.classList.remove("toast");
  video.removeAttribute("src");
  video.load();
  message.textContent = text;
  message.hidden = false;
}

video.addEventListener("error", () => {
  if (!video.getAttribute("src")) return;
  const scene = manifest.scenes[current];
  const info = getVideoFor(scene);
  showMessage(`Video not found: ${info.file}\n\nBuild it with:\npython3 scripts/build_media.py ${scene.video}`);
});

// ---- Welcome and thank-you cards ---------------------------------------------------------------

function renderCard(scene) {
  const card = $("card");
  const data = scene.card && manifest.cards[scene.card];
  card.innerHTML = "";
  card.hidden = !data;
  if (!data) return;

  if (data.kicker) card.append(el("div", "card-kicker", data.kicker));
  if (data.eyebrow) card.append(el("div", "card-eyebrow", data.eyebrow));

  const title = el("h2", "card-title");
  title.append(el("span", null, data.titleTop || ""), el("span", null, data.titleBottom || ""));
  card.append(title);

  if (data.lines) {
    const lines = el("div", "card-lines");
    data.lines.forEach((line, i) => {
      if (i) lines.append(document.createElement("br"));
      lines.append(line);
    });
    card.append(lines);
  }
  if (data.starring) {
    const list = el("dl", "card-starring");
    for (const [actor, role] of data.starring) list.append(el("dt", null, actor), el("dd", null, role));
    card.append(list);
  }
  if (data.footer) {
    card.append(el("div", "card-divider", "◆"));
    card.append(el("div", data.starring ? "card-footer green" : "card-footer", data.footer));
  }
}

// ---- Sound cues --------------------------------------------------------------------------------

const pressed = new Set(); // cues whose button has been pressed
const audios = new Map(); // sound id -> HTMLAudioElement
// Music, and the sound of the scene videos, play at this volume so that sound effects, which play at
// full volume, are about 10 dB above them: twice as loud to the ear.
const EFFECTS = 0.32; // 10 dB down, so that "fullVolume" songs are twice as loud against the rest
const MUSIC = 0.4 * EFFECTS;
// A cue's normal volume. "fullVolume" cues (What's New Scooby-Doo, Thriller, the closing songs) play as
// loud as they can. They can go no higher, so everything else is turned down by EFFECTS instead.
const getCueVolume = (id) => {
  const spec = manifest.sounds[id];
  if (spec.fullVolume) return 1;
  if (spec.kind === "music") return MUSIC;
  // In an "effectsOnTop" scene (the thank-yous) the music doesn't make room for an effect, so the
  // effect plays at full volume to be heard over it.
  return manifest.scenes[current]?.effectsOnTop ? 1 : EFFECTS;
};
// A music bed's normal volume. "boost" (in dB) raises one above the others: Celebration's 10 dB
// makes it twice as loud to the ear.
const getBedVolume = (id) => Math.min(1, MUSIC * 10 ** ((manifest.sounds[id].boost || 0) / 20));
const DUCK = 0.25; // video and bed volume, relative to normal, while a sound effect plays
let ambienceId = null; // the current scene's looping music bed, if any

// Returns the media element for a cue: an Audio element, or for a "showVideo" cue (such as a
// theme-song video) a <video> layered over the scene's background while it plays.
function getAudio(id) {
  if (!audios.has(id)) {
    const spec = manifest.sounds[id];
    let audio;
    const own = ownSongs.get(id); // the person's own file for this song (songs.js)
    const fallback = !own && youtubeFallback(spec, false);
    if (own) {
      audio = new Audio(own);
    } else if (fallback) {
      // Cue players sit in a small box in the corner while they play; a "showVideo" cue fills the screen.
      audio = new YTMedia($("yt-cues"), fallback.id, {
        start: fallback.start, end: fallback.end, fade: fallback.fade, levels: fallback.levels, prime: true, className: spec.showVideo ? "yt-cue-video" : "yt-cue",
      });
      audio.addEventListener("soundblocked", () => showToast("Click anywhere to turn the sound on."));
    } else if (isSoundCloud(spec)) {
      audio = new SCMedia($("yt-cues"), spec.source.url);
    } else if (spec.showVideo) {
      audio = el("video", spec.over ? "cue-video overlay" : "cue-video");
      audio.playsInline = true;
      audio.hidden = true;
      audio.src = downloaded.get(spec.file) || spec.file;
      audio.addEventListener("play", () => { audio.hidden = false; });
      // A "hold" cue (the BEWARE video) stays on its last frame until its button is pressed again.
      const hideUnlessHeld = () => { audio.hidden = !(spec.hold && audio.ended); };
      audio.addEventListener("pause", hideUnlessHeld);
      audio.addEventListener("ended", hideUnlessHeld);
      $("video").after(audio);
    } else {
      audio = new Audio(audioUrl(spec) || spec.file);
      // Play only part of a "stream": wait at streamStart, past any silence, and stop at streamEnd.
      if (missingFiles.has(spec.file) && spec.stream) {
        audio.startAt = spec.streamStart || 0;
        audio.addEventListener("loadedmetadata", () => { if (audio.paused) rewind(audio); });
        if (spec.streamEnd) audio.addEventListener("timeupdate", () => { if (audio.currentTime >= spec.streamEnd) stopSound(id); });
      }
    }
    audio.preload = "auto";
    audio.loop = Boolean(manifest.sounds[id].loop);
    // A cue with "stopWith" (Thriller) ends on that sound even when it runs out on its own.
    audio.addEventListener("ended", () => (manifest.sounds[id].stopWith ? finishSound(id) : onSoundStopped(id)));
    audio.addEventListener("error", () => {
      // Forget the broken element so the next click tries the file again (it may be built by then).
      audios.delete(id);
      if (audio.tagName === "VIDEO") audio.remove();
      audio.destroy?.();
      onSoundStopped(id);
      if (ownSongs.delete(id)) return; // YouTube plays it on the next press
      if (!pressed.has(id)) return; // it failed while loading ahead; pressing it tries again
      showToast(FROM_DISK || ["localhost", "127.0.0.1"].includes(location.hostname)
        ? `Sound not built yet: python3 scripts/build_media.py ${id}`
        : "This sound isn't available in the online version.");
    });
    audios.set(id, audio);
  }
  return audios.get(id);
}

// Forget a cue's player, so that the next press makes a new one.
function dropAudio(id) {
  const audio = audios.get(id);
  if (!audio) return;
  if (isPlaying(id)) stopSound(id);
  audios.delete(id);
  audio.destroy?.();
}

// Back to the start. A cue already waiting there isn't moved, as that would only add a delay.
function rewind(audio) {
  const start = audio.startAt || 0;
  if (!start || Math.abs(audio.currentTime - start) > 0.01) audio.currentTime = start;
}

function isPlaying(id) {
  const audio = audios.get(id);
  return Boolean(audio && !audio.paused);
}

// A "hold" cue that has finished and is still showing its last frame.
function isHeld(id) {
  const audio = audios.get(id);
  return Boolean(audio && manifest.sounds[id].hold && audio.ended && !audio.hidden);
}

function isCue(id) {
  return id !== ambienceId;
}

function toggleSound(id) {
  if (isPlaying(id) || isHeld(id)) {
    finishSound(id);
    return;
  }
  pressed.add(id);
  // Only one looping song at a time: starting one ends the other.
  if (manifest.sounds[id].loopToggle) {
    for (const other of audios.keys()) {
      if (other !== id && manifest.sounds[other].loopToggle && isPlaying(other)) stopSound(other);
    }
  }
  const audio = getAudio(id);
  rewind(audio);
  clearInterval(ramps.get(audio)?.timer);
  ramps.delete(audio);
  audio.volume = getCueVolume(id);
  // An "over" cue (the pirate ghost) is see-through and plays over another cue's video, so make
  // sure that one is on screen.
  const under = manifest.sounds[id].over;
  if (under && !isPlaying(under) && !isHeld(under)) toggleSound(under);
  audio.play().then(() => {
    refreshSoundButtons();
    updateVolumes();
    if (manifest.sounds[id].lyrics) startKaraoke(id);
    watchProgress();
  }).catch(() => {});
}

// Stop a cue the way the show ends it: a cue with "stopWith" (Thriller) cuts off on that
// sound (a record scratch), whether it reaches its end or is stopped early.
// The song keeps going until the scratch is heard, so there is no gap between the two.
const finishing = new Set();
function finishSound(id) {
  if (manifest.sounds[id].carryOver) { // applause dies away instead of stopping dead
    const audio = audios.get(id);
    rampVolume(audio, 0);
    setTimeout(() => { if (audio.volume === 0) stopSound(id); }, RAMP_MS + 100);
    return;
  }
  const then = manifest.sounds[id].stopWith;
  if (!then || !manifest.sounds[then]) {
    stopSound(id);
    return;
  }
  if (finishing.has(id)) return;
  finishing.add(id);
  const audio = getAudio(then);
  const cut = () => {
    if (!finishing.delete(id)) return;
    audio.removeEventListener("playing", cut);
    stopSound(id);
  };
  audio.addEventListener("playing", cut);
  setTimeout(cut, 600); // in case the scratch can't start
  audio.currentTime = 0;
  audio.volume = getCueVolume(then);
  audio.play().then(watchProgress).catch(cut);
}

// While cues play, fill each playing button's ring with the share of the cue already played,
// and end "stopWith" cues just before their last moment.
let progressFrame = 0;
function watchProgress() {
  cancelAnimationFrame(progressFrame);
  const step = () => {
    let any = false;
    for (const [id, audio] of audios) {
      if (audio.paused || id === ambienceId) continue;
      any = true;
      if (manifest.sounds[id].stopWith && audio.duration - audio.currentTime < 0.35) finishSound(id);
    }
    for (const button of document.querySelectorAll("[data-sound]")) {
      const audio = audios.get(button.dataset.sound);
      const share = audio && !audio.paused && audio.duration ? audio.currentTime / audio.duration : 0;
      button.style.setProperty("--progress", share.toFixed(4));
    }
    if (any) progressFrame = requestAnimationFrame(step);
  };
  step();
}

function stopSound(id) {
  const audio = audios.get(id);
  if (!audio) return;
  audio.pause();
  rewind(audio);
  if (audio.tagName === "VIDEO") audio.hidden = true;
  onSoundStopped(id);
}

function stopAllSounds({ carryOver = false } = {}) {
  finishing.clear();
  for (const id of [...audios.keys()]) {
    if (carryOver && manifest.sounds[id].carryOver && isPlaying(id)) continue;
    stopSound(id);
  }
  ambienceId = null;
}

function onSoundStopped(id) {
  refreshSoundButtons();
  updateVolumes();
  if (karaoke.soundId === id) stopKaraoke();
}

// Start the scene's music bed (or stop the previous scene's), looping under the video.
function setAmbience(scene) {
  const next = scene.ambience && manifest.sounds[scene.ambience] ? scene.ambience : null;
  if (next === ambienceId) return;
  if (ambienceId) stopSound(ambienceId);
  ambienceId = next;
  if (next) {
    const audio = getAudio(next);
    audio.volume = getBedVolume(next);
    audio.play().catch(() => {});
  }
  updateVolumes();
}

// A scene video's normal volume. A quiet recording ("loudness" on its YouTube source, in LUFS) is
// turned down less, to end up level with the music: -19 LUFS played at MUSIC. "boost" (in dB)
// raises a video above the others, as the countdown's 10 dB does, along with its drum-roll finale.
function getBackgroundVolume(scene) {
  const { source, boost = 0 } = getVideoFor(scene) || {};
  const quiet = bgYT && source?.loudness != null ? -19 - source.loudness : 0;
  return Math.min(1, MUSIC * 10 ** ((quiet + boost) / 20));
}

// Set the video's and the bed's volume: a scene with a bed plays the video quieter. While a
// song plays (a "music" cue such as Thriller) or a "solo" effect (the Phantom stinger), the video
// and the bed are silent; while any other sound effect plays, they drop to DUCK, and so does a
// song. Everything comes back when the cue ends.
// A "keepBackground" cue (BEWARE, the pirate ghost) leaves all of it playing as it was,
// and so does every effect in an "effectsOnTop" scene.
function updateVolumes() {
  const scene = manifest.scenes[current] || {};
  const playing = [...audios.keys()].filter((id) => isCue(id) && isPlaying(id));
  const songs = playing.filter((id) => manifest.sounds[id].kind === "music");
  const effects = scene.effectsOnTop ? [] : playing.filter((id) => manifest.sounds[id].kind !== "music" && !manifest.sounds[id].keepBackground);
  const solo = effects.some((id) => manifest.sounds[id].solo);
  const level = songs.length || solo ? 0 : effects.length ? DUCK : 1;
  const base = ambienceId ? (scene.ambienceVideoVolume ?? 0.3) * MUSIC : getBackgroundVolume(scene);
  rampVolume(bg, base * level);
  const bed = ambienceId && audios.get(ambienceId);
  if (bed) rampVolume(bed, level * getBedVolume(ambienceId));
  for (const id of songs) rampVolume(audios.get(id), (effects.length ? DUCK : 1) * getCueVolume(id));
}

// Move a volume to its target over RAMP_MS. Timed by the clock, not by frames, so it finishes on
// time even when the browser draws few frames (a covered or background window).
const RAMP_MS = 350;
const ramps = new WeakMap(); // media -> { target, timer } of its latest ramp
function rampVolume(media, target) {
  const last = ramps.get(media);
  if (last?.timer && last.target === target) return;
  clearInterval(last?.timer);
  const from = media.volume;
  const began = performance.now();
  const ramp = { target, timer: 0 };
  ramps.set(media, ramp);
  if (from === target) return;
  ramp.timer = setInterval(() => {
    const share = Math.min(1, (performance.now() - began) / RAMP_MS);
    media.volume = from + (target - from) * share;
    if (share === 1) { clearInterval(ramp.timer); ramp.timer = 0; }
  }, 30);
}

let toastTimer = 0;
function showToast(text) {
  message.classList.add("toast");
  message.textContent = text;
  message.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (video.getAttribute("src") || bg !== video) message.hidden = true; }, 3500);
}

function makeSoundButton(id, className, shortcut) {
  const button = el("button", className);
  button.type = "button";
  button.dataset.sound = id;
  if (shortcut) button.append(el("kbd", null, String(shortcut)));
  // The ring fills clockwise as the cue plays, so you can see how long is left.
  button.append(el("span", "ring"), manifest.sounds[id].label);
  button.title = "Play or stop";
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleSound(id);
  });
  // Flag (but never disable) a cue whose file isn't built yet; a click still retries it.
  fileExists(manifest.sounds[id].file).then((ok) => {
    ok = ok || Boolean(youtubeFallback(manifest.sounds[id], false)) || Boolean(manifest.sounds[id].stream) || isSoundCloud(manifest.sounds[id]);
    button.classList.toggle("missing", !ok);
    if (!ok) button.title = `Not built yet: python3 scripts/build_media.py ${id}`;
  });
  return button;
}

// The switch beside a closing song: on, the song starts over when it ends.
function makeLoopButton(id) {
  const spec = manifest.sounds[id];
  const button = el("button", "ctl loop-toggle", "↻ Loop");
  button.type = "button";
  const show = () => {
    button.setAttribute("aria-pressed", String(Boolean(spec.loop)));
    button.title = spec.loop ? "Loops until stopped. Click to play once." : "Plays once. Click to loop.";
  };
  button.addEventListener("click", () => {
    spec.loop = !spec.loop;
    if (audios.has(id)) audios.get(id).loop = spec.loop;
    show();
  });
  show();
  return button;
}

function renderSoundBar(scene) {
  const bar = $("sound-bar");
  bar.innerHTML = "";
  getSoundsFor(scene).forEach((id, i) => {
    const button = makeSoundButton(id, "ctl sound", i < 9 ? i + 1 : null);
    if (!manifest.sounds[id].loopToggle) { bar.append(button); return; }
    const pair = el("div", "loop-pair");
    pair.append(button, makeLoopButton(id));
    bar.append(pair);
  });
  // Bottom left: the cues every scene has, and which scenes the background showing now is for.
  const toys = $("toys");
  toys.innerHTML = "";
  getToySounds().forEach((id) => toys.append(makeSoundButton(id, "ctl sound", manifest.sounds[id].key?.toUpperCase())));
  $("toybox-toggle").hidden = !getToySounds().length;
  const users = manifest.scenes.filter((other) => other.video === scene.video);
  const names = users.map((other) => (other.badge ? other.title : other.id)).join(", ");
  const word = users.every((other) => other.badge) ? "" : users.length > 1 ? "scenes " : "scene ";
  $("bg-scenes").textContent = `Background: ${word}${names}`;
  refreshSoundButtons();
}

function refreshSoundButtons() {
  for (const button of document.querySelectorAll("[data-sound]")) {
    button.classList.toggle("playing", isPlaying(button.dataset.sound) || isHeld(button.dataset.sound));
  }
}

// ---- Karaoke -----------------------------------------------------------------------------------
//
// Two rows, like a karaoke machine: lines alternate between the rows, and each line appears while
// the line before it is still being sung, so singers can read ahead. The sung line's words turn
// gold as they come up. Before the first line, dots count down the last three seconds.

const karaoke = { soundId: null, lines: [], frame: 0, rows: [null, null] };
const lrcCache = new Map();
const LEAD = 4; // seconds a line can show before it starts, after a break in the singing

// Parses LRC text into lines [{ t, end, text, words: [{ text, t }] }], sorted by time. A
// timestamp with no text marks where the previous line ends. Enhanced LRC word times
// ("<mm:ss.xx>word") are used when present; otherwise each word's time is estimated.
function parseLrc(text) {
  const stamp = (m, s) => Number(m) * 60 + Number(s);
  const raw = [];
  for (const row of text.split(/\r?\n/)) {
    let rest = row;
    const times = [];
    let m;
    while ((m = rest.match(/^\s*\[(\d+):(\d+(?:\.\d+)?)\]/))) {
      times.push(stamp(m[1], m[2]));
      rest = rest.slice(m[0].length);
    }
    if (!times.length) continue;
    const words = [];
    for (const part of rest.trim().split(/\s+/)) {
      if (!part) continue;
      // "<start>word" or "<start>word<end>": the end tag stops the fill before a pause.
      const wm = part.match(/^<(\d+):(\d+(?:\.\d+)?)>(.*?)(?:<(\d+):(\d+(?:\.\d+)?)>)?$/);
      if (wm) words.push({ text: wm[3], t: stamp(wm[1], wm[2]), end: wm[4] ? stamp(wm[4], wm[5]) : null });
      else words.push({ text: part.replace(/<[^>]*>/g, ""), t: null, end: null });
    }
    for (const t of times) raw.push({ t, words: words.filter((w) => w.text).map((w) => ({ ...w })) });
  }
  raw.sort((x, y) => x.t - y.t);
  const lines = [];
  raw.forEach((line, i) => {
    if (!line.words.length) return; // a break: only ends the previous line
    const next = raw[i + 1];
    const end = Math.min(next ? next.t : line.t + 6, line.t + 10);
    lines.push({ t: line.t, end, text: line.words.map((w) => w.text).join(" "), words: line.words });
  });
  // Estimate missing word times, spreading the line's sung time by word length.
  for (const line of lines) {
    const sung = Math.max(0.4, Math.min(line.end - 0.15, line.t + 0.32 * line.text.length) - line.t);
    const total = line.words.reduce((n, w) => n + w.text.length + 1, 0);
    let at = 0;
    line.words.forEach((w, i) => {
      if (w.t == null) w.t = line.t + (sung * at) / total;
      at += w.text.length + 1;
      if (w.end == null && i === line.words.length - 1) w.end = Math.min(line.end, line.t + sung);
    });
    line.words.forEach((w, i) => { if (w.end == null) w.end = line.words[i + 1].t; });
  }
  return lines;
}

function loadLyrics(id) {
  const file = manifest.sounds[id].lyrics.file;
  if (!lrcCache.has(file)) {
    const text = FROM_DISK
      ? Promise.resolve(window.PLAY_BUNDLE?.lyrics?.[file] || "")
      : fetch(file).then((r) => (r.ok ? r.text() : ""));
    lrcCache.set(file, text.then(parseLrc).catch(() => []));
    // Retry next time if the file isn't there yet (it may be saved from the lyrics timer).
    lrcCache.get(file).then((lines) => lines.length || lrcCache.delete(file));
  }
  return lrcCache.get(file);
}

async function startKaraoke(id) {
  const lines = await loadLyrics(id);
  // No lyrics file yet, or a scene that plays the song without the sing-along ("karaoke": false).
  if (!isPlaying(id) || !lines.length || manifest.scenes[current]?.karaoke === false) return;
  stopKaraoke();
  Object.assign(karaoke, { soundId: id, lines, rows: [null, null] });
  $("karaoke").hidden = false;
  karaoke.frame = requestAnimationFrame(tickKaraoke);
}

function stopKaraoke() {
  cancelAnimationFrame(karaoke.frame);
  karaoke.soundId = null;
  $("karaoke").hidden = true;
  for (const row of document.querySelectorAll(".karaoke-row")) row.innerHTML = "";
  $("karaoke-lead").textContent = "";
}

function fillRow(rowEl, line) {
  rowEl.innerHTML = "";
  if (!line) return;
  line.words.forEach((w, i) => {
    if (i) rowEl.append(" ");
    const word = el("span", "word", w.text);
    word.dataset.text = w.text;
    rowEl.append(word);
  });
  rowEl.classList.remove("enter");
  void rowEl.offsetWidth; // restart the entry animation
  rowEl.classList.add("enter");
}

// When line j may first appear: while line j-1 is sung, but no more than LEAD seconds early.
function showFrom(lines, j) {
  return Math.max(j > 0 ? lines[j - 1].t : -Infinity, lines[j].t - LEAD);
}

function tickKaraoke() {
  const id = karaoke.soundId;
  if (!id) return;
  const audio = audios.get(id);
  const now = audio.currentTime + (manifest.sounds[id].lyrics.offset || 0);
  const { lines } = karaoke;
  const rowEls = document.querySelectorAll(".karaoke-row");

  for (let r = 0; r < 2; r++) {
    // The row's line: the first line of this row's parity that hasn't finished yet.
    let j = lines.findIndex((line, k) => k % 2 === r && line.end > now);
    if (j >= 0 && now < showFrom(lines, j)) j = -1;
    if (j !== karaoke.rows[r]) {
      karaoke.rows[r] = j;
      fillRow(rowEls[r], j >= 0 ? lines[j] : null);
    }
    if (j < 0) continue;
    const words = rowEls[r].querySelectorAll(".word");
    lines[j].words.forEach((w, i) => {
      const p = Math.min(1, Math.max(0, (now - w.t) / Math.max(0.05, w.end - w.t)));
      words[i].style.setProperty("--p", p.toFixed(3));
      words[i].classList.toggle("active", p > 0 && p < 1);
    });
    rowEls[r].classList.toggle("singing", now >= lines[j].t);
  }

  // Lead-in dots for the first line, and after a long break.
  const nextLine = lines.find((line) => line.t > now);
  const prev = lines.filter((line) => line.t <= now).pop();
  const wait = nextLine ? nextLine.t - now : Infinity;
  const afterBreak = !prev || now - prev.end > 2;
  $("karaoke-lead").textContent = afterBreak && wait <= 3 ? "● ".repeat(Math.ceil(wait)).trim() : "";

  karaoke.frame = requestAnimationFrame(tickKaraoke);
}

// ---- Controls ----------------------------------------------------------------------------------

function toggleMute() {
  video.muted = !video.muted;
  if (bgYT) bgYT.muted = video.muted;
  $("mute").textContent = video.muted ? "Unmute" : "Mute";
}

// Hide the controls and cursor after a few seconds without mouse movement.
function wakeControls() {
  player.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => player.classList.add("idle"), 2500);
}

$("prev").addEventListener("click", () => showScene(current - 1));
$("next").addEventListener("click", () => showScene(current + 1));
$("mute").addEventListener("click", toggleMute);

// The toy box opens and closes, and stays that way across reloads. Its keys work either way.
function setToybox(open) {
  $("toys").hidden = !open;
  $("toybox-toggle").setAttribute("aria-expanded", String(open));
  localStorage.setItem("toybox", open ? "open" : "closed");
}
setToybox(localStorage.getItem("toybox") !== "closed");
$("toybox-toggle").addEventListener("click", () => setToybox($("toys").hidden));

// Brightness: a CSS filter on the video, remembered across reloads. Cards and lyrics aren't affected.
const brightness = $("brightness");
function applyBrightness(value) {
  video.style.filter = $("yt-bg").style.filter = Number(value) === 1 ? "" : `brightness(${value})`;
}
brightness.value = localStorage.getItem("brightness") || "1";
applyBrightness(brightness.value);
brightness.addEventListener("input", () => {
  applyBrightness(brightness.value);
  localStorage.setItem("brightness", brightness.value);
});
// Keep arrow keys on the slider from also changing the scene.
brightness.addEventListener("keydown", (event) => event.stopPropagation());
player.addEventListener("mousemove", wakeControls);

document.addEventListener("keydown", (event) => {
  if (player.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest?.(".scene") && (event.key === "Enter" || event.key === " ")) return;
  const soundIds = getSoundsFor(manifest.scenes[current] || {});
  switch (event.key) {
    case "ArrowLeft": showScene(current - 1); break;
    case "ArrowRight": showScene(current + 1); break;
    case "Escape":
      // The Esc that just exited browser full screen shouldn't also close the mini player.
      if (Date.now() - lastFullscreenExit < 400) break;
      if (mode === "full") setMode("mini");
      else closePlayer();
      break;
    case " ": bg.paused ? bg.play() : bg.pause(); break;
    case "m": case "M": toggleMute(); break;
    case "t": case "T": setToybox($("toys").hidden); break;
    case "f": case "F": setMode(mode === "mini" ? "full" : "mini"); break;
    default:
      for (const id of getToySounds()) {
        if (event.key.toLowerCase() !== manifest.sounds[id].key) continue;
        if (!event.repeat) toggleSound(id);
        event.preventDefault();
        return;
      }
      if (/^[1-9]$/.test(event.key) && soundIds[Number(event.key) - 1]) {
        toggleSound(soundIds[Number(event.key) - 1]);
        break;
      }
      return;
  }
  event.preventDefault();
  wakeControls();
});

// ---- Start -------------------------------------------------------------------------------------

(FROM_DISK ? loadBundle().then((bundle) => bundle.manifest) : fetch("scenes.json", { cache: "no-cache" }).then((r) => r.json()))
  .then((data) => {
    manifest = { sounds: {}, cards: {}, ...data };
    // A "variantOf" sound plays another sound's file with its own settings (Thriller without
    // lyrics); a null setting, such as "lyrics": null, turns that setting off.
    for (const [id, spec] of Object.entries(manifest.sounds)) {
      const base = spec.variantOf && manifest.sounds[spec.variantOf];
      if (!base) continue;
      const merged = { ...base, ...spec };
      for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key];
      manifest.sounds[id] = merged;
    }
    if (data.title) {
      $("play-title").textContent = data.title;
      document.title = `${data.title} · Scenes`;
    }
    return Promise.all([checkMissing(), loadOwnSongs()]);
  })
  .then(() => {
    const data = manifest;
    renderList();
    preloadScenes();
    // Rehearsal links: #scene=<id> opens the player on that scene, &mode=mini uses the mini
    // player, and &sound=<id> starts a cue. Browsers block automatic full screen here.
    const params = new URLSearchParams(location.hash.slice(1));
    const index = data.scenes.findIndex((s) => s.id === params.get("scene"));
    if (index >= 0) {
      player.hidden = false;
      if (params.get("mode") === "mini") setMode("mini");
      showScene(index);
      const sound = params.get("sound");
      if (sound && manifest.sounds[sound] && sound !== data.scenes[index].autoplay) toggleSound(sound);
    }
  })
  .catch((err) => {
    $("scene-list").textContent =
      `Could not load the scene list (${err.message || err}). See the README.`;
  });
