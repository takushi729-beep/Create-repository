/**
 * 実家の卒論おたすけ部屋 - Web Audio BGM & 環境音エンジン
 * 外部音声ファイル不要で、実家の昼下がり・縁側の風鈴と小鳥・夕暮れローファイを生成します。
 */
(function () {
  class JikkaAudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.bgmGain = null;
      this.sfxGain = null;
      this.isPlaying = false;
      this.mode = 'afternoon'; // 'afternoon' | 'engawa' | 'evening'
      this.volume = 0.35;
      this.timers = [];
      this.activeNodes = [];
    }

    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 1.0;
        this.masterGain.connect(this.ctx.destination);

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = this.volume;
        this.bgmGain.connect(this.masterGain);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.4;
        this.sfxGain.connect(this.masterGain);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return true;
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, Number(val)));
      if (this.bgmGain && this.ctx) {
        this.bgmGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.08);
      }
    }

    setMode(newMode) {
      this.mode = newMode;
      if (this.isPlaying) {
        this.stopBGM();
        this.startBGM();
      }
    }

    toggleBGM() {
      if (this.isPlaying) {
        this.stopBGM();
        return false;
      } else {
        this.startBGM();
        return true;
      }
    }

    startBGM() {
      if (!this.init()) return;
      this.stopBGM();
      this.isPlaying = true;

      if (this.mode === 'afternoon') {
        this._startAfternoonRoom();
      } else if (this.mode === 'engawa') {
        this._startEngawaAmbience();
      } else {
        this._startEveningLofi();
      }
    }

    stopBGM() {
      this.isPlaying = false;
      this.timers.forEach((id) => clearTimeout(id));
      this.timers = [];
      this.activeNodes.forEach((node) => {
        try {
          if (node.stop) node.stop();
          if (node.disconnect) node.disconnect();
        } catch (_) {}
      });
      this.activeNodes = [];
    }

    _schedule(fn, delayMs) {
      const id = setTimeout(() => {
        if (!this.isPlaying) return;
        fn();
      }, delayMs);
      this.timers.push(id);
    }

    // 優しいオルゴール・アコースティックトーンを1音鳴らす
    _playWarmNote(freq, startTime, duration, peakGain = 0.12, type = 'triangle') {
      if (!this.ctx || !this.isPlaying) return;
      const osc = this.ctx.createOscillator();
      const subOsc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const env = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(freq * 2, startTime);

      const subGain = this.ctx.createGain();
      subGain.gain.setValueAtTime(0.18, startTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, startTime);
      filter.frequency.exponentialRampToValueAtTime(420, startTime + duration);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.035);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(filter);
      subOsc.connect(subGain);
      subGain.connect(filter);
      filter.connect(env);
      env.connect(this.bgmGain);

      osc.start(startTime);
      subOsc.start(startTime);
      osc.stop(startTime + duration + 0.05);
      subOsc.stop(startTime + duration + 0.05);
    }

    // ① 実家の昼下がり（ほっこり穏やかなアコースティック＆オルゴール）
    _startAfternoonRoom() {
      // ほのかな部屋の空気ノイズ
      this._createSoftBreeze(0.025, 380);

      // 温かいコード進行: Fmaj7 -> G6 -> Em7 -> Am7 -> Dm7 -> G7 -> Cmaj7 -> C6
      const chords = [
        { root: 174.61, notes: [261.63, 329.63, 349.23, 440.0, 523.25] }, // Fmaj7
        { root: 196.0, notes: [293.66, 329.63, 392.0, 493.88, 587.33] },  // G6
        { root: 164.81, notes: [246.94, 293.66, 329.63, 392.0, 493.88] }, // Em7
        { root: 220.0, notes: [261.63, 329.63, 392.0, 440.0, 523.25] },   // Am7
        { root: 146.83, notes: [261.63, 293.66, 349.23, 440.0, 523.25] }, // Dm7
        { root: 196.0, notes: [246.94, 293.66, 349.23, 392.0, 493.88] },  // G7
        { root: 130.81, notes: [261.63, 329.63, 392.0, 493.88, 523.25] }, // Cmaj7
        { root: 130.81, notes: [261.63, 329.63, 392.0, 440.0, 587.33] }   // C6(9)
      ];

      let step = 0;
      const playBar = () => {
        if (!this.isPlaying || this.mode !== 'afternoon') return;
        const now = this.ctx.currentTime + 0.05;
        const chord = chords[step % chords.length];

        // ベース音
        this._playWarmNote(chord.root, now, 3.1, 0.11, 'sine');

        // アルペジオをゆったりランダムに散らす
        const arpCount = 4;
        for (let i = 0; i < arpCount; i++) {
          const noteFreq = chord.notes[(i + (step % 2)) % chord.notes.length];
          const offset = i * 0.68 + (Math.random() * 0.06 - 0.03);
          this._playWarmNote(noteFreq, now + Math.max(0, offset), 2.4, 0.085, 'triangle');
        }

        // 時々かわいい高音のキラリ音（オルゴール風）
        if (Math.random() > 0.35) {
          const melodyNote = chord.notes[Math.floor(Math.random() * chord.notes.length)] * 2;
          this._playWarmNote(melodyNote, now + 1.7 + Math.random() * 0.4, 1.9, 0.045, 'sine');
        }

        step++;
        this._schedule(playBar, 2850);
      };

      playBar();
    }

    // ② 縁側の風と小鳥・風鈴
    _startEngawaAmbience() {
      this._createSoftBreeze(0.08, 650, true);

      // 小鳥のさえずりループ
      const scheduleBird = () => {
        if (!this.isPlaying || this.mode !== 'engawa') return;
        this._playBirdChirp();
        this._schedule(scheduleBird, 3200 + Math.random() * 5500);
      };

      // 風鈴の音ループ
      const scheduleFurin = () => {
        if (!this.isPlaying || this.mode !== 'engawa') return;
        this._playFurinChime();
        this._schedule(scheduleFurin, 8500 + Math.random() * 11000);
      };

      this._schedule(scheduleBird, 1200);
      this._schedule(scheduleFurin, 2600);
    }

    // ③ 夕暮れのこたつ部屋（ローファイ温もりパッド）
    _startEveningLofi() {
      this._createSoftBreeze(0.035, 320);

      const lofiChords = [
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [164.81, 196.0, 246.94, 293.66], // Em7
        [146.83, 174.61, 220.0, 261.63], // Dm7
        [130.81, 164.81, 196.0, 246.94]  // Cmaj7
      ];

      let idx = 0;
      const playPad = () => {
        if (!this.isPlaying || this.mode !== 'evening') return;
        const now = this.ctx.currentTime + 0.05;
        const notes = lofiChords[idx % lofiChords.length];
        notes.forEach((f, i) => {
          this._playWarmNote(f, now + i * 0.09, 4.4, 0.075, 'sine');
        });
        if (Math.random() > 0.3) {
          const topNote = notes[notes.length - 1] * 2;
          this._playWarmNote(topNote, now + 2.0, 2.2, 0.04, 'triangle');
        }
        idx++;
        this._schedule(playPad, 4000);
      };

      playPad();
    }

    _createSoftBreeze(level, cutoffFreq, modulate = false) {
      if (!this.ctx) return;
      const bufferSize = this.ctx.sampleRate * 3;
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
        b6 = white * 0.115926;
      }

      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoffFreq;

      const gain = this.ctx.createGain();
      gain.gain.value = level;

      if (modulate) {
        const lfo = this.ctx.createOscillator();
        const lfoGain = this.ctx.createGain();
        lfo.frequency.value = 0.14;
        lfoGain.gain.value = level * 0.55;
        lfo.connect(lfoGain);
        lfoGain.connect(gain.gain);
        lfo.start();
        this.activeNodes.push(lfo);
      }

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.bgmGain);
      noise.start();
      this.activeNodes.push(noise);
    }

    _playBirdChirp() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime + 0.05;
      const count = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < count; i++) {
        const t = now + i * 0.18;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        const baseFreq = 2100 + Math.random() * 650;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(baseFreq, t);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.28, t + 0.06);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.92, t + 0.13);

        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.032, t + 0.025);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

        osc.connect(env);
        env.connect(this.bgmGain);
        osc.start(t);
        osc.stop(t + 0.16);
      }
    }

    _playFurinChime() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime + 0.05;
      const base = 1975.53 + (Math.random() * 60 - 30); // B6付近の南部・ガラス風鈴トーン
      const partials = [1, 2.32, 3.85];
      partials.forEach((ratio, idx) => {
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base * ratio, now);
        const peak = 0.045 / (idx + 1);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(peak, now + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 2.2 / (idx + 0.8));
        osc.connect(env);
        env.connect(this.bgmGain);
        osc.start(now);
        osc.stop(now + 2.4);
      });
    }

    // 心地よい効果音（UI操作・メッセージ・ご褒美）
    playSFX(kind = 'pop') {
      if (!this.init()) return;
      const now = this.ctx.currentTime;

      if (kind === 'pop') {
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(660, now + 0.07);
        env.gain.setValueAtTime(0.09, now);
        env.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        osc.connect(env);
        env.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.09);
      } else if (kind === 'reply') {
        [523.25, 659.25].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const env = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.08);
          env.gain.setValueAtTime(0.08, now + idx * 0.08);
          env.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.18);
          osc.connect(env);
          env.connect(this.sfxGain);
          osc.start(now + idx * 0.08);
          osc.stop(now + idx * 0.08 + 0.2);
        });
      } else if (kind === 'reward') {
        // おやつゲット＆ノート採用時の嬉しいチャイム
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const env = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.075);
          env.gain.setValueAtTime(0.11, now + idx * 0.075);
          env.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.075 + 0.35);
          osc.connect(env);
          env.connect(this.sfxGain);
          osc.start(now + idx * 0.075);
          osc.stop(now + idx * 0.075 + 0.38);
        });
      }
    }
  }

  window.JikkaAudio = new JikkaAudioEngine();
})();
