// The person's own song files. YouTube's player has a maximum volume, so a loud song ("fullVolume"
// in scenes.json) can play from a file picked on this computer instead, which can be made louder.
// The file is kept in this browser (IndexedDB) and is never uploaded or added to the site.
// Each cue's section is cut, faded, raised to LOUD_TARGET and limited once, when the file is
// picked; the result then plays like any built sound. Without a file, YouTube plays as before.

const LOUD_TARGET = -8; // LUFS; YouTube plays songs at about -13 to -14
const LOUD_CEILING = 0.95; // highest sample after limiting
const RENDER_VERSION = 1; // raise it when the processing changes, to redo saved songs

const ownSongs = new Map(); // cue id -> address of its processed audio

// ---- Storage -----------------------------------------------------------------------------------

function openSongStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("scooby-songs", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("songs");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function songStore(mode, run) {
  const db = await openSongStore();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("songs", mode);
      const request = run(tx.objectStore("songs"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const readSong = (id) => songStore("readonly", (s) => s.get(id));
const saveSong = (id, record) => songStore("readwrite", (s) => s.put(record, id));
const deleteSong = (id) => songStore("readwrite", (s) => s.delete(id));

// ---- Making a section loud ---------------------------------------------------------------------

// Loudness in LUFS (ITU-R BS.1770: K-weighting, 400 ms blocks, quiet blocks left out).
async function measureLoudness(buffer) {
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const shelf = new BiquadFilterNode(ctx, { type: "highshelf", frequency: 1500, gain: 4 });
  const low = new BiquadFilterNode(ctx, { type: "highpass", frequency: 38, Q: -6 });
  source.connect(shelf).connect(low).connect(ctx.destination);
  source.start();
  const weighted = await ctx.startRendering();
  const size = Math.round(0.4 * buffer.sampleRate);
  const blocks = [];
  for (let at = 0; at + size <= weighted.length; at += size >> 2) {
    let power = 0;
    for (let c = 0; c < weighted.numberOfChannels; c++) {
      const data = weighted.getChannelData(c);
      let sum = 0;
      for (let i = at; i < at + size; i++) sum += data[i] * data[i];
      power += sum / size;
    }
    blocks.push(power);
  }
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const lufs = (power) => -0.691 + 10 * Math.log10(power);
  const heard = blocks.filter((p) => lufs(p) > -70);
  if (!heard.length) return -Infinity;
  const gate = mean(heard) / 10;
  return lufs(mean(heard.filter((p) => p > gate)));
}

// Raise every channel by "gain" and hold peaks under LOUD_CEILING. The gain starts to drop 5 ms
// before a peak and recovers over about 100 ms, so peaks are turned down rather than clipped.
function limit(channels, gain, rate) {
  const length = channels[0].length;
  const ahead = Math.round(0.005 * rate);
  const recover = 1 - Math.exp(-1 / (0.1 * rate));
  const need = new Float32Array(length + ahead).fill(1);
  let g = 1;
  for (let i = 0; i < length; i++) {
    let peak = 0;
    for (const data of channels) peak = Math.max(peak, Math.abs(data[i]) * gain);
    g = Math.min(peak > LOUD_CEILING ? LOUD_CEILING / peak : 1, g + (1 - g) * recover);
    need[i] = g;
  }
  // The lowest gain needed from here to "ahead" samples on, then its average over the last "ahead".
  const lowest = new Float32Array(length);
  const queue = new Int32Array(length + ahead);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < length + ahead; i++) {
    while (tail > head && need[queue[tail - 1]] >= need[i]) tail--;
    queue[tail++] = i;
    if (i < ahead) continue;
    while (queue[head] < i - ahead) head++;
    lowest[i - ahead] = need[queue[head]];
  }
  const out = channels.map(() => new Float32Array(length));
  let sum = lowest[0] * (ahead + 1);
  for (let i = 0; i < length; i++) {
    if (i) sum += lowest[i] - lowest[Math.max(0, i - ahead - 1)];
    const by = gain * (sum / (ahead + 1));
    channels.forEach((data, c) => { out[c][i] = Math.max(-1, Math.min(1, data[i] * by)); });
  }
  return out;
}

function toBuffer(channels, rate) {
  const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: rate });
  channels.forEach((data, c) => buffer.copyToChannel(data, c));
  return buffer;
}

function toWav(channels, rate) {
  const count = channels.length;
  const length = channels[0].length;
  const view = new DataView(new ArrayBuffer(44 + length * count * 2));
  const text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + length * count * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, length * count * 2, true);
  let at = 44;
  for (let i = 0; i < length; i++) {
    for (const data of channels) { view.setInt16(at, Math.round(data[i] * 32767), true); at += 2; }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

// Cut a cue's section out of the decoded song, make it loud, and fade its end as the cue asks.
async function renderCue(song, start, spec) {
  const rate = song.sampleRate;
  const from = Math.min(song.length - 1, Math.round(start * rate));
  const to = spec.duration ? Math.min(song.length, from + Math.round(spec.duration * rate)) : song.length;
  const cut = [];
  for (let c = 0; c < Math.min(2, song.numberOfChannels); c++) cut.push(song.getChannelData(c).slice(from, to));
  // Limiting takes a little loudness away, so measure and raise again until it is there.
  let gain = 1;
  let out = cut;
  for (let round = 0; round < 4; round++) {
    const short = LOUD_TARGET - await measureLoudness(toBuffer(out, rate));
    if (!Number.isFinite(short)) throw new Error("silent");
    if (Math.abs(short) < 0.2) break;
    gain *= 10 ** (short / 20);
    out = limit(cut, gain, rate);
  }
  const fade = Math.round((spec.fadeOut || 0) * rate);
  for (const data of out) {
    for (let i = 0; i < fade && i < data.length; i++) data[data.length - 1 - i] *= i / fade;
  }
  return toWav(out, rate);
}

// ---- Songs and their cues ----------------------------------------------------------------------

// The songs a file can be picked for, and the cues that play each one: What's New Scooby-Doo has
// two, the chase and the thank-you slide.
const getOwnSongIds = () => Object.keys(manifest.sounds).filter((id) => {
  const spec = manifest.sounds[id];
  return spec.kind === "music" && spec.fullVolume && !spec.variantOf;
});
const getSongCues = (id) => Object.keys(manifest.sounds).filter((cue) => cue === id || manifest.sounds[cue].variantOf === id);
const getCueSettings = (id) => JSON.stringify([RENDER_VERSION, LOUD_TARGET, ...getSongCues(id).map((cue) =>
  [cue, manifest.sounds[cue].duration, manifest.sounds[cue].fadeOut])]);

async function renderSong(id, record) {
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const song = await ctx.decodeAudioData(await record.file.arrayBuffer());
  // A file that is already just the wanted part is too short for the usual start point.
  if (record.start == null || record.start > song.duration - 3) {
    // "ownFile" gives the start point in the family's own recording, known by its length.
    const { start = 0, ownFile } = manifest.sounds[id];
    const usual = ownFile && Math.abs(song.duration - ownFile.length) < 1 ? ownFile.start : start;
    record.start = usual < song.duration - 3 ? usual : 0;
  }
  record.cues = {};
  for (const cue of getSongCues(id)) record.cues[cue] = await renderCue(song, record.start, manifest.sounds[cue]);
  record.settings = getCueSettings(id);
  return record;
}

function useSong(id, record) {
  for (const cue of getSongCues(id)) {
    dropAudio(cue);
    if (ownSongs.has(cue)) URL.revokeObjectURL(ownSongs.get(cue));
    ownSongs.delete(cue);
    if (record) ownSongs.set(cue, URL.createObjectURL(record.cues[cue]));
  }
}

// At start-up: use the songs saved in this browser.
async function loadOwnSongs() {
  for (const id of getOwnSongIds()) {
    try {
      const record = await readSong(id);
      if (!record) continue;
      if (record.settings !== getCueSettings(id)) await saveSong(id, await renderSong(id, record));
      useSong(id, record);
    } catch {} // YouTube plays it instead
  }
}

// ---- The "Your songs" window -------------------------------------------------------------------

const formatTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
function parseTime(text) {
  const parts = text.trim().split(":").map(Number);
  if (!text.trim() || parts.length > 2 || parts.some((n) => !(n >= 0))) return null;
  return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
}

const songPreview = new Audio();
let previewCue = null;

function songRow(id) {
  const row = el("div", "song-row");
  const status = el("div", "song-status");
  status.setAttribute("role", "status");
  const pick = el("label", "chip song-pick");
  const input = el("input");
  input.type = "file";
  input.accept = "audio/*,.mp3,.m4a,.wav,.flac,.ogg";
  const pickText = el("span");
  pick.append(pickText, input);
  const startLabel = el("label", "song-start", "Starts at ");
  const startInput = el("input");
  startInput.type = "text";
  startInput.inputMode = "decimal";
  startLabel.append(startInput);
  const test = el("button", "chip");
  test.type = "button";
  const remove = el("button", "chip", "Remove");
  remove.type = "button";
  const tools = el("div", "song-tools");
  tools.append(pick, startLabel, test, remove);
  row.append(el("div", "song-name", manifest.sounds[id].label), status, tools);

  let record = null;
  const refresh = (note) => {
    pickText.textContent = record ? "Change file" : "Choose file";
    status.textContent = note || (record ? `Playing from your file: ${record.name}` : "Playing from YouTube");
    for (const node of [startLabel, test, remove]) node.hidden = !record;
    if (record) startInput.value = formatTime(record.start);
    test.textContent = previewCue === id && !songPreview.paused ? "Stop" : "Listen";
  };
  const apply = async (next) => {
    songPreview.pause();
    row.inert = true;
    status.textContent = "Getting the song ready…";
    try {
      await renderSong(id, next);
      await saveSong(id, next);
      navigator.storage?.persist?.().catch(() => {});
      record = next;
      useSong(id, record);
      refresh();
    } catch (err) {
      refresh(err?.name === "QuotaExceededError"
        ? "There isn't enough space in this browser to keep that file."
        : "That file couldn't be used. Try an MP3, M4A or WAV that isn't copy-protected.");
    }
    row.inert = false;
  };

  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    if (file) apply({ name: file.name, file, start: null });
  });
  startInput.addEventListener("change", () => {
    const start = parseTime(startInput.value);
    if (start == null) refresh("Type the start as minutes and seconds, such as 3:34.6.");
    else apply({ ...record, start });
  });
  test.addEventListener("click", () => {
    if (previewCue === id && !songPreview.paused) { songPreview.pause(); return; }
    songPreview.pause();
    previewCue = id;
    songPreview.src = ownSongs.get(id);
    songPreview.play().catch(() => refresh("That file couldn't be played."));
  });
  for (const type of ["playing", "pause", "ended"]) songPreview.addEventListener(type, () => refresh());
  remove.addEventListener("click", async () => {
    songPreview.pause();
    await deleteSong(id).catch(() => {});
    record = null;
    useSong(id, null);
    refresh();
  });
  refresh();
  readSong(id).then((saved) => { if (saved && !record && ownSongs.has(id)) { record = saved; refresh(); } }).catch(() => {});
  return row;
}

function showSongs() {
  const list = $("song-list");
  if (!list.childElementCount) list.append(...getOwnSongIds().map(songRow));
  $("songs").showModal();
}
$("songs-open").addEventListener("click", showSongs);
$("songs-close").addEventListener("click", () => $("songs").close());
$("songs").addEventListener("close", () => songPreview.pause());
