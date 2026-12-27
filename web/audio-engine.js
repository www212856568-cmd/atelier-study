/* ==========================================================================
   ATELIER · Audio Engine
   - Web Audio API Studio Synth (4 offline generative focus compositions)
   - 6-Channel Multi-Layer Ambient Soundscape Mixer (Rain/Fire/Vinyl/Cafe/Wind/Brown)
   - Tibetan Singing Bowl Chime Synthesizer
   - CORS-Safe HTML5 <audio> Bridge + High-DPI Silk-Ribbon Canvas Visualizer
   ========================================================================== */

(function (global) {
  'use strict';

  class AtelierAudioEngine {
    constructor(audioEl, canvasEl) {
      this.audioEl = audioEl;
      this.canvas = canvasEl;
      this.ctx2d = canvasEl ? canvasEl.getContext('2d') : null;

      this.actx = null;
      this.masterGain = null;
      this.musicBus = null;
      this.ambientBus = null;
      this.analyser = null;
      this.compressor = null;

      this.mediaSourceConnected = false;
      this.mediaSourceNode = null;
      this.usingExternalNoCorsStream = false;

      this.musicVolume = 0.72;
      this.activeSynthId = null;
      this.synthPlaying = false;
      this.synthNodes = [];
      this.synthTimers = [];

      // Ambient mixer channels state
      this.ambientLevels = {
        rain: 0,
        fire: 0,
        vinyl: 0,
        cafe: 0,
        wind: 0,
        brown: 0,
      };
      this.ambientNodes = {};

      // Visualizer state
      this.freqData = null;
      this.phase = 0;
      this.animFrame = null;
      this.themeColors = this._readThemeColors();

      this._initVisualizer();
    }

    /* ----------------------------------------------------------------------
       AudioContext Lazy Init
       ---------------------------------------------------------------------- */
    ensureContext() {
      if (!this.actx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        this.actx = new AudioCtx();

        this.musicBus = this.actx.createGain();
        this.musicBus.gain.value = this.musicVolume;

        this.ambientBus = this.actx.createGain();
        this.ambientBus.gain.value = 0.85;

        this.compressor = this.actx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 3;
        this.compressor.attack.value = 0.01;
        this.compressor.release.value = 0.25;

        this.masterGain = this.actx.createGain();
        this.masterGain.gain.value = 0.92;

        this.analyser = this.actx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.84;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        this.musicBus.connect(this.compressor);
        this.ambientBus.connect(this.compressor);
        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.analyser);
        this.analyser.connect(this.actx.destination);
      }

      if (this.actx.state === 'suspended') {
        this.actx.resume();
      }
      return this.actx;
    }

    setMusicVolume(v) {
      this.musicVolume = Math.max(0, Math.min(1, Number(v)));
      if (this.musicBus && this.actx) {
        this.musicBus.gain.setTargetAtTime(this.musicVolume, this.actx.currentTime, 0.04);
      }
      if (this.audioEl) {
        // When routed via Web Audio MediaElementSource, keep element at 1.0 and control via musicBus
        this.audioEl.volume = this.mediaSourceConnected ? 1.0 : this.musicVolume;
      }
    }

    connectLocalAudioElement() {
      if (!this.audioEl) return;
      this.ensureContext();
      if (!this.mediaSourceConnected) {
        try {
          this.mediaSourceNode = this.actx.createMediaElementSource(this.audioEl);
          this.mediaSourceNode.connect(this.musicBus);
          this.mediaSourceConnected = true;
          this.audioEl.volume = 1.0;
        } catch (err) {
          // Fallback to native element volume if already attached or restricted
          this.audioEl.volume = this.musicVolume;
        }
      }
    }

    /* ----------------------------------------------------------------------
       Built-in Noise Buffer Generators
       ---------------------------------------------------------------------- */
    _createNoiseBuffer(type, seconds = 4) {
      const ctx = this.ensureContext();
      const length = Math.floor(ctx.sampleRate * seconds);
      const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        if (type === 'white') {
          for (let i = 0; i < length; i++) {
            data[i] = Math.random() * 2 - 1;
          }
        } else if (type === 'pink') {
          let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
          for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
            b6 = white * 0.115926;
          }
        } else if (type === 'brown') {
          let lastOut = 0.0;
          for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            lastOut = (lastOut + 0.02 * white) / 1.02;
            data[i] = lastOut * 2.6;
          }
        } else if (type === 'crackle') {
          for (let i = 0; i < length; i++) {
            const r = Math.random();
            if (r > 0.9991) {
              data[i] = (Math.random() * 2 - 1) * 0.85;
            } else if (r > 0.997) {
              data[i] = (Math.random() * 2 - 1) * 0.25;
            } else {
              data[i] = (Math.random() * 2 - 1) * 0.008;
            }
          }
        }
      }
      return buffer;
    }

    /* ----------------------------------------------------------------------
       4 Curated Studio Procedural Music Tracks (100% Offline, Musical)
       ---------------------------------------------------------------------- */
    startSynthTrack(trackId) {
      this.stopSynthTrack();
      const ctx = this.ensureContext();
      this.activeSynthId = trackId;
      this.synthPlaying = true;

      // Shared warm stereo delay bus for synth tracks
      const trackGain = ctx.createGain();
      trackGain.gain.setValueAtTime(0.0001, ctx.currentTime);
      trackGain.gain.exponentialRampToValueAtTime(0.75, ctx.currentTime + 1.2);
      trackGain.connect(this.musicBus);

      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.38;
      const delayFb = ctx.createGain();
      delayFb.gain.value = 0.34;
      const delayFilter = ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 1600;

      delay.connect(delayFilter);
      delayFilter.connect(delayFb);
      delayFb.connect(delay);
      delayFilter.connect(trackGain);

      this.synthNodes.push(trackGain, delay, delayFb, delayFilter);

      const playSoftNote = (freq, startTime, duration, amp = 0.14, type = 'triangle', cutoff = 1200) => {
        if (!this.synthPlaying) return;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const env = ctx.createGain();
        const flt = ctx.createBiquadFilter();

        osc1.type = type;
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(freq, startTime);
        osc2.frequency.setValueAtTime(freq * 1.003, startTime); // subtle warm chorus detune

        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(cutoff * 1.6, startTime);
        flt.frequency.exponentialRampToValueAtTime(cutoff * 0.65, startTime + duration);

        env.gain.setValueAtTime(0.0001, startTime);
        env.gain.linearRampToValueAtTime(amp, startTime + 0.055);
        env.gain.exponentialRampToValueAtTime(amp * 0.45, startTime + duration * 0.45);
        env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc1.connect(flt);
        osc2.connect(flt);
        flt.connect(env);
        env.connect(trackGain);
        env.connect(delay);

        osc1.start(startTime);
        osc2.start(startTime);
        osc1.stop(startTime + duration + 0.12);
        osc2.stop(startTime + duration + 0.12);
      };

      if (trackId === 'synth-rhodes') {
        // Warm Lo-Fi Jazz Rhodes Progression (Dm9 -> G13 -> Cmaj9 -> A7b9sus)
        const chords = [
          [146.83, 220.0, 261.63, 329.63, 392.0], // Dm9
          [196.0, 246.94, 329.63, 349.23, 440.0], // G13
          [130.81, 196.0, 246.94, 293.66, 329.63], // Cmaj9
          [110.0, 196.0, 261.63, 329.63, 392.0],  // Am11
        ];
        const melody = [523.25, 587.33, 659.25, 783.99, 659.25, 493.88, 440.0];
        let step = 0;

        const scheduleBar = () => {
          if (!this.synthPlaying) return;
          const now = ctx.currentTime + 0.05;
          const chord = chords[step % chords.length];
          // Strum electric piano chord gently
          chord.forEach((f, idx) => {
            playSoftNote(f, now + idx * 0.045, 3.6, idx === 0 ? 0.14 : 0.075, 'triangle', 1050);
          });
          // Occasional sparse upper Rhodes sparkle
          if (Math.random() > 0.25) {
            const note = melody[Math.floor(Math.random() * melody.length)];
            playSoftNote(note, now + 1.45, 1.9, 0.052, 'sine', 1600);
          }
          if (Math.random() > 0.5) {
            const note2 = melody[Math.floor(Math.random() * melody.length)];
            playSoftNote(note2, now + 2.5, 1.5, 0.042, 'sine', 1400);
          }
          step++;
        };

        // Subtle warm vinyl bed underneath Rhodes
        const dustSrc = ctx.createBufferSource();
        dustSrc.buffer = this._createNoiseBuffer('crackle', 5);
        dustSrc.loop = true;
        const dustFlt = ctx.createBiquadFilter();
        dustFlt.type = 'bandpass';
        dustFlt.frequency.value = 2600;
        const dustGain = ctx.createGain();
        dustGain.gain.value = 0.045;
        dustSrc.connect(dustFlt);
        dustFlt.connect(dustGain);
        dustGain.connect(trackGain);
        dustSrc.start();
        this.synthNodes.push(dustSrc, dustFlt, dustGain);

        scheduleBar();
        const t = setInterval(scheduleBar, 3800);
        this.synthTimers.push(t);
      } else if (trackId === 'synth-kyoto') {
        // Japanese Pentatonic Glass Bells & Ambient Mist
        const scale = [261.63, 293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99];
        const padFreqs = [130.81, 196.0, 293.66];

        // Soft ambient mist pad
        padFreqs.forEach((f) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = f;
          const g = ctx.createGain();
          g.gain.value = 0.048;
          osc.connect(g);
          g.connect(trackGain);
          osc.start();
          this.synthNodes.push(osc, g);
        });

        const pluck = () => {
          if (!this.synthPlaying) return;
          const now = ctx.currentTime + 0.04;
          const f = scale[Math.floor(Math.random() * scale.length)];
          playSoftNote(f, now, 3.2, 0.075, 'sine', 2100);
          if (Math.random() > 0.55) {
            const f2 = scale[Math.floor(Math.random() * scale.length)];
            playSoftNote(f2, now + 0.65, 2.8, 0.045, 'sine', 1900);
          }
        };

        pluck();
        const t = setInterval(pluck, 2200);
        this.synthTimers.push(t);
      } else if (trackId === 'synth-nordic') {
        // Evolving Warm Analog Poly-Drone with Slow LFO Filter Sweep
        const freqs = [110.0, 164.81, 220.0, 246.94, 329.63]; // Aadd9 open voicing
        const padFilter = ctx.createBiquadFilter();
        padFilter.type = 'lowpass';
        padFilter.frequency.value = 460;
        padFilter.Q.value = 1.6;
        padFilter.connect(trackGain);

        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.065;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 240;
        lfo.connect(lfoGain);
        lfoGain.connect(padFilter.frequency);
        lfo.start();
        this.synthNodes.push(padFilter, lfo, lfoGain);

        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
          osc.frequency.value = f * (1 + (idx - 2) * 0.0018);
          const g = ctx.createGain();
          g.gain.value = 0.036;
          osc.connect(g);
          g.connect(padFilter);
          osc.start();
          this.synthNodes.push(osc, g);
        });
      } else if (trackId === 'synth-gamma') {
        // 40Hz Gamma Binaural Flow + Warm Masked Pink Bed
        const merger = ctx.createChannelMerger(2);
        const leftOsc = ctx.createOscillator();
        const rightOsc = ctx.createOscillator();
        const leftG = ctx.createGain();
        const rightG = ctx.createGain();

        leftOsc.type = 'sine';
        rightOsc.type = 'sine';
        leftOsc.frequency.value = 200;
        rightOsc.frequency.value = 240; // Exact 40Hz gamma binaural beat
        leftG.gain.value = 0.085;
        rightG.gain.value = 0.085;

        leftOsc.connect(leftG);
        rightOsc.connect(rightG);
        leftG.connect(merger, 0, 0);
        rightG.connect(merger, 0, 1);
        merger.connect(trackGain);

        leftOsc.start();
        rightOsc.start();

        // Warm velvet bed
        const bed = ctx.createBufferSource();
        bed.buffer = this._createNoiseBuffer('pink', 5);
        bed.loop = true;
        const bedFlt = ctx.createBiquadFilter();
        bedFlt.type = 'lowpass';
        bedFlt.frequency.value = 480;
        const bedGain = ctx.createGain();
        bedGain.gain.value = 0.24;
        bed.connect(bedFlt);
        bedFlt.connect(bedGain);
        bedGain.connect(trackGain);
        bed.start();

        this.synthNodes.push(merger, leftOsc, rightOsc, leftG, rightG, bed, bedFlt, bedGain);
      }
    }

    stopSynthTrack() {
      this.synthPlaying = false;
      this.synthTimers.forEach((id) => clearInterval(id));
      this.synthTimers = [];

      this.synthNodes.forEach((node) => {
        try {
          if (typeof node.stop === 'function') node.stop();
        } catch (_) {}
        try {
          node.disconnect();
        } catch (_) {}
      });
      this.synthNodes = [];
    }

    /* ----------------------------------------------------------------------
       6-Channel Procedural Ambient Soundscape Mixer
       ---------------------------------------------------------------------- */
    setAmbientLevel(key, percent) {
      const pct = Math.max(0, Math.min(100, Number(percent)));
      this.ambientLevels[key] = pct;

      if (pct === 0) {
        if (this.ambientNodes[key]) {
          const ch = this.ambientNodes[key];
          if (this.actx) {
            ch.gain.gain.setTargetAtTime(0.0001, this.actx.currentTime, 0.08);
          }
          setTimeout(() => {
            if (this.ambientLevels[key] === 0 && this.ambientNodes[key]) {
              this._teardownAmbientChannel(key);
            }
          }, 260);
        }
        return;
      }

      const ctx = this.ensureContext();
      if (!this.ambientNodes[key]) {
        this._buildAmbientChannel(key);
      }

      const normalized = Math.pow(pct / 100, 1.35) * 0.65;
      this.ambientNodes[key].gain.gain.setTargetAtTime(normalized, ctx.currentTime, 0.08);
    }

    hasActiveAmbient() {
      return Object.values(this.ambientLevels).some((v) => v > 0);
    }

    _buildAmbientChannel(key) {
      const ctx = this.ensureContext();
      const chGain = ctx.createGain();
      chGain.gain.value = 0.0001;
      chGain.connect(this.ambientBus);

      const nodes = [chGain];
      const timers = [];

      if (key === 'rain') {
        const src = ctx.createBufferSource();
        src.buffer = this._createNoiseBuffer('pink', 5);
        src.loop = true;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 340;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2600;

        src.connect(hp);
        hp.connect(lp);
        lp.connect(chGain);
        src.start();
        nodes.push(src, hp, lp);

        // Occasional subtle window droplet resonance
        const dropTimer = setInterval(() => {
          if (this.ambientLevels.rain <= 5 || !this.actx) return;
          if (Math.random() > 0.55) return;
          const now = ctx.currentTime;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          const base = 900 + Math.random() * 1400;
          osc.frequency.setValueAtTime(base, now);
          osc.frequency.exponentialRampToValueAtTime(base * 0.65, now + 0.055);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.035, now + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
          osc.connect(g);
          g.connect(chGain);
          osc.start(now);
          osc.stop(now + 0.07);
        }, 320);
        timers.push(dropTimer);
      } else if (key === 'fire') {
        // Low hearth rumble + organic wood crackle
        const rumble = ctx.createBufferSource();
        rumble.buffer = this._createNoiseBuffer('brown', 5);
        rumble.loop = true;
        const rumbleFlt = ctx.createBiquadFilter();
        rumbleFlt.type = 'lowpass';
        rumbleFlt.frequency.value = 135;
        const rumbleG = ctx.createGain();
        rumbleG.gain.value = 0.7;
        rumble.connect(rumbleFlt);
        rumbleFlt.connect(rumbleG);
        rumbleG.connect(chGain);
        rumble.start();

        const crack = ctx.createBufferSource();
        crack.buffer = this._createNoiseBuffer('crackle', 5);
        crack.loop = true;
        const crackFlt = ctx.createBiquadFilter();
        crackFlt.type = 'bandpass';
        crackFlt.frequency.value = 2800;
        crackFlt.Q.value = 1.4;
        const crackG = ctx.createGain();
        crackG.gain.value = 0.42;
        crack.connect(crackFlt);
        crackFlt.connect(crackG);
        crackG.connect(chGain);
        crack.start();

        nodes.push(rumble, rumbleFlt, rumbleG, crack, crackFlt, crackG);
      } else if (key === 'vinyl') {
        const src = ctx.createBufferSource();
        src.buffer = this._createNoiseBuffer('crackle', 6);
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3400;
        bp.Q.value = 0.85;
        src.connect(bp);
        bp.connect(chGain);
        src.start();
        nodes.push(src, bp);
      } else if (key === 'cafe') {
        // Warm dual-formant distant room ambience
        const src = ctx.createBufferSource();
        src.buffer = this._createNoiseBuffer('pink', 6);
        src.loop = true;

        const f1 = ctx.createBiquadFilter();
        f1.type = 'bandpass';
        f1.frequency.value = 420;
        f1.Q.value = 1.1;

        const f2 = ctx.createBiquadFilter();
        f2.type = 'bandpass';
        f2.frequency.value = 980;
        f2.Q.value = 1.6;

        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.22;
        const lfoG = ctx.createGain();
        lfoG.gain.value = 120;
        lfo.connect(lfoG);
        lfoG.connect(f2.frequency);
        lfo.start();

        src.connect(f1);
        src.connect(f2);
        f1.connect(chGain);
        f2.connect(chGain);
        src.start();
        nodes.push(src, f1, f2, lfo, lfoG);
      } else if (key === 'wind') {
        const src = ctx.createBufferSource();
        src.buffer = this._createNoiseBuffer('pink', 6);
        src.loop = true;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 440;
        bp.Q.value = 2.4;

        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.085;
        const lfoG = ctx.createGain();
        lfoG.gain.value = 230;
        lfo.connect(lfoG);
        lfoG.connect(bp.frequency);
        lfo.start();

        src.connect(bp);
        bp.connect(chGain);
        src.start();
        nodes.push(src, bp, lfo, lfoG);
      } else if (key === 'brown') {
        const src = ctx.createBufferSource();
        src.buffer = this._createNoiseBuffer('brown', 6);
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 340;
        src.connect(lp);
        lp.connect(chGain);
        src.start();
        nodes.push(src, lp);
      }

      this.ambientNodes[key] = { gain: chGain, nodes, timers };
    }

    _teardownAmbientChannel(key) {
      const ch = this.ambientNodes[key];
      if (!ch) return;
      ch.timers.forEach((id) => clearInterval(id));
      ch.nodes.forEach((n) => {
        try { if (typeof n.stop === 'function') n.stop(); } catch (_) {}
        try { n.disconnect(); } catch (_) {}
      });
      delete this.ambientNodes[key];
    }

    /* ----------------------------------------------------------------------
       Harmonic Tibetan Singing Bowl Completion Chime
       ---------------------------------------------------------------------- */
    playSingingBowl() {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const partials = [
        { freq: 220.0, amp: 0.22, dur: 4.2 },
        { freq: 221.4, amp: 0.14, dur: 4.0 }, // organic slow shimmer beat
        { freq: 608.5, amp: 0.09, dur: 3.1 },
        { freq: 1142.0, amp: 0.045, dur: 2.2 },
      ];

      partials.forEach((p) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, now);

        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(p.amp, now + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + p.dur + 0.1);
      });
    }

    /* ----------------------------------------------------------------------
       High-DPI Silk-Ribbon & Hairline Spectrum Canvas Visualizer
       ---------------------------------------------------------------------- */
    refreshThemeColors() {
      this.themeColors = this._readThemeColors();
    }

    _readThemeColors() {
      const cs = getComputedStyle(document.documentElement);
      return {
        accent: cs.getPropertyValue('--accent').trim() || '#d4b88c',
        bright: cs.getPropertyValue('--accent-bright').trim() || '#e8cfa4',
        deep: cs.getPropertyValue('--accent-deep').trim() || '#9c7e52',
        line: cs.getPropertyValue('--line-soft').trim() || 'rgba(255,255,255,0.14)',
      };
    }

    _initVisualizer() {
      if (!this.canvas || !this.ctx2d) return;
      const resize = () => {
        const rect = this.canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (rect.width > 0 && rect.height > 0) {
          this.canvas.width = Math.floor(rect.width * dpr);
          this.canvas.height = Math.floor(rect.height * dpr);
          this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      };
      resize();
      window.addEventListener('resize', resize);

      const render = () => {
        this.animFrame = requestAnimationFrame(render);
        const w = this.canvas.clientWidth;
        const h = this.canvas.clientHeight;
        if (!w || !h) return;

        const ctx = this.ctx2d;
        ctx.clearRect(0, 0, w, h);

        const isNativePlaying = this.audioEl && !this.audioEl.paused && !this.audioEl.ended;
        const isLive = this.synthPlaying || isNativePlaying || this.hasActiveAmbient();

        let energy = 0;
        const barCount = 46;
        const values = new Array(barCount).fill(0);

        if (this.analyser && this.freqData && isLive && !this.usingExternalNoCorsStream) {
          this.analyser.getByteFrequencyData(this.freqData);
          for (let i = 0; i < barCount; i++) {
            const bin = Math.floor((i / barCount) * (this.freqData.length * 0.62));
            const val = this.freqData[bin] / 255;
            values[i] = val;
            energy += val;
          }
          energy /= barCount;
        } else if (isLive) {
          // Graceful organic simulated envelope for non-CORS external audio streams
          for (let i = 0; i < barCount; i++) {
            const wave =
              0.28 +
              0.22 * Math.sin(this.phase * 2.1 + i * 0.35) +
              0.15 * Math.cos(this.phase * 3.4 - i * 0.22);
            values[i] = Math.max(0.06, Math.min(0.85, wave));
            energy += values[i];
          }
          energy /= barCount;
        } else {
          // Calm ambient standby breathing
          for (let i = 0; i < barCount; i++) {
            values[i] = 0.04 + 0.03 * Math.sin(this.phase + i * 0.24);
          }
        }

        this.phase += isLive ? 0.035 + energy * 0.04 : 0.015;

        // 1. Minimal fine vertical hairline bars
        const stepX = w / barCount;
        ctx.fillStyle = this.themeColors.accent;
        for (let i = 0; i < barCount; i++) {
          const v = values[i];
          const bh = Math.max(2, v * (h * 0.62));
          const x = i * stepX + stepX * 0.4;
          const y = h - bh - 4;
          ctx.globalAlpha = isLive ? 0.16 + v * 0.42 : 0.12;
          ctx.fillRect(x, y, 1.6, bh);
        }

        // 2. Dual Translucent Silk Sine Ribbons
        const drawRibbon = (ampScale, phaseOffset, alpha, lineWidth, strokeColor) => {
          ctx.beginPath();
          const midY = h * 0.56;
          for (let x = 0; x <= w; x += 6) {
            const ratio = x / w;
            const envelope = Math.sin(ratio * Math.PI); // taper smoothly at edges
            const idx = Math.min(barCount - 1, Math.floor(ratio * barCount));
            const localAmp = isLive ? (5 + values[idx] * 24) * ampScale : 3.5 * ampScale;
            const y =
              midY +
              Math.sin(ratio * 7.5 + this.phase + phaseOffset) * localAmp * envelope +
              Math.cos(ratio * 3.8 - this.phase * 0.7) * (localAmp * 0.4) * envelope;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = strokeColor;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
        };

        drawRibbon(1.0, 0, isLive ? 0.65 : 0.28, 1.5, this.themeColors.bright);
        drawRibbon(0.65, 1.8, isLive ? 0.32 : 0.16, 1.1, this.themeColors.accent);
        ctx.globalAlpha = 1;
      };

      render();
    }
  }

  global.AtelierAudioEngine = AtelierAudioEngine;
})(window);
