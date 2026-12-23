// The film-leader countdown over the 1969 opening, for the public copy of the site. The built
// countdown.mp4 has its own; online the opening plays from YouTube, and this draws the numbers.
//
// The count shows in a gold-framed corner box from the first second, timed to reach `fullAt` just
// as the opening ends. It then fills the screen for the last seconds, over a drum
// roll that builds to a crash at zero, with a click on each number.

class LeaderCountdown {
  // host: element to draw in. media: the playing background. main: the "main" entry in scenes.json.
  constructor(host, media, main, getVolume) {
    this.media = media;
    this.fullAt = main.fullAt ?? 10;
    this.length = main.length; // seconds, until the player knows the video's own length
    this.getVolume = getVolume;
    this.endedAt = 0;
    this.last = null;
    this.box = document.createElement("div");
    this.box.className = "leader";
    this.box.innerHTML = '<div class="leader-film"><div class="leader-sweep"></div><div class="leader-cross"></div>'
      + '<div class="leader-ring"></div><div class="leader-ring inner"></div><div class="leader-num"></div></div>';
    this.number = this.box.querySelector(".leader-num");
    host.append(this.box);
    this._ended = () => { this.endedAt = performance.now(); this.update(); };
    media.addEventListener("ended", this._ended);
    this.timer = setInterval(() => this.update(), 50);
    if (main.finale) this.load(main.finale).catch(() => {});
    this.update();
  }

  // Seconds left on the count.
  left() {
    const length = this.media.duration || this.length;
    if (!this.media.paused) this.endedAt = 0;
    if (this.endedAt) return this.fullAt - (performance.now() - this.endedAt) / 1000;
    return length + this.fullAt - this.media.currentTime;
  }

  update() {
    const left = this.left();
    const number = Math.max(0, Math.ceil(left));
    // Cover the end of the video a moment early, so YouTube's end screen never shows.
    const full = left <= this.fullAt + 0.4;
    this.box.classList.toggle("full", full);
    this.box.classList.toggle("over", left < -1.5);
    this.box.style.setProperty("--sweep", `${((((-left % 1) + 1) % 1) * 360).toFixed(0)}deg`);
    if (this.gain) this.gain.gain.value = this.getVolume();
    // The finale starts when the opening ends; replaying the opening stops it.
    if (this.endedAt && left > 0) this.startFinale(left);
    else if (!this.endedAt) this.stopFinale();
    if (number === this.last) return;
    this.last = number;
    this.number.textContent = number;
  }

  // Load the finale: a swelling drum roll with a click on each number and a crash at zero, all in
  // one recording, so they stay in time with each other.
  async load(url) {
    this.audio = new AudioContext();
    this.gain = this.audio.createGain();
    this.gain.connect(this.audio.destination);
    const data = await (await fetch(url)).arrayBuffer();
    this.finale = await this.audio.decodeAudioData(data);
  }

  // Start the finale at the place that matches the count; `left` is the seconds to go.
  startFinale(left) {
    if (this.source || !this.finale) return;
    this.audio.resume().catch(() => {});
    this.source = this.audio.createBufferSource();
    this.source.buffer = this.finale;
    this.source.connect(this.gain);
    this.source.start(0, Math.max(0, this.fullAt - left));
  }

  stopFinale() {
    this.source?.stop();
    this.source = null;
  }

  destroy() {
    clearInterval(this.timer);
    this.media.removeEventListener("ended", this._ended);
    this.stopFinale();
    this.audio?.close();
    this.box.remove();
  }
}
