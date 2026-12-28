const FALLBACK_GOAL_CALLS = {
  home: [
    'BAR DOWN! TOP SHELF WHERE GRANDMA HIDES THE COOKIES!',
    'ABSOLUTE LASER! THE WATER BOTTLE JUST WENT INTO ORBIT!',
    'TAPE TO TAPE AND BURIED! WHAT A 2026 HIGHLIGHT REEL!',
    'BLISTERING ROCKET PAST THE BLOCKER — ARENA ERUPTS!',
    'UNSTOPPABLE SNIPE! GOALIE NEVER EVEN SAW THE VAPOR TRAIL!'
  ],
  oneTimer: [
    'ONE-TIMER BLAST! PURE 140 MPH PLASMA INTO THE TWINE!',
    'CROSS-CREASE ONE-TIMER! THAT PUCK BROKE THE SOUND BARRIER!',
    'CLAP BOMB FROM THE SLOT! INSTANT ONE-TIMER PERFECTION!'
  ],
  away: [
    'CPU CASHES IN ON THE BREAK! TIME TO ANSWER BACK!',
    'THREADED THROUGH TRAFFIC AND IN! COLD-BLOODED FINISH!',
    'SNIPED INSIDE THE POST BY THE VISITORS!'
  ],
  hit: [
    'CRUSHING CHECK INTO THE PLEXIGLASS! THE BOARDS ARE RATTLING!',
    'YARD SALE ON THE ICE! WHAT A MONSTER BODY CHECK!',
    'SENT AIRBORNE! NO REFS, NO MERCY IN THIS BARN!'
  ],
  post: [
    'RINGS OFF THE IRON PIPE! INCHES FROM GLORY!',
    'CLANG! GOALPOST SAVES THE GOALTENDER!'
  ],
  save: [
    'LARCENY WITH THE LEATHER! FLASHED THE GLOVE!',
    'STACKS THE PADS! STONE-COLD ROBBERY IN THE CREASE!'
  ],
  overdrive: [
    'OVERDRIVE ENGAGED! MAXIMUM VOLTAGE ON THE ICE!'
  ]
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class SoundEngine2026 {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.skateGain = null;
    this.skateFilter = null;
    this.crowdGain = null;
    this.musicTimer = null;
    this.ollamaModel = 'qwen2.5-coder:3b';
    this.ollamaReady = false;
    this._probeOllama();
  }

  async _probeOllama() {
    try {
      const res = await fetch('http://127.0.0.1:11434/api/tags', {
        signal: AbortSignal.timeout(1200)
      });
      if (!res.ok) return;
      const data = await res.json();
      const models = (data.models || []).map((m) => m.name);
      if (models.length > 0) {
        const preferred =
          models.find((m) => m.includes('3b') || m.includes('1.5b') || m.includes('gemma')) ||
          models[0];
        this.ollamaModel = preferred;
        this.ollamaReady = true;
      }
    } catch {
      this.ollamaReady = false;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this._initContinuousLoops();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _createNoiseBuffer(seconds = 2.0) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      data[i] = white * 0.65 + last * 0.35;
    }
    return buf;
  }

  _initContinuousLoops() {
    if (!this.ctx) return;
    this.noiseBuf = this._createNoiseBuffer(2.5);

    // Continuous dynamic skate-blade ice hiss
    const skateSrc = this.ctx.createBufferSource();
    skateSrc.buffer = this.noiseBuf;
    skateSrc.loop = true;
    this.skateFilter = this.ctx.createBiquadFilter();
    this.skateFilter.type = 'bandpass';
    this.skateFilter.frequency.value = 2400;
    this.skateFilter.Q.value = 2.2;
    this.skateGain = this.ctx.createGain();
    this.skateGain.gain.value = 0.0;
    skateSrc.connect(this.skateFilter);
    this.skateFilter.connect(this.skateGain);
    this.skateGain.connect(this.ctx.destination);
    skateSrc.start();

    // Continuous arena crowd bed
    const crowdSrc = this.ctx.createBufferSource();
    crowdSrc.buffer = this.noiseBuf;
    crowdSrc.loop = true;
    const crowdFilter = this.ctx.createBiquadFilter();
    crowdFilter.type = 'lowpass';
    crowdFilter.frequency.value = 520;
    this.crowdGain = this.ctx.createGain();
    this.crowdGain.gain.value = 0.0;
    crowdSrc.connect(crowdFilter);
    crowdFilter.connect(this.crowdGain);
    this.crowdGain.connect(this.ctx.destination);
    crowdSrc.start();
  }

  setAmbientState(playing, speedRatio = 0, turnRatio = 0) {
    if (!this.ctx || this.muted || !this.skateGain || !this.crowdGain) return;
    const now = this.ctx.currentTime;
    if (!playing) {
      this.skateGain.gain.setTargetAtTime(0, now, 0.08);
      this.crowdGain.gain.setTargetAtTime(0.015, now, 0.2);
      return;
    }
    const targetSkate = Math.min(0.075, speedRatio * 0.032 + turnRatio * 0.042);
    this.skateGain.gain.setTargetAtTime(targetSkate, now, 0.04);
    this.skateFilter.frequency.setTargetAtTime(1900 + speedRatio * 1400 + turnRatio * 1100, now, 0.05);
    this.crowdGain.gain.setTargetAtTime(0.042, now, 0.25);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted && this.skateGain && this.crowdGain && this.ctx) {
      this.skateGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.crowdGain.gain.setValueAtTime(0, this.ctx.currentTime);
    }
    return this.muted;
  }

  playIceSpray() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3400, now);
    bp.frequency.exponentialRampToValueAtTime(1300, now + 0.16);
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
  }

  playPass() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(310, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.055);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playShot(power = 0.5, isOneTimer = false) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // Stick flex crack (noise burst)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = isOneTimer ? 1900 : 1400;
    hp.Q.value = 0.9;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(isOneTimer ? 0.45 : 0.24 + power * 0.18, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + (isOneTimer ? 0.19 : 0.12));
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.2);

    // Low punch thump
    const osc = this.ctx.createOscillator();
    osc.type = isOneTimer ? 'sawtooth' : 'sine';
    osc.frequency.setValueAtTime(isOneTimer ? 210 : 155 + power * 50, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(isOneTimer ? 0.42 : 0.28 + power * 0.12, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(og);
    og.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playPostPing() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (const [freq, amp, dur] of [
      [1245, 0.34, 0.55],
      [1870, 0.22, 0.42],
      [2690, 0.12, 0.28]
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  playBoardHit(heavy = false) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(heavy ? 105 : 135, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + (heavy ? 0.26 : 0.12));
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = heavy ? 420 : 280;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.46 : 0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.28 : 0.14));
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);

    if (heavy) {
      // Plexiglass rattle
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 980;
      bp.Q.value = 2.5;
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.28, now);
      rg.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      src.connect(bp);
      bp.connect(rg);
      rg.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.26);
    }
  }

  playWhistle() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (const f of [2780, 2940]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 34;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 45;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.02);
      g.gain.setValueAtTime(0.14, now + 0.32);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(g);
      g.connect(this.ctx.destination);
      lfo.start(now);
      osc.start(now);
      lfo.stop(now + 0.46);
      osc.stop(now + 0.46);
    }
  }

  playOverdrive() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (const mult of [1, 1.5, 2]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160 * mult, now);
      osc.frequency.exponentialRampToValueAtTime(520 * mult, now + 0.45);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.52);
    }
  }

  playGoalHorn(isHome = true) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // Multi-harmonic NHL Arena Foghorn
    const freqs = isHome ? [116.5, 146.8, 233.1, 293.6] : [110, 164.8];
    const dur = isHome ? 1.85 : 0.95;
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 680;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(isHome ? 0.14 : 0.08, now + 0.06);
      g.gain.setValueAtTime(isHome ? 0.14 : 0.08, now + dur - 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    // Crowd roar swell
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuf;
    roar.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 780;
    bp.Q.value = 0.55;
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.01, now);
    rg.gain.linearRampToValueAtTime(isHome ? 0.32 : 0.16, now + 0.25);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 2.6);
    roar.connect(bp);
    bp.connect(rg);
    rg.connect(this.ctx.destination);
    roar.start(now);
    roar.stop(now + 2.65);
  }

  async generateCallout(eventKind, context, onLine) {
    // Immediate punchy fallback line first so broadcast banner responds instantly
    let instant = '';
    if (eventKind === 'goal_home_onetimer') instant = pick(FALLBACK_GOAL_CALLS.oneTimer);
    else if (eventKind === 'goal_home') instant = pick(FALLBACK_GOAL_CALLS.home);
    else if (eventKind === 'goal_away') instant = pick(FALLBACK_GOAL_CALLS.away);
    else if (eventKind === 'big_hit') instant = pick(FALLBACK_GOAL_CALLS.hit);
    else if (eventKind === 'post') instant = pick(FALLBACK_GOAL_CALLS.post);
    else if (eventKind === 'save') instant = pick(FALLBACK_GOAL_CALLS.save);
    else if (eventKind === 'overdrive') instant = pick(FALLBACK_GOAL_CALLS.overdrive);

    if (instant) onLine(instant, false);

    // Upgrade with live AI commentary if Ollama is running locally (goals & game-over)
    if (!this.ollamaReady || !eventKind.startsWith('goal') && eventKind !== 'game_over') return;
    try {
      const prompt = `You are a hyped 2026 cyber-hockey broadcast play-by-play announcer. ${context} Shout ONE electric 7-to-12 word call. No quotes, no emojis.`;
      const res = await fetch('http://127.0.0.1:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.ollamaModel,
          prompt,
          stream: false,
          keep_alive: '20m',
          options: { num_predict: 28, temperature: 0.85 }
        }),
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) return;
      const data = await res.json();
      const line = String(data.response || '')
        .trim()
        .split(/\r?\n/)[0]
        .replace(/^["']|["']$/g, '')
        .trim();
      if (line.length > 6) {
        onLine(line.toUpperCase(), true);
      }
    } catch {
      // fallback already shown
    }
  }
}
