import { loadAssetsManifest, loadMediaItem } from './config.js';

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.lightGateGain = null;
    this.muted = false;
    this.lightBlocked = false;
    this.activeSources = new Set();
    this.activeNamed = { whisper: null, static: null };
    this.settings = null;
    this.customBuffers = {
      whisper: null,
      laugh: null,
      static: null,
    };
    this.lastWhisperAt = 0;
    this.lastStaticAt = 0;
  }

  setSettings(settings) {
    this.settings = settings;
  }

  async unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1;
      this.masterGain.connect(this.ctx.destination);

      this.lightGateGain = this.ctx.createGain();
      this.lightGateGain.gain.value = this.lightBlocked ? 0 : 1;
      this.lightGateGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.reloadCustomBuffers();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  isMuted() {
    return this.muted;
  }

  setLightBlocked(blocked) {
    const next = Boolean(blocked);
    this.lightBlocked = next;
    if (this.lightGateGain && this.ctx) {
      const t = this.ctx.currentTime;
      this.lightGateGain.gain.cancelScheduledValues(t);
      this.lightGateGain.gain.setValueAtTime(next ? 0 : 1, t);
    }
    if (next) {
      this.stopAll();
    }
  }

  stopAll() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
    this.activeNamed = { whisper: null, static: null };
  }

  _trackSource(node) {
    this.activeSources.add(node);
    node.onended = () => {
      this.activeSources.delete(node);
    };
    return node;
  }

  async reloadCustomBuffers() {
    if (!this.ctx) return;
    const manifest = await loadAssetsManifest();
    for (const key of ['whisper', 'laugh', 'static']) {
      try {
        const arrBuf = await loadMediaItem(`audio_${key}`);
        if (arrBuf) {
          // slice(0) because decodeAudioData detaches the buffer
          this.customBuffers[key] = await this.ctx.decodeAudioData(arrBuf.slice(0));
          continue;
        }
        const sharedPath = manifest?.audio?.[key];
        if (sharedPath) {
          const res = await fetch(sharedPath);
          if (res.ok) {
            const sharedBuf = await res.arrayBuffer();
            this.customBuffers[key] = await this.ctx.decodeAudioData(sharedBuf);
            continue;
          }
        }
        this.customBuffers[key] = null;
      } catch {
        this.customBuffers[key] = null;
      }
    }
  }

  _createPannedGain(pan = 0, volume = 0.8) {
    const clampedPan = Math.max(-1, Math.min(1, pan));
    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clampedPan;
      gain.connect(panner);
      panner.connect(this.lightGateGain);
    } else {
      gain.connect(this.lightGateGain);
    }
    return gain;
  }

  _playCustomBuffer(buffer, pan, volume) {
    const src = this._trackSource(this.ctx.createBufferSource());
    src.buffer = buffer;
    const gain = this._createPannedGain(pan, volume);
    src.connect(gain);
    src.start();
    return src;
  }

  playWhisper(pan = 0) {
    if (!this.ctx || this.lightBlocked) return;
    if (this.settings?.enabledAudio?.whisper === false) return;
    const vol = this.settings?.volumes?.whisper ?? 0.8;
    if (vol <= 0.01) return;

    if (this.customBuffers.whisper) {
      if (this.activeNamed.whisper) return; // Prevent overlapping long dark audio
      const src = this._playCustomBuffer(this.customBuffers.whisper, pan, vol);
      this.activeNamed.whisper = src;
      const origEnded = src.onended;
      src.onended = () => {
        if (origEnded) origEnded();
        if (this.activeNamed.whisper === src) this.activeNamed.whisper = null;
      };
      return;
    }

    const now = performance.now();
    if (now - this.lastWhisperAt < 1800) return;
    this.lastWhisperAt = now;

    // Procedural eerie breathy whisper
    const t = this.ctx.currentTime;
    const dur = 1.35;
    const bufferSize = Math.floor(this.ctx.sampleRate * dur);
    const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.45;
    }

    const src = this._trackSource(this.ctx.createBufferSource());
    src.buffer = noiseBuf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950, t);
    filter.frequency.exponentialRampToValueAtTime(1950, t + 0.6);
    filter.frequency.exponentialRampToValueAtTime(780, t + dur);
    filter.Q.value = 4.5;

    const env = this._createPannedGain(pan, 0.001);
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(vol * 0.65, t + 0.25);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(filter);
    filter.connect(env);
    src.start(t);
    src.stop(t + dur);
  }

  playStatic(pan = 0, intensity = 0.5) {
    if (!this.ctx || this.lightBlocked) return;
    if (this.settings?.enabledAudio?.static === false) return;
    const vol = (this.settings?.volumes?.static ?? 0.5) * Math.max(0.25, Math.min(1, intensity));
    if (vol <= 0.01) return;

    if (this.customBuffers.static) {
      if (this.activeNamed.static) return;
      const src = this._playCustomBuffer(this.customBuffers.static, pan, vol);
      this.activeNamed.static = src;
      const origEnded = src.onended;
      src.onended = () => {
        if (origEnded) origEnded();
        if (this.activeNamed.static === src) this.activeNamed.static = null;
      };
      return;
    }

    const now = performance.now();
    if (now - this.lastStaticAt < 900) return;
    this.lastStaticAt = now;

    const t = this.ctx.currentTime;
    const dur = 0.45;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = Math.random() > 0.72 ? (Math.random() * 2 - 1) * 0.7 : (Math.random() * 2 - 1) * 0.12;
    }
    const src = this._trackSource(this.ctx.createBufferSource());
    src.buffer = buf;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1600;

    const env = this._createPannedGain(pan, vol * 0.35);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(hp);
    hp.connect(env);
    src.start(t);
    src.stop(t + dur);
  }

  playGhostLaugh(pan = 0) {
    if (!this.ctx || this.lightBlocked) return;
    if (this.settings?.enabledAudio?.laugh === false) return;
    const vol = this.settings?.volumes?.laugh ?? 0.9;
    if (vol <= 0.01) return;

    if (this.customBuffers.laugh) {
      this._playCustomBuffer(this.customBuffers.laugh, pan, vol);
      return;
    }

    // Procedural eerie female-register haunting laugh cadence
    const t = this.ctx.currentTime;
    const notes = [690, 620, 560, 500, 440];
    notes.forEach((freq, idx) => {
      const start = t + idx * 0.19;
      const osc = this._trackSource(this.ctx.createOscillator());
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.84, start + 0.16);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 3;

      const env = this._createPannedGain(pan, 0.001);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(vol * 0.45, start + 0.03);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.17);

      osc.connect(filter);
      filter.connect(env);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  }

  playShutter() {
    if (!this.ctx || this.lightBlocked) return;
    const vol = this.settings?.volumes?.sfx ?? 0.85;
    if (vol <= 0.01) return;

    const t = this.ctx.currentTime;
    // Mechanical click burst
    const len = Math.floor(this.ctx.sampleRate * 0.12);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
    }
    const src = this._trackSource(this.ctx.createBufferSource());
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;

    const gain = this._createPannedGain(0, vol);
    src.connect(bp);
    bp.connect(gain);
    src.start(t);

    // Subtle film advance whirr
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, t + 0.08);
    osc.frequency.linearRampToValueAtTime(320, t + 0.22);
    const whirrGain = this._createPannedGain(0, vol * 0.12);
    whirrGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(whirrGain);
    osc.start(t + 0.08);
    osc.stop(t + 0.25);
  }

  async testPan(category, pan) {
    await this.unlock();
    this.setLightBlocked(false);
    if (category === 'whisper') {
      this.lastWhisperAt = 0;
      this.playWhisper(pan);
    } else if (category === 'laugh') {
      this.playGhostLaugh(pan);
    } else if (category === 'static') {
      this.lastStaticAt = 0;
      this.playStatic(pan, 0.9);
    }
  }
}

export const audioEngine = new AudioEngine();
