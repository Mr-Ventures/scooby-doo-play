// YouTube fallback for the public copy of the site. The built videos and sounds stay on the
// family's computer (they are never published), so when a file isn't there the site plays the
// same section straight from YouTube with its official embedded player instead.
//
// YTMedia wraps one embedded player in the small part of the HTMLMediaElement interface that
// app.js uses: play(), pause(), currentTime, duration, paused, volume, muted, loop, and the
// "ended" and "error" events. currentTime and duration count from the section's start.

const YT_API = new Promise((resolve) => {
  const previous = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => {
    previous?.();
    resolve(window.YT);
  };
  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  document.head.append(script);
});

// The 11-character id of a YouTube watch or short link, or null for any other URL.
function youtubeId(url) {
  const m = String(url || "").match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

// Browsers may refuse to start a video with sound when the click that asked for it was a while
// ago (the player loads first). Such a player is started muted instead, and the next click or
// key press anywhere on the page turns its sound on.
const mutedForAutoplay = new Set();
function restoreSound() {
  for (const media of mutedForAutoplay) {
    if (!media.paused && !media._muted) media.player?.unMute?.();
  }
  mutedForAutoplay.clear();
}
document.addEventListener("pointerdown", restoreSound, true);
document.addEventListener("keydown", restoreSound, true);

class YTMedia extends EventTarget {
  // host: element the player goes in. options: start and end in seconds (end optional), loop, and
  // levels: the volume (0 to 100) for each second of the video from 0:00, which evens out loud and
  // quiet parts and different videos. One number sets the whole video's volume.
  constructor(host, videoId, { start = 0, end = null, fade = 0, loop = false, className = "", levels = null, prime = false, background = false } = {}) {
    super();
    this.videoId = videoId;
    this.start = start;
    this.end = end;
    this.fade = fade; // seconds of fade-out before "end"
    this.loop = loop;
    this.levels = levels == null ? null : [].concat(levels);
    this.prime = prime;
    // A background keeps its place when paused, and stop() sets it resting: muted and unseen,
    // playing on at quarter speed. YouTube shows its pause symbol for a few seconds after a paused
    // player starts and after a jump, so a background picks up from wherever it is. Only a video
    // used from 0:00 (the countdown, the Warner Bros. intro) jumps back to begin at its beginning.
    this.background = background;
    this.fromTop = start === 0;
    this.resting = false;
    this.started = false; // played since it last rested
    this.loaded = false; // true once it is waiting at its start, ready to play at once
    this.paused = true;
    this.preload = "auto";
    this.failed = false;
    this._volume = 1;
    this._muted = false;
    this._pending = 0; // section time to seek to before the next play
    this._seek = true; // seek before the next play (the first play, or after currentTime is set)
    this.box = document.createElement("div");
    this.box.className = `yt-box ${className}`.trim();
    const slot = document.createElement("div");
    this.box.append(slot);
    host.append(this.box);

    this.ready = YT_API.then((YT) => new Promise((resolve) => {
      this.player = new YT.Player(slot, {
        videoId,
        width: "100%",
        height: "100%",
        playerVars: {
          start: Math.floor(start), autoplay: 0, controls: 0, disablekb: 1, fs: 0,
          iv_load_policy: 3, cc_load_policy: 0, playsinline: 1, rel: 0, modestbranding: 1,
        },
        events: {
          onReady: () => {
            this._applyVolume();
            resolve(this.player);
            if (this.prime && this.paused) this._primeNow();
          },
          onStateChange: (event) => this._onState(event.data),
          onError: () => {
            this.failed = true;
            this.paused = true;
            this.box.classList.remove("on");
            this.dispatchEvent(new Event("error"));
            resolve(this.player);
          },
        },
      });
    }));
    this._timer = setInterval(() => { this._followLevels(); this._checkEnd(); }, 200);
  }

  // The player's own clock. Just after a seek it can still report the old position (the end of a
  // song that is being replayed), so until it moves this gives the place it was sent to.
  _clock() {
    const t = this.player?.getCurrentTime?.();
    if (this._sentTo == null || typeof t !== "number") return t;
    if (Math.abs(t - this._sentTo) > 2 && Date.now() - this._sentAt < 5000) return this._sentTo;
    this._sentTo = null;
    return t;
  }

  _seekTo(time) {
    this._sentTo = time;
    this._sentAt = Date.now();
    this.player.seekTo(time, true);
  }

  get currentTime() {
    const t = this._clock();
    return typeof t === "number" ? Math.max(0, t - this.start) : this._pending;
  }

  set currentTime(value) {
    // Already waiting at the start: seeking again would only add a delay.
    if (this.prime && value === 0 && this.paused && !this._seek) return;
    this._pending = value;
    this._seek = true;
  }

  // NaN until the player knows the video's length, like a media element before its metadata.
  get duration() {
    if (this.end != null) return this.end - this.start;
    const total = this.player?.getDuration?.();
    return total ? total - this.start : NaN;
  }

  get volume() { return this._volume; }
  set volume(value) { this._volume = Math.min(1, Math.max(0, value)); this._applyVolume(); }
  get muted() { return this._muted; }
  set muted(value) { this._muted = Boolean(value); this._applyVolume(); }

  _applyVolume() {
    if (!this.player?.setVolume) return;
    this._sent = this._playerVolume();
    this.player.setVolume(this._sent);
    // YouTube's player keeps a faint sound at volume 0, so mute it to make it silent.
    if (this._muted || this.resting || this._sent === 0) this.player.mute(); else this.player.unMute();
  }

  // "prime": load the section by playing it muted for a moment, then wait paused at its first
  // sound, so a short effect is heard as soon as its button is pressed.
  _primeNow() {
    this._priming = true;
    this.player.mute();
    this.player.seekTo(this.start, true);
    this.player.playVideo();
  }

  // Go back to the section's start while paused, ready for the next play.
  _rewind() {
    this._seekTo(this.start);
    this.player.pauseVideo();
    this._pending = 0;
    this._seek = false;
    this.loaded = true;
  }

  _rest() {
    this.started = false;
    this.resting = true;
    this.player.mute();
    this.player.setPlaybackRate(0.25);
    if (this.fromTop || this._restedLong()) this._seekTo(this.start);
    this.player.playVideo();
    this._pending = 0;
    this._seek = false;
    this.loaded = true;
  }

  // While resting, stay near the start, in the part that is already loaded.
  _restedLong() {
    const t = this._clock() - this.start;
    return !(t >= 0 && t < (this.fromTop ? 6 : 60));
  }

  // Leave the resting state. The player may never stop "playing", so watch it rather than wait
  // for an event before saying that it plays.
  _wake() {
    this.resting = false;
    this.player.setPlaybackRate(1);
    if (this.fromTop) this._seekTo(this.start);
    clearInterval(this._wakeCheck);
    const check = () => {
      const t = this.player.getCurrentTime();
      const playing = this.player.getPlayerState() === 1 && (!this.fromTop || t < 3);
      if (!playing && !this.paused) return;
      clearInterval(this._wakeCheck);
      if (!this.paused) this.dispatchEvent(new Event("playing"));
    };
    this._wakeCheck = setInterval(check, 30);
    check();
  }

  // The volume to send to the player: ours, times the level for this moment of the video.
  _playerVolume() {
    let level = 100;
    if (this.levels) {
      const t = this._seek ? this.start + this._pending : this._clock() || this.start;
      const at = Math.min(this.levels.length - 1, Math.max(0, t));
      const i = Math.floor(at);
      const next = this.levels[Math.min(i + 1, this.levels.length - 1)];
      level = this.levels[i] + (next - this.levels[i]) * (at - i);
    }
    if (this.fade && this.end != null && !this._seek) {
      level *= Math.min(1, Math.max(0, (this.end - (this._clock() ?? this.start)) / this.fade));
    }
    return Math.round(this._volume * level);
  }

  // Only sets the volume: unmuting here would undo the muted start in _ensureStarted.
  _followLevels() {
    if (this.paused || !(this.fade || this.levels?.length > 1) || !this.player?.setVolume) return;
    const volume = this._playerVolume();
    if (volume !== this._sent) this.player.setVolume(this._sent = volume);
  }

  play() {
    if (this.failed) return Promise.reject(new Error("YouTube video unavailable"));
    this.paused = false;
    this.started = true;
    this.box.classList.add("on");
    return this.ready.then(() => {
      if (this.paused || this.failed) return;
      this._priming = false;
      if (this.resting) this._wake();
      else if (this._seek) this._seekTo(this.start + this._pending);
      this._seek = false;
      this._pending = 0;
      this._applyVolume();
      this.player.playVideo();
      clearTimeout(this._startCheck);
      this._checks = 0;
      this._startCheck = setTimeout(() => this._ensureStarted(), 1000);
    });
  }

  // If the browser blocked playback with sound, play muted and wait for the next click.
  _ensureStarted() {
    if (this.paused || this.failed || !this.player?.getPlayerState) return;
    const state = this.player.getPlayerState();
    if (state === 1) return; // playing
    // Still loading (unstarted or buffering): a new player can take a few seconds to start.
    if ((state === -1 || state === 3) && ++this._checks < 8) {
      this._startCheck = setTimeout(() => this._ensureStarted(), 1000);
      return;
    }
    this.player.mute();
    this.player.playVideo();
    mutedForAutoplay.add(this);
    this.dispatchEvent(new Event("soundblocked"));
  }

  pause() {
    clearTimeout(this._startCheck);
    mutedForAutoplay.delete(this);
    this.paused = true;
    this.box.classList.remove("on");
    this.player?.pauseVideo?.();
    if (this.prime && !this.background && this.player?.seekTo) this._rewind();
  }

  stop() {
    if (!this.background) { this.pause(); return; }
    clearTimeout(this._startCheck);
    mutedForAutoplay.delete(this);
    this.paused = true;
    this.box.classList.remove("on");
    if (this.player?.seekTo && !this.failed) this._rest();
  }

  destroy() {
    clearInterval(this._timer);
    clearInterval(this._wakeCheck);
    clearTimeout(this._startCheck);
    mutedForAutoplay.delete(this);
    this.paused = true;
    try { this.player?.destroy?.(); } catch {}
    this.box.remove();
  }

  _onState(state) {
    // Turn off YouTube's automatic captions, which would show over the scene.
    if (state === 1) { try { this.player.unloadModule("captions"); this.player.unloadModule("cc"); } catch {} }
    if (state === 1 && this._priming) {
      this._priming = false;
      if (this.background) { this._rest(); return; }
      this.player.pauseVideo();
      this._rewind();
      return;
    }
    if (this.resting) {
      if (state === 0) { this._seekTo(this.start); this.player.playVideo(); }
      return;
    }
    if (state === 1 && !this.paused) this.dispatchEvent(new Event("playing"));
    if (state === 0) this._reachedEnd(); // YT.PlayerState.ENDED
  }

  _checkEnd() {
    if (this.resting && this._restedLong()) this._seekTo(this.start);
    if (this.paused || this.end == null || !this.player?.getCurrentTime) return;
    if (this._clock() >= this.end) this._reachedEnd();
  }

  _reachedEnd() {
    if (this.paused) return;
    if (this.loop) {
      this._seekTo(this.start);
      this.player.playVideo();
      return;
    }
    this.paused = true;
    this.player.pauseVideo();
    if (this.prime && !this.background) this._rewind();
    this.box.classList.remove("on");
    this.dispatchEvent(new Event("ended"));
  }
}
