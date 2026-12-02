// audio.js — synthesized engine + skid sounds via WebAudio. No audio files.
// Own code, written for this entry.

export class EngineSound {
  constructor() {
    this.ctx = null;
    this.osc = null;
    this.osc2 = null;
    this.gain = null;
    this.skidGain = null;
    this.muted = false;
    this.started = false;
  }

  ensure() {
    if (this.started) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0.0;
      this.gain.connect(this.ctx.destination);
      this.osc = this.ctx.createOscillator();
      this.osc.type = 'sawtooth';
      this.osc.frequency.value = 60;
      this.osc2 = this.ctx.createOscillator();
      this.osc2.type = 'square';
      this.osc2.frequency.value = 30;
      const g2 = this.ctx.createGain();
      g2.gain.value = 0.4;
      this.osc.connect(this.gain);
      this.osc2.connect(g2);
      g2.connect(this.gain);
      // Skid: looped white noise through a band-pass filter.
      const len = this.ctx.sampleRate * 1;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      noise.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      bp.Q.value = 0.8;
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.value = 0;
      noise.connect(bp);
      bp.connect(this.skidGain);
      this.skidGain.connect(this.ctx.destination);
      noise.start();
      this.osc.start();
      this.osc2.start();
      this.started = true;
    } catch (e) {
      this.started = false;
    }
  }

  // speedNorm 0..1, racing bool. Called every frame; cheap when idle.
  update(speedNorm, racing, skidding) {
    if (!this.started || !this.ctx) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const t = this.ctx.currentTime;
    const vol = this.muted ? 0 : racing ? 0.05 + speedNorm * 0.075 : 0.0;
    this.gain.gain.setTargetAtTime(vol, t, 0.08);
    const f = 55 + speedNorm * 165 + (skidding ? 12 : 0);
    this.osc.frequency.setTargetAtTime(f, t, 0.06);
    this.osc2.frequency.setTargetAtTime(f * 0.5 + 3, t, 0.06);
    this.skidGain.gain.setTargetAtTime(this.muted ? 0 : skidding ? 0.05 : 0, t, 0.05);
  }

  beep(freq = 880, dur = 0.12) {
    if (!this.started || !this.ctx || this.muted) return;
    try {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.12, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
      o.connect(g);
      g.connect(this.ctx.destination);
      o.start();
      o.stop(this.ctx.currentTime + dur);
    } catch (e) { /* sound is optional */ }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }
}
