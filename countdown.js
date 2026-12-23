// The film-leader countdown over the 1969 opening, for the public copy of the site. The built
// countdown.mp4 has its own; online the opening plays from YouTube, and this draws the numbers.
//
// The count shows in a gold-framed corner box from the first second, timed to reach `fullAt` just
// as the opening ends. It then fills the screen for the last seconds, with a beep on each number
// that is louder than the one before.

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
    this._ended = () => { this.endedAt = performance.now(); };
    media.addEventListener("ended", this._ended);
    this.timer = setInterval(() => this.update(), 50);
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
    if (number === this.last) return;
    const first = this.last === null;
    this.last = number;
    this.number.textContent = number;
    if (!first && number > 0 && number <= this.fullAt) this.beep(number);
  }

  beep(number) {
    const share = (this.fullAt - number) / Math.max(1, this.fullAt - 1);
    const volume = 0.08 * (0.45 / 0.08) ** share * this.getVolume();
    if (!volume) return;
    this.audio ||= new AudioContext();
    this.audio.resume().catch(() => {});
    const at = this.audio.currentTime;
    const tone = this.audio.createOscillator();
    const gain = this.audio.createGain();
    tone.frequency.value = 1000;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.setValueAtTime(volume, at + 0.13);
    gain.gain.linearRampToValueAtTime(0, at + 0.15);
    tone.connect(gain).connect(this.audio.destination);
    tone.start(at);
    tone.stop(at + 0.16);
  }

  destroy() {
    clearInterval(this.timer);
    this.media.removeEventListener("ended", this._ended);
    this.audio?.close();
    this.box.remove();
  }
}
