// SoundCloud fallback for the public copy of the site, like youtube.js: a cue whose source is a
// SoundCloud track (Fog Horn) plays in SoundCloud's own embedded player when its built file isn't
// on the server. SCMedia has the same small part of the HTMLMediaElement interface as YTMedia.

let scApi = null;
function loadSoundCloud() {
  scApi ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://w.soundcloud.com/player/api.js";
    script.onload = () => resolve(window.SC);
    script.onerror = () => { scApi = null; reject(new Error("SoundCloud is unavailable")); };
    document.head.append(script);
  });
  return scApi;
}

class SCMedia extends EventTarget {
  constructor(host, url) {
    super();
    this.paused = true;
    this.duration = NaN;
    this._volume = 1;
    this._time = 0;
    this._priming = false;
    this.box = document.createElement("div");
    this.box.className = "yt-box yt-cue";
    const frame = document.createElement("iframe");
    frame.allow = "autoplay";
    frame.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}`;
    this.box.append(frame);
    host.append(this.box);
    this.ready = loadSoundCloud().then((SC) => new Promise((resolve) => {
      const widget = this.widget = SC.Widget(frame);
      const events = SC.Widget.Events;
      widget.bind(events.READY, () => {
        widget.getDuration((ms) => { this.duration = ms / 1000; });
        resolve();
        if (this.paused) this._prime();
      });
      widget.bind(events.PLAY_PROGRESS, (event) => {
        if (this._priming) { this._rewind(); return; }
        if (this.paused) return;
        if (!this._time) this.dispatchEvent(new Event("playing"));
        this._time = event.currentPosition / 1000;
      });
      widget.bind(events.FINISH, () => {
        if (this.paused) return;
        this.paused = true;
        this._rewind();
        this.dispatchEvent(new Event("ended"));
      });
      widget.bind(events.ERROR, () => this._fail());
    }));
    this.ready.catch(() => this._fail());
  }

  _fail() {
    this.paused = true;
    this.dispatchEvent(new Event("error"));
  }

  // Load the sound by playing it silently for a moment, so the first press is heard at once.
  _prime() {
    this._priming = true;
    this.widget.setVolume(0);
    this.widget.play();
  }

  _rewind() {
    this._priming = false;
    this._time = 0;
    this.widget.pause();
    this.widget.seekTo(0);
  }

  get currentTime() { return this._time; }
  set currentTime(value) {
    if (value === 0 && this._time === 0) return; // already at the start
    this._time = value;
    this.widget?.seekTo(value * 1000);
  }
  get volume() { return this._volume; }
  set volume(value) {
    this._volume = Math.min(1, Math.max(0, value));
    if (!this._priming) this.widget?.setVolume(Math.round(this._volume * 100));
  }

  play() {
    this.paused = false;
    return this.ready.then(() => {
      if (this.paused) return;
      if (this._priming) { this._priming = false; this.widget.seekTo(0); }
      this.widget.setVolume(Math.round(this._volume * 100));
      this.widget.play();
    });
  }

  pause() {
    this.paused = true;
    if (this.widget) this._rewind();
  }

  destroy() {
    this.paused = true;
    this.box.remove();
  }
}
