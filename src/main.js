import * as THREE from 'three';
import { FRANCHISES, DIFFICULTY_TIERS, getDailyChallenge, getTodayKey } from './teams.js';
import { SoundEngine2026 } from './audio.js';
import { Arena2026, RINK } from './arena3d.js';
import { createSkaterMesh, syncSkaterVisual, FXManager2026 } from './skater3d.js';
import {
  createSkaterState,
  stepSkaterMovement,
  findBestPassTarget,
  computeSkaterAI,
  stepPuckPhysics
} from './physics.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const SAVE_KEY = 'hockey_arcade_2026_save_v1';
function loadCareer() {
  try {
    return (
      JSON.parse(localStorage.getItem(SAVE_KEY)) || {
        cups: 0,
        goals: 0,
        dailyStreak: 0,
        lastDailyWonDate: null
      }
    );
  } catch {
    return { cups: 0, goals: 0, dailyStreak: 0, lastDailyWonDate: null };
  }
}
function saveCareer(c) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(c));
  } catch {}
}

const CAM_MODES = ['broadcast', 'action', 'chase', 'overhead'];
const CAM_LABELS = {
  broadcast: 'BROADCAST',
  action: 'ICE ACTION',
  chase: '3P CHASE',
  overhead: 'OVERHEAD 94'
};

class HockeyGame2026 {
  constructor() {
    this.container = document.getElementById('arena-canvas-wrap');
    this.arena = new Arena2026(this.container);
    this.fx = new FXManager2026(this.arena.scene);
    this.sound = new SoundEngine2026();
    this.career = loadCareer();

    // Menu configuration state
    this.mode = 'quick'; // 'quick' | 'cup' | 'daily' | 'shootout'
    this.homeIdx = 0; // Detroit Cyber Vipers
    this.awayIdx = 2; // Wasteland Mutant Skulls
    this.difficulty = 'Pro';
    this.playersMode = '1p'; // '1p' | '2p-versus' | '2p-coop'
    this.cameraMode = 'broadcast';
    this.cupRound = 0; // 0=QF, 1=SF, 2=Final
    this.cupOpponents = [3, 1, 4];

    // Live match state
    this.state = 'MENU'; // 'MENU' | 'PLAYING' | 'GOAL_CELEB' | 'PAUSED' | 'SHOOTOUT' | 'GAME_OVER'
    this.skaters = [];
    this.puck = {
      x: 0,
      y: 0.06,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      carrier: null,
      pickupCooldown: 0,
      shotKind: 'normal',
      lastTouchHome: null,
      prevTouchHome: null,
      lastTouchAway: null,
      prevTouchAway: null
    };

    this.score = { home: 0, away: 0 };
    this.stats = {
      homeShots: 0,
      awayShots: 0,
      homeHits: 0,
      awayHits: 0,
      home1T: 0,
      away1T: 0
    };
    this.period = 1;
    this.periodDuration = 60;
    this.timeLeft = 60;
    this.modifier = null;

    this.overdrive = { home: 0, away: 0, homeTimer: 0, awayTimer: 0 };
    this.goalCelebTimer = 0;
    this.hitStopTimer = 0;
    this.shakeAmount = 0;
    this.shootoutState = null;

    // Input state
    this.keys = new Set();
    this.p1SpaceHeld = false;
    this.p2ShootHeld = false;
    this.prevPadButtons = [new Set(), new Set()];
    this.touchMove = { x: 0, z: 0 };

    // Smooth camera state
    this.camPos = new THREE.Vector3(0, 21, 24);
    this.camLook = new THREE.Vector3(0, 0.8, 0);

    this._bindUI();
    this._bindInputs();
    this._refreshMenuUI();

    // Spawn live 3D AI-vs-AI attract match behind menu!
    this._setupMatchEntities(true);

    window.addEventListener('resize', () => this.arena.resize());
    this.lastTs = performance.now();
    this.elapsedSec = 0;
    requestAnimationFrame((ts) => this._frame(ts));
  }

  get homeFranchise() {
    return FRANCHISES[this.homeIdx];
  }
  get awayFranchise() {
    return FRANCHISES[this.awayIdx];
  }

  _bindUI() {
    const $ = (id) => document.getElementById(id);

    // Mode tabs
    document.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sound.unlock();
        document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.mode = btn.dataset.mode;
        if (this.mode === 'cup') {
          this.cupRound = 0;
          this._rollCupBracket();
          this.awayIdx = this.cupOpponents[0];
        } else if (this.mode === 'daily') {
          const dc = getDailyChallenge();
          this.homeIdx = FRANCHISES.findIndex((f) => f.id === dc.homeTeamId);
          this.awayIdx = FRANCHISES.findIndex((f) => f.id === dc.awayTeamId);
          this.difficulty = dc.difficulty;
        }
        this._refreshMenuUI();
      });
    });

    $('home-prev').onclick = () => {
      if (this.mode === 'daily') return;
      this.homeIdx = (this.homeIdx - 1 + FRANCHISES.length) % FRANCHISES.length;
      if (this.homeIdx === this.awayIdx) this.homeIdx = (this.homeIdx - 1 + FRANCHISES.length) % FRANCHISES.length;
      this._refreshMenuUI();
    };
    $('home-next').onclick = () => {
      if (this.mode === 'daily') return;
      this.homeIdx = (this.homeIdx + 1) % FRANCHISES.length;
      if (this.homeIdx === this.awayIdx) this.homeIdx = (this.homeIdx + 1) % FRANCHISES.length;
      this._refreshMenuUI();
    };
    $('away-prev').onclick = () => {
      if (this.mode === 'daily' || this.mode === 'cup') return;
      this.awayIdx = (this.awayIdx - 1 + FRANCHISES.length) % FRANCHISES.length;
      if (this.awayIdx === this.homeIdx) this.awayIdx = (this.awayIdx - 1 + FRANCHISES.length) % FRANCHISES.length;
      this._refreshMenuUI();
    };
    $('away-next').onclick = () => {
      if (this.mode === 'daily' || this.mode === 'cup') return;
      this.awayIdx = (this.awayIdx + 1) % FRANCHISES.length;
      if (this.awayIdx === this.homeIdx) this.awayIdx = (this.awayIdx + 1) % FRANCHISES.length;
      this._refreshMenuUI();
    };

    $('diff-row').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        if (this.mode === 'daily') return;
        this.difficulty = b.dataset.diff;
        this._refreshMenuUI();
      };
    });

    $('players-row').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        this.playersMode = b.dataset.players;
        this._refreshMenuUI();
      };
    });

    $('cam-row').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        this.cameraMode = b.dataset.cam;
        $('cam-label').textContent = CAM_LABELS[this.cameraMode];
        this._refreshMenuUI();
      };
    });

    $('btn-drop-puck').onclick = () => this.startMatch();
    $('btn-cam').onclick = () => this.cycleCamera();
    $('btn-mute').onclick = () => {
      const m = this.sound.toggleMute();
      $('btn-mute').textContent = m ? '🔇 [M]' : '🔊 [M]';
    };
    $('btn-pause').onclick = () => this.togglePause();
    $('btn-resume').onclick = () => this.togglePause();
    $('btn-restart').onclick = () => this.startMatch();
    $('btn-quit-menu').onclick = () => this.returnToMenu();
    $('btn-go-menu').onclick = () => this.returnToMenu();
    $('btn-next-action').onclick = () => this.handlePostGamePrimary();
  }

  _rollCupBracket() {
    const pool = FRANCHISES.map((_, idx) => idx).filter((idx) => idx !== this.homeIdx);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    this.cupOpponents = pool.slice(0, 3);
  }

  _renderStatBars(el, stats, color) {
    const rows = [
      ['SPD', stats.speed],
      ['SHOT', stats.shot],
      ['HIT', stats.check],
      ['PASS', stats.pass],
      ['GOAL', stats.goalie]
    ];
    el.innerHTML = rows
      .map(
        ([lbl, val]) => `
        <div class="sbar-row">
          <span>${lbl}</span>
          <div class="sbar-track"><div class="sbar-fill" style="width:${val}%;background:${color}"></div></div>
          <b>${val}</b>
        </div>`
      )
      .join('');
  }

  _refreshMenuUI() {
    const $ = (id) => document.getElementById(id);
    const home = this.homeFranchise;
    const away = this.awayFranchise;

    $('stat-cups').textContent = String(this.career.cups);
    $('stat-streak').textContent = String(this.career.dailyStreak);
    $('stat-goals').textContent = String(this.career.goals);

    $('home-swatch').textContent = home.abbr;
    $('home-swatch').style.background = `linear-gradient(135deg, ${home.primary}, ${home.dark})`;
    $('home-city').textContent = home.city;
    $('home-name').textContent = home.name;
    $('home-arch').textContent = home.archetype;
    this._renderStatBars($('home-bars'), home.stats, home.primary);

    $('away-swatch').textContent = away.abbr;
    $('away-swatch').style.background = `linear-gradient(135deg, ${away.primary}, ${away.dark})`;
    $('away-city').textContent = away.city;
    $('away-name').textContent = away.name;
    $('away-arch').textContent = away.archetype;
    this._renderStatBars($('away-bars'), away.stats, away.primary);

    $('diff-row').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.diff === this.difficulty);
    });
    $('players-row').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.players === this.playersMode);
    });
    $('cam-row').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.cam === this.cameraMode);
    });

    // Daily panel
    const dailyPanel = $('daily-panel');
    if (this.mode === 'daily') {
      const dc = getDailyChallenge();
      dailyPanel.classList.remove('hidden');
      $('daily-date-tag').textContent = `DAILY CHALLENGE • ${dc.dateKey}`;
      $('daily-title').textContent = `${dc.title} (${dc.subtitle})`;
      $('daily-desc').textContent = dc.modifier.desc;
      const done = this.career.lastDailyWonDate === getTodayKey();
      $('daily-status-badge').textContent = done ? '✓ COMPLETED TODAY' : 'LIVE CHALLENGE';
    } else {
      dailyPanel.classList.add('hidden');
    }

    // Cup panel
    const cupPanel = $('cup-panel');
    if (this.mode === 'cup') {
      cupPanel.classList.remove('hidden');
      for (let i = 0; i < 3; i++) {
        const el = $(`cup-step-${i}`);
        el.classList.toggle('current', i === this.cupRound);
        el.classList.toggle('won', i < this.cupRound);
      }
    } else {
      cupPanel.classList.add('hidden');
    }
  }

  _bindInputs() {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
      this.sound.unlock();
      const repeat = e.repeat;
      this.keys.add(e.code);

      if (this.state === 'MENU' && e.code === 'Enter' && !repeat) {
        this.startMatch();
        return;
      }

      if (this.state === 'GAME_OVER' && !repeat) {
        if (e.code === 'Enter' || e.code === 'KeyR') this.handlePostGamePrimary();
        else if (e.code === 'KeyM' || e.code === 'Escape') this.returnToMenu();
        return;
      }

      if ((e.code === 'KeyP' || e.code === 'Escape') && !repeat) {
        if (this.state === 'PAUSED' && e.code === 'Escape') {
          this.returnToMenu();
        } else if (this.state === 'PLAYING' || this.state === 'SHOOTOUT' || this.state === 'PAUSED') {
          this.togglePause();
        }
        return;
      }

      if (this.state === 'PAUSED' && e.code === 'KeyR' && !repeat) {
        this.startMatch();
        return;
      }

      if (e.code === 'KeyV' && !repeat) {
        this.cycleCamera();
      }
      if (e.code === 'KeyM' && !repeat && this.state !== 'GAME_OVER') {
        const m = this.sound.toggleMute();
        document.getElementById('btn-mute').textContent = m ? '🔇 [M]' : '🔊 [M]';
      }

      if (this.state === 'GOAL_CELEB' && (e.code === 'Space' || e.code === 'Enter') && !repeat) {
        this._finishGoalCelebration();
        return;
      }

      if ((this.state === 'PLAYING' || this.state === 'SHOOTOUT') && !repeat) {
        // Player 1 Actions
        if (e.code === 'Space') {
          this._onShootPress('p1');
          this.p1SpaceHeld = true;
        }
        if (e.code === 'KeyQ') this._onPassOrCall('p1');
        if (e.code === 'KeyE' || e.code === 'KeyF') this._onDeke('p1');
        if (e.code === 'KeyC') this._onBodyCheck('p1');
        if (e.code === 'KeyR') this._onPokeCheck('p1');
        if (e.code === 'Tab') this._onSwitchSkater('p1');
        if (e.code === 'KeyX') this._onActivateOverdrive('home');

        // Player 2 Keyboard Actions (in 2p modes: Enter = Shoot, Slash = Pass, Period = Check)
        if (this.playersMode !== '1p') {
          if (e.code === 'Enter' || e.code === 'Numpad0') {
            this._onShootPress('p2');
            this.p2ShootHeld = true;
          }
          if (e.code === 'Slash' || e.code === 'Numpad1') this._onPassOrCall('p2');
          if (e.code === 'Period' || e.code === 'Numpad2') this._onBodyCheck('p2');
          if (e.code === 'Comma') this._onDeke('p2');
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space' && this.p1SpaceHeld) {
        this.p1SpaceHeld = false;
        this._onShootRelease('p1');
      }
      if ((e.code === 'Enter' || e.code === 'Numpad0') && this.p2ShootHeld) {
        this.p2ShootHeld = false;
        this._onShootRelease('p2');
      }
    });

    // Touch joystick & buttons
    const stickZone = document.getElementById('touch-stick-zone');
    const stickKnob = document.getElementById('touch-stick-knob');
    let stickTouchId = null;

    window.addEventListener(
      'touchstart',
      () => {
        this.sound.unlock();
        document.getElementById('touch-layer').classList.remove('hidden');
      },
      { once: true }
    );

    stickZone.addEventListener('pointerdown', (e) => {
      if (stickTouchId !== null) return;
      stickTouchId = e.pointerId;
      stickZone.setPointerCapture(e.pointerId);
    });
    stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickTouchId) return;
      const r = stickZone.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = (e.clientX - cx) / (r.width / 2);
      let dz = (e.clientY - cy) / (r.height / 2);
      const len = Math.hypot(dx, dz);
      if (len > 1) {
        dx /= len;
        dz /= len;
      }
      this.touchMove = { x: dx, z: dz };
      stickKnob.style.transform = `translate(${dx * 32}px, ${dz * 32}px)`;
    });
    const endStick = (e) => {
      if (e.pointerId !== stickTouchId) return;
      stickTouchId = null;
      this.touchMove = { x: 0, z: 0 };
      stickKnob.style.transform = 'translate(0,0)';
    };
    stickZone.addEventListener('pointerup', endStick);
    stickZone.addEventListener('pointercancel', endStick);

    document.querySelectorAll('.t-btn').forEach((btn) => {
      const act = btn.dataset.act;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (act === 'shoot') {
          this._onShootPress('p1');
          this.p1SpaceHeld = true;
        } else if (act === 'pass') this._onPassOrCall('p1');
        else if (act === 'deke') this._onDeke('p1');
        else if (act === 'check') this._onBodyCheck('p1');
      });
      const releaseTouchBtn = () => {
        if (act === 'shoot' && this.p1SpaceHeld) {
          this.p1SpaceHeld = false;
          this._onShootRelease('p1');
        }
      };
      btn.addEventListener('pointerup', releaseTouchBtn);
      btn.addEventListener('pointercancel', releaseTouchBtn);
      btn.addEventListener('pointerleave', releaseTouchBtn);
    });

    const resetInputs = () => {
      this.keys.clear();
      this.p1SpaceHeld = false;
      this.p2ShootHeld = false;
      stickTouchId = null;
      this.touchMove = { x: 0, z: 0 };
      stickKnob.style.transform = 'translate(0,0)';
    };
    window.addEventListener('blur', resetInputs);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resetInputs();
    });
  }

  cycleCamera() {
    const idx = (CAM_MODES.indexOf(this.cameraMode) + 1) % CAM_MODES.length;
    this.cameraMode = CAM_MODES[idx];
    document.getElementById('cam-label').textContent = CAM_LABELS[this.cameraMode];
  }

  togglePause() {
    if (this.state === 'PLAYING' || this.state === 'SHOOTOUT') {
      this._prePauseState = this.state;
      this.state = 'PAUSED';
      document.getElementById('pause-overlay').classList.remove('hidden');
    } else if (this.state === 'PAUSED') {
      this.state = this._prePauseState || 'PLAYING';
      document.getElementById('pause-overlay').classList.add('hidden');
    }
  }

  returnToMenu() {
    this.state = 'MENU';
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('gameover-overlay').classList.add('hidden');
    document.getElementById('hud-layer').classList.add('hidden');
    document.getElementById('goal-banner').classList.add('hidden');
    document.getElementById('menu-overlay').classList.remove('hidden');
    this._refreshMenuUI();
    this._setupMatchEntities(true);
  }

  startMatch() {
    this.sound.unlock();
    document.getElementById('menu-overlay').classList.add('hidden');
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('gameover-overlay').classList.add('hidden');
    document.getElementById('goal-banner').classList.add('hidden');
    document.getElementById('hud-layer').classList.remove('hidden');

    if (this.mode === 'daily') {
      const dc = getDailyChallenge();
      this.modifier = dc.modifier;
      this.difficulty = dc.difficulty;
    } else if (this.mode === 'cup') {
      this.modifier = null;
      this.awayIdx = this.cupOpponents[this.cupRound];
      this.difficulty = ['Pro', 'AllStar', 'Mutant2026'][this.cupRound] || 'Pro';
    } else {
      this.modifier = null;
    }

    this.score = {
      home: 0,
      away: this.modifier?.startScoreAway || 0
    };
    this.stats = { homeShots: 0, awayShots: 0, homeHits: 0, awayHits: 0, home1T: 0, away1T: 0 };
    this.overdrive = { home: 0, away: 0, homeTimer: 0, awayTimer: 0 };
    this.period = this.modifier?.startPeriod || 1;
    this.periodDuration = this.modifier?.periodSec || 60;
    this.timeLeft = this.periodDuration;

    const centerLbl =
      this.mode === 'cup'
        ? 'NEXUS CUP'
        : this.mode === 'daily'
          ? 'DAILY 2026'
          : `${this.homeFranchise.abbr} ARENA`;
    this.arena.resurfaceZamboni(this.homeFranchise.primary, this.awayFranchise.primary, centerLbl);
    this.arena.resetWaterBottles();

    this._setupMatchEntities(false);

    if (this.mode === 'shootout') {
      this._beginShootout();
    } else {
      this.state = 'PLAYING';
      this.sound.playWhistle();
      this.showCallout(
        `PUCK DROP! ${this.homeFranchise.city} VS ${this.awayFranchise.city}!`,
        'LIVE 2026'
      );
    }

    this._syncScorebug();
  }

  _clearEntities() {
    for (const s of this.skaters) {
      if (s.mesh) this.arena.scene.remove(s.mesh);
    }
    this.skaters = [];
  }

  _setupMatchEntities(attractAiOnly = false) {
    this._clearEntities();
    const home = this.homeFranchise;
    const away = this.awayFranchise;

    const homeSpecs = [
      { role: 'C', x: -5.5, z: 0, num: 91, ctrl: attractAiOnly ? 'ai' : 'p1' },
      {
        role: 'LW',
        x: -10.5,
        z: -5.8,
        num: 17,
        ctrl: !attractAiOnly && this.playersMode === '2p-coop' ? 'p2' : 'ai'
      },
      { role: 'RW', x: -10.5, z: 5.8, num: 88, ctrl: 'ai' },
      { role: 'G', x: -RINK.GOAL_X + 1.35, z: 0, num: 31, goalie: true, ctrl: 'ai' }
    ];

    const awaySpecs = [
      {
        role: 'C',
        x: 5.5,
        z: 0,
        num: 97,
        ctrl: !attractAiOnly && this.playersMode === '2p-versus' ? 'p2' : 'ai'
      },
      { role: 'LW', x: 10.5, z: -5.8, num: 29, ctrl: 'ai' },
      { role: 'RW', x: 10.5, z: 5.8, num: 13, ctrl: 'ai' },
      { role: 'G', x: RINK.GOAL_X - 1.35, z: 0, num: 35, goalie: true, ctrl: 'ai' }
    ];

    for (const sp of homeSpecs) {
      const sk = createSkaterState({
        id: `home_${sp.role}`,
        team: 'home',
        role: sp.role,
        x: sp.x,
        z: sp.z,
        number: sp.num,
        franchise: home,
        isGoalie: Boolean(sp.goalie),
        controller: sp.ctrl
      });
      sk.mesh = createSkaterMesh(sk, home);
      this.arena.scene.add(sk.mesh);
      this.skaters.push(sk);
    }

    for (const sp of awaySpecs) {
      const sk = createSkaterState({
        id: `away_${sp.role}`,
        team: 'away',
        role: sp.role,
        x: sp.x,
        z: sp.z,
        number: sp.num,
        franchise: away,
        isGoalie: Boolean(sp.goalie),
        controller: sp.ctrl
      });
      sk.mesh = createSkaterMesh(sk, away);
      this.arena.scene.add(sk.mesh);
      this.skaters.push(sk);
    }

    this._resetFaceoffPositions();
  }

  _resetFaceoffPositions() {
    const spots = {
      home_C: [-4.2, 0],
      home_LW: [-9.8, -5.8],
      home_RW: [-9.8, 5.8],
      home_G: [-RINK.GOAL_X + 1.35, 0],
      away_C: [4.2, 0],
      away_LW: [9.8, -5.8],
      away_RW: [9.8, 5.8],
      away_G: [RINK.GOAL_X - 1.35, 0]
    };

    for (const s of this.skaters) {
      const [x, z] = spots[s.id] || [0, 0];
      s.x = x;
      s.z = z;
      s.vx = 0;
      s.vz = 0;
      s.fx = s.team === 'home' ? 1 : -1;
      s.fz = 0;
      s.shotCharge = 0;
      s.stunTimer = 0;
      s.oneTimerPrimed = 0;
    }

    this.puck.x = 0;
    this.puck.y = 1.6; // Drops onto center ice!
    this.puck.z = 0;
    this.puck.vx = (Math.random() - 0.5) * 1.5;
    this.puck.vy = -2;
    this.puck.vz = (Math.random() - 0.5) * 1.5;
    this.puck.carrier = null;
    this.puck.pickupCooldown = 0.25;
    this.puck.shotKind = 'normal';
    this.fx.trailHistory = [];
  }

  _getControlledSkater(slot = 'p1') {
    return this.skaters.find((s) => s.controller === slot) || null;
  }

  _addOverdrive(team, amount) {
    const mult = this.modifier?.overdriveMult || 1.0;
    if (team === 'home' && this.overdrive.homeTimer <= 0) {
      this.overdrive.home = Math.min(100, this.overdrive.home + amount * mult);
    } else if (team === 'away' && this.overdrive.awayTimer <= 0) {
      this.overdrive.away = Math.min(100, this.overdrive.away + amount * mult);
    }
  }

  _onActivateOverdrive(team) {
    if (team === 'home' && this.overdrive.home >= 100 && this.overdrive.homeTimer <= 0) {
      this.overdrive.home = 0;
      this.overdrive.homeTimer = 10.0;
      for (const s of this.skaters) {
        if (s.team === 'home') {
          s.overdriveActive = true;
          s.stamina = 100;
        }
      }
      this.sound.playOverdrive();
      this.arena.triggerLedEvent(`${this.homeFranchise.name} OVERDRIVE SURGE!`, this.homeFranchise.primary, 4);
      this.sound.generateCallout('overdrive', '', (line) => this.showCallout(line, 'OVERDRIVE'));
    }
  }

  _onShootPress(slot) {
    const sk = this._getControlledSkater(slot);
    if (!sk) return;

    // If puck is loose / incoming pass -> prime a blistering ONE-TIMER!
    if (this.puck.carrier !== sk) {
      sk.oneTimerPrimed = 0.65;
      return;
    }

    if (sk.shootCooldown <= 0) {
      sk.shotCharge = 0.08;
    }
  }

  _onShootRelease(slot) {
    const sk = this._getControlledSkater(slot);
    if (!sk) return;
    if (this.puck.carrier === sk && sk.shootCooldown <= 0) {
      const power = clamp(sk.shotCharge, 0.15, 1.0);
      sk.shotCharge = 0;
      this._fireShot(sk, power, false);
    } else {
      sk.shotCharge = 0;
    }
  }

  _fireShot(shooter, chargePower = 0.4, isOneTimer = false) {
    const isHome = shooter.team === 'home';
    const targetGoalX = isHome ? RINK.GOAL_X : -RINK.GOAL_X;

    // Aim corner with shooter facing/velocity Z
    const cornerAimZ = clamp(
      shooter.fz * 2.8 + shooter.z * 0.18 + (Math.random() - 0.5) * 0.45,
      -RINK.GOAL_HALF_Z + 0.22,
      RINK.GOAL_HALF_Z - 0.22
    );

    const dx = targetGoalX - shooter.x;
    const dz = cornerAimZ - shooter.z;
    const dist = Math.max(1, Math.hypot(dx, dz));

    const modShot = this.modifier?.shotSpeedMult || 1.0;
    const statBonus = 1 + (shooter.shotStat - 85) * 0.012;
    const odBonus = shooter.overdriveActive ? 1.24 : 1.0;
    const baseVel = isOneTimer ? 34.5 : 22.0 + chargePower * 12.5;
    const shotSpeed = baseVel * statBonus * odBonus * modShot;

    this.puck.carrier = null;
    this.puck.pickupCooldown = 0.28;
    this.puck.vx = (dx / dist) * shotSpeed;
    this.puck.vz = (dz / dist) * shotSpeed;
    // Charged slapshots & one-timers elevate toward the top shelf!
    const loft = isOneTimer ? 1.38 : chargePower > 0.45 ? 0.85 + chargePower * 0.62 : 0.35;
    const flightT = clamp(dist / shotSpeed, 0.12, 0.85);
    this.puck.vy = (loft - this.puck.y) / flightT + 0.5 * 24.0 * flightT * 0.52;
    this.puck.shotKind = shooter.overdriveActive
      ? 'overdrive'
      : isOneTimer
        ? 'onetimer'
        : chargePower > 0.55
          ? 'slap'
          : 'wrist';
    this.puck.lastShotMph = Math.round(78 + (shotSpeed - 20) * 3.4);
    this.puck.goalieTested = false;

    shooter.shootCooldown = 0.42;
    shooter.swingTimer = 0.26;
    shooter.fx = dx / dist;
    shooter.fz = dz / dist;

    if (isHome) {
      this.stats.homeShots++;
      if (isOneTimer) this.stats.home1T++;
    } else {
      this.stats.awayShots++;
      if (isOneTimer) this.stats.away1T++;
    }

    if (isOneTimer) {
      this.fx.spawnHitBurst(shooter.x, shooter.z, '#e879f9', 18);
      this.shakeAmount = Math.max(this.shakeAmount, 0.35);
      this._addOverdrive(shooter.team, 22);
      this.arena.triggerLedEvent('⚡ BLISTERING ONE-TIMER BLAST! ⚡', '#e879f9', 2.0);
    }

    this.sound.playShot(chargePower, isOneTimer);
    this._syncScorebug();
  }

  _onPassOrCall(slot) {
    if (this.state === 'SHOOTOUT') return;
    const sk = this._getControlledSkater(slot);
    if (!sk) return;

    // 1. Human has puck -> crisp lead pass to best open teammate!
    if (this.puck.carrier === sk) {
      const mates = this.skaters.filter((s) => s.team === sk.team && !s.isGoalie && s !== sk);
      const target = findBestPassTarget(sk, mates);
      if (target) {
        this._executePass(sk, target);
        // Auto-switch control to receiver so the player can rip a One-Timer immediately!
        if (target.controller === 'ai') {
          sk.controller = 'ai';
          target.controller = slot;
        }
      }
      return;
    }

    // 2. AI Teammate has puck -> CALL FOR TAPE-TO-TAPE PASS!
    if (this.puck.carrier && this.puck.carrier.team === sk.team && this.puck.carrier.controller === 'ai') {
      this._executePass(this.puck.carrier, sk);
    }
  }

  _executePass(passer, receiver) {
    const passSpeed = 23.5 + (passer.passStat - 85) * 0.25;
    const dist = Math.hypot(receiver.x - passer.x, receiver.z - passer.z);
    const leadT = clamp(dist / passSpeed, 0.08, 0.55);
    const tx = receiver.x + receiver.vx * leadT;
    const tz = receiver.z + receiver.vz * leadT;
    const dx = tx - this.puck.x;
    const dz = tz - this.puck.z;
    const d = Math.max(0.5, Math.hypot(dx, dz));

    this.puck.carrier = null;
    this.puck.pickupCooldown = 0.16;
    this.puck.vx = (dx / d) * passSpeed;
    this.puck.vz = (dz / d) * passSpeed;
    this.puck.vy = 0.9; // Crisp saucer pass skim
    this.puck.passTarget = receiver;
    this.puck.shotKind = 'pass';
    passer.swingTimer = 0.18;
    this.sound.playPass();
  }

  _onDeke(slot) {
    const sk = this._getControlledSkater(slot);
    if (!sk || sk.dekeCooldown > 0 || sk.stamina < 15) return;
    sk.stamina -= 15;
    sk.dekeTimer = 0.28;
    sk.dekeCooldown = 0.85;
    // Lateral burst juke
    const perpX = -sk.fz;
    const perpZ = sk.fx;
    const dir = Math.random() < 0.5 ? 1 : -1;
    sk.vx += perpX * dir * 5.5 + sk.fx * 3.2;
    sk.vz += perpZ * dir * 5.5 + sk.fz * 3.2;
    this.fx.spawnSnowSpray(sk.x, sk.z, sk.vx, sk.vz);
    this.sound.playIceSpray();
    this._addOverdrive(sk.team, 8);
  }

  _onBodyCheck(slot) {
    const sk = this._getControlledSkater(slot);
    if (!sk || sk.checkCooldown > 0 || sk.stamina < 12) return;
    this._performBodyCheck(sk);
  }

  _performBodyCheck(attacker) {
    attacker.checkCooldown = 0.72;
    attacker.checkLungeTimer = 0.24;
    attacker.stamina = Math.max(0, attacker.stamina - 12);
    attacker.vx += attacker.fx * 5.2;
    attacker.vz += attacker.fz * 5.2;

    let hitSomeone = false;
    for (const opp of this.skaters) {
      if (opp.team === attacker.team || opp.isGoalie || opp.stunTimer > 0 || opp.overdriveActive) continue;
      const dx = opp.x - attacker.x;
      const dz = opp.z - attacker.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.35) {
        const nx = dx / (dist || 1);
        const nz = dz / (dist || 1);
        const force = (13.5 + (attacker.checkStat - 85) * 0.25) * (this.modifier?.checkForceMult || 1.0);
        opp.vx = nx * force;
        opp.vz = nz * force;
        opp.stunTimer = 1.05;
        opp.shotCharge = 0;

        if (this.puck.carrier === opp) {
          this.puck.carrier = null;
          this.puck.pickupCooldown = 0.22;
          this.puck.vx = nx * 7 + (Math.random() - 0.5) * 4;
          this.puck.vz = nz * 7 + (Math.random() - 0.5) * 4;
          this.puck.vy = 2.2;
        }

        const nearBoards = Math.abs(opp.x) > RINK.HALF_W - 3.5 || Math.abs(opp.z) > RINK.HALF_Z - 3.2;
        if (nearBoards) {
          this.arena.triggerGlassImpact();
          this.arena.triggerLedEvent('💥 CRUSHING BOARD CHECK! 💥', '#f97316', 1.8);
        }

        this.fx.spawnHitBurst(
          (attacker.x + opp.x) * 0.5,
          (attacker.z + opp.z) * 0.5,
          attacker.team === 'home' ? this.homeFranchise.primary : this.awayFranchise.primary,
          24
        );
        this.sound.playBoardHit(true);
        this.shakeAmount = nearBoards ? 0.55 : 0.34;
        this.hitStopTimer = 0.045;
        hitSomeone = true;

        if (attacker.team === 'home') this.stats.homeHits++;
        else this.stats.awayHits++;
        this._addOverdrive(attacker.team, 16);

        if (nearBoards && Math.random() < 0.55) {
          this.sound.generateCallout('big_hit', '', (line) => this.showCallout(line, 'BIG HIT'));
        }
        break;
      }
    }
    return hitSomeone;
  }

  _onPokeCheck(slot) {
    const sk = this._getControlledSkater(slot);
    if (!sk || sk.pokeCooldown > 0) return;
    sk.pokeCooldown = 0.52;
    sk.pokeTimer = 0.22;

    if (this.puck.carrier && this.puck.carrier.team !== sk.team && this.puck.carrier.dekeTimer <= 0) {
      const c = this.puck.carrier;
      const dist = Math.hypot(c.x - sk.x, c.z - sk.z);
      if (dist < 2.65) {
        this.puck.carrier = null;
        this.puck.pickupCooldown = 0.28;
        this.puck.vx = sk.fx * 9.5 + (Math.random() - 0.5) * 3;
        this.puck.vz = sk.fz * 9.5 + (Math.random() - 0.5) * 3;
        this.sound.playPass();
        this._addOverdrive(sk.team, 10);
      }
    }
  }

  _onSwitchSkater(slot) {
    if (this.state === 'SHOOTOUT') return;
    const cur = this._getControlledSkater(slot);
    if (!cur || this.puck.carrier === cur) return;
    const candidates = this.skaters.filter(
      (s) => s.team === cur.team && !s.isGoalie && s.controller === 'ai'
    );
    if (!candidates.length) return;
    candidates.sort(
      (a, b) =>
        Math.hypot(a.x - this.puck.x, a.z - this.puck.z) -
        Math.hypot(b.x - this.puck.x, b.z - this.puck.z)
    );
    cur.controller = 'ai';
    candidates[0].controller = slot;
  }

  _readHumanInput(slot) {
    let mx = 0;
    let mz = 0;
    let sprint = false;
    let strafe = false;

    if (slot === 'p1') {
      if (this.keys.has('KeyA') || (this.playersMode === '1p' && this.keys.has('ArrowLeft'))) mx -= 1;
      if (this.keys.has('KeyD') || (this.playersMode === '1p' && this.keys.has('ArrowRight'))) mx += 1;
      if (this.keys.has('KeyW') || (this.playersMode === '1p' && this.keys.has('ArrowUp'))) mz -= 1;
      if (this.keys.has('KeyS') || (this.playersMode === '1p' && this.keys.has('ArrowDown'))) mz += 1;
      sprint =
        this.keys.has('ShiftLeft') ||
        (this.playersMode === '1p' && this.keys.has('ShiftRight'));
      strafe = this.keys.has('ControlLeft');
      mx += this.touchMove.x;
      mz += this.touchMove.z;
    } else if (slot === 'p2') {
      if (this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('ArrowRight')) mx += 1;
      if (this.keys.has('ArrowUp')) mz -= 1;
      if (this.keys.has('ArrowDown')) mz += 1;
      sprint = this.keys.has('ShiftRight');
      strafe = this.keys.has('ControlRight');
    }

    // Poll HTML5 Gamepad API
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const padIdx = slot === 'p1' ? 0 : 1;
    const pad = pads[padIdx];
    if (pad) {
      const ax = pad.axes[0] || 0;
      const az = pad.axes[1] || 0;
      if (Math.abs(ax) > 0.2) mx += ax;
      if (Math.abs(az) > 0.2) mz += az;
      if (pad.buttons[14]?.pressed) mx -= 1;
      if (pad.buttons[15]?.pressed) mx += 1;
      if (pad.buttons[12]?.pressed) mz -= 1;
      if (pad.buttons[13]?.pressed) mz += 1;
      if (pad.buttons[4]?.pressed || pad.buttons[5]?.pressed) sprint = true;
      if (pad.buttons[6]?.pressed) strafe = true;

      const pressed = new Set();
      pad.buttons.forEach((b, idx) => {
        if (b.pressed) pressed.add(idx);
      });
      const prev = this.prevPadButtons[padIdx];
      if (pressed.has(0) && !prev.has(0)) this._onShootPress(slot);
      if (!pressed.has(0) && prev.has(0)) this._onShootRelease(slot);
      if (pressed.has(2) && !prev.has(2)) this._onPassOrCall(slot);
      if (pressed.has(1) && !prev.has(1)) this._onDeke(slot);
      if (pressed.has(3) && !prev.has(3)) this._onBodyCheck(slot);
      if (pressed.has(7) && !prev.has(7)) this._onSwitchSkater(slot);
      if (pressed.has(9) && !prev.has(9)) this.togglePause();
      this.prevPadButtons[padIdx] = pressed;
    }

    // Rotate input frame when playing in 'action' (North-South) or 'chase' camera so UP always skates up-screen!
    if (this.cameraMode === 'action') {
      // Camera sits at -X looking toward +X: screen-up = +X, screen-right = +Z!
      const rawX = mx;
      const rawZ = mz;
      mx = -rawZ;
      mz = rawX;
    } else if (this.cameraMode === 'chase') {
      let fx = this.camLook.x - this.camPos.x;
      let fz = this.camLook.z - this.camPos.z;
      let len = Math.hypot(fx, fz);
      if (len < 0.001) {
        const sk = this._getControlledSkater(slot);
        fx = sk ? sk.fx : 1;
        fz = sk ? sk.fz : 0;
        len = Math.hypot(fx, fz) || 1;
      }
      fx /= len;
      fz /= len;
      const rawX = mx;
      const rawZ = mz;
      mx = fx * -rawZ - fz * rawX;
      mz = fz * -rawZ + fx * rawX;
    }

    return {
      mx,
      mz,
      sprint,
      strafeTarget: strafe ? this.puck : null
    };
  }

  _resolveSkaterCollisions() {
    for (let i = 0; i < this.skaters.length; i++) {
      for (let j = i + 1; j < this.skaters.length; j++) {
        const a = this.skaters[i];
        const b = this.skaters[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        const minD = a.radius + b.radius;
        if (d > 0.001 && d < minD) {
          const push = (minD - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
        }
      }
    }
  }

  _stepGameplay(dt) {
    const diffCfg = DIFFICULTY_TIERS[this.difficulty] || DIFFICULTY_TIERS.Pro;
    const slowMo = this.state === 'GOAL_CELEB' ? 0.28 : 1.0;
    const simDt = dt * slowMo;

    // Overdrive timers
    if (this.overdrive.homeTimer > 0) {
      this.overdrive.homeTimer = Math.max(0, this.overdrive.homeTimer - dt);
      if (this.overdrive.homeTimer === 0) {
        this.skaters.filter((s) => s.team === 'home').forEach((s) => (s.overdriveActive = false));
      }
    }
    if (this.overdrive.awayTimer > 0) {
      this.overdrive.awayTimer = Math.max(0, this.overdrive.awayTimer - dt);
      if (this.overdrive.awayTimer === 0) {
        this.skaters.filter((s) => s.team === 'away').forEach((s) => (s.overdriveActive = false));
      }
    }

    // Charge slapshots while Shoot held
    const p1 = this._getControlledSkater('p1');
    if (p1 && this.p1SpaceHeld && this.puck.carrier === p1) {
      p1.shotCharge = Math.min(1.0, p1.shotCharge + dt * 1.45);
    }
    const p2 = this._getControlledSkater('p2');
    if (p2 && this.p2ShootHeld && this.puck.carrier === p2) {
      p2.shotCharge = Math.min(1.0, p2.shotCharge + dt * 1.45);
    }

    // Step every skater
    for (const sk of this.skaters) {
      let input;
      if (this.state === 'PLAYING' || this.state === 'SHOOTOUT') {
        if (sk.controller === 'p1') input = this._readHumanInput('p1');
        else if (sk.controller === 'p2') input = this._readHumanInput('p2');
        else input = computeSkaterAI(sk, this, diffCfg);
      } else {
        // Menu attract mode or celebration
        input = this.state === 'MENU' ? computeSkaterAI(sk, this, DIFFICULTY_TIERS.AllStar) : { mx: 0, mz: 0 };
      }

      stepSkaterMovement(
        sk,
        input,
        simDt,
        this.modifier,
        this.arena,
        this.fx,
        this.sound,
        sk.controller === 'p1'
      );

      if ((this.state === 'PLAYING' || this.state === 'MENU') && sk.controller === 'ai') {
        if (input.wantShoot && this.puck.carrier === sk) {
          this._fireShot(sk, 0.35 + Math.random() * 0.55, false);
        } else if (input.wantPass && input.passTarget && this.puck.carrier === sk) {
          this._executePass(sk, input.passTarget);
        } else if (input.wantCheck) {
          this._performBodyCheck(sk);
        }
      }
    }

    this._resolveSkaterCollisions();

    // Goalie Saves & Butterfly Reflex!
    if (!this.puck.carrier && !this.puck.goalieTested && Math.hypot(this.puck.vx, this.puck.vz) > 8) {
      for (const g of this.skaters) {
        if (!g.isGoalie) continue;
        const dist = Math.hypot(g.x - this.puck.x, g.z - this.puck.z);
        if (dist < 1.28 && this.puck.y < 1.95) {
          this.puck.goalieTested = true;
          g.butterflyTimer = 0.65;
          const baseSave = g.team === 'away' ? diffCfg.goalieReflex : 0.68;
          const statMod = (g.goalieStat - 88) * 0.012;
          // One-timers & Overdrive shots are much harder for goalies to stop!
          const shotPenalty =
            this.puck.shotKind === 'onetimer'
              ? 0.26
              : this.puck.shotKind === 'overdrive'
                ? 0.28
                : this.puck.shotKind === 'slap'
                  ? 0.12
                  : 0;
          const saveChance = clamp(baseSave + statMod - shotPenalty, 0.16, 0.88);
          if (Math.random() < saveChance) {
            const clearDir = g.team === 'home' ? 1 : -1;
            this.puck.vx = clearDir * (9 + Math.random() * 5);
            this.puck.vz = (Math.random() - 0.5) * 14;
            this.puck.vy = 1.2;
            this.puck.pickupCooldown = 0.25;
            this.sound.playBoardHit(false);
            this.fx.spawnSnowSpray(g.x, g.z, -this.puck.vx, -this.puck.vz);
            this._addOverdrive(g.team, 12);
            if (Math.random() < 0.45 && this.state === 'PLAYING') {
              this.sound.generateCallout('save', '', (line) => this.showCallout(line, 'SAVE'));
            }
          }
          break;
        }
      }
    }

    // Loose puck pickup — OR instant blistering ONE-TIMER if primed!
    if (!this.puck.carrier && this.puck.pickupCooldown <= 0 && this.puck.y < 1.35) {
      for (const sk of this.skaters) {
        if (sk.isGoalie || sk.stunTimer > 0) continue;
        const d = Math.hypot(sk.x - this.puck.x, sk.z - this.puck.z);
        if (d < 1.18) {
          // Track assists
          if (sk.team === 'home' && this.puck.lastTouchHome !== sk) {
            this.puck.prevTouchHome = this.puck.lastTouchHome;
            this.puck.lastTouchHome = sk;
          } else if (sk.team === 'away' && this.puck.lastTouchAway !== sk) {
            this.puck.prevTouchAway = this.puck.lastTouchAway;
            this.puck.lastTouchAway = sk;
          }

          if (sk.oneTimerPrimed > 0) {
            sk.oneTimerPrimed = 0;
            this._fireShot(sk, 1.0, true);
          } else {
            this.puck.carrier = sk;
            this.puck.passTarget = null;
          }
          break;
        }
      }
    }

    // Step 3D puck & check Goal / Post events
    const puckEvt = stepPuckPhysics(this.puck, simDt, this.arena, this.fx, this.sound);

    if (puckEvt?.event === 'post' && this.state === 'PLAYING') {
      this.sound.generateCallout('post', '', (line) => this.showCallout(line, 'IRON PIPE'));
    } else if (puckEvt?.event === 'goal') {
      if (this.state === 'MENU') {
        this._resetFaceoffPositions();
      } else if (this.state === 'SHOOTOUT') {
        this._resolveShootoutGoal(puckEvt.scoringTeam === this.shootoutState?.turn);
      } else if (this.state === 'PLAYING') {
        this._onGoalScored(puckEvt.scoringTeam, puckEvt.side, puckEvt.topShelf);
      }
    }

    // Shootout attempt clock / dead puck resolution
    if (this.state === 'SHOOTOUT' && this.shootoutState) {
      this._stepShootoutLogic(dt);
    }

    // Match Period Clock
    if (this.state === 'PLAYING') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this._advancePeriod();
      }
    }

    // Goal Celebration Slow-Mo Timer
    if (this.state === 'GOAL_CELEB') {
      this.goalCelebTimer -= dt;
      if (this.goalCelebTimer <= 0) {
        this._finishGoalCelebration();
      }
    }
  }

  _onGoalScored(team, netSide, topShelf) {
    this.score[team]++;
    if (team === 'home') {
      this.career.goals++;
      saveCareer(this.career);
    }

    const franchise = team === 'home' ? this.homeFranchise : this.awayFranchise;
    const scorer = team === 'home' ? this.puck.lastTouchHome : this.puck.lastTouchAway;
    const assist = team === 'home' ? this.puck.prevTouchHome : this.puck.prevTouchAway;
    const wasOneTimer = this.puck.shotKind === 'onetimer';
    const mph = this.puck.lastShotMph || 108;

    this.sound.playGoalHorn(team === 'home');
    this.arena.triggerGoalCelebration(netSide, franchise.primary);
    this.fx.spawnGoalPyro(netSide === 'right' ? RINK.GOAL_X : -RINK.GOAL_X, franchise.primary);
    this.shakeAmount = 0.65;

    const banner = document.getElementById('goal-banner');
    document.getElementById('goal-kicker').textContent = topShelf
      ? '🍾 TOP SHELF! WATER BOTTLE POPPED! • SLOW-MO GOAL CAM'
      : wasOneTimer
        ? '⚡ CROSS-CREASE ONE-TIMER GOAL! • SLOW-MO GOAL CAM'
        : `${franchise.city} ${franchise.name} • LIGHT THE LAMP!`;
    document.getElementById('goal-headline').textContent = `${franchise.abbr} GOAL!`;
    const scorerTxt = scorer ? `#${scorer.number}` : '#91';
    const assistTxt = assist && assist !== scorer ? ` (Ast #${assist.number})` : ' (Unassisted)';
    document.getElementById('goal-meta').textContent = `${scorerTxt}${assistTxt} • ${mph} MPH ${
      wasOneTimer ? 'ONE-TIMER' : 'BLAST'
    }`;
    banner.classList.remove('hidden');

    const callKind =
      team === 'home' ? (wasOneTimer ? 'goal_home_onetimer' : 'goal_home') : 'goal_away';
    this.sound.generateCallout(
      callKind,
      `${franchise.city} ${franchise.name} scored a ${mph} MPH goal! Score is ${this.score.home}-${this.score.away}.`,
      (line, isAi) => this.showCallout(line, isAi ? 'OLLAMA AI' : 'LIVE MIC')
    );

    this.state = 'GOAL_CELEB';
    this.goalCelebTimer = 3.1;
    this._otGoldenWinner = this.period === 4 ? team : null;
    this._syncScorebug();
  }

  _finishGoalCelebration() {
    document.getElementById('goal-banner').classList.add('hidden');
    if (this._otGoldenWinner) {
      this._otGoldenWinner = null;
      this._finishMatch();
      return;
    }
    this.arena.resetWaterBottles();
    this._resetFaceoffPositions();
    this.state = 'PLAYING';
    this.sound.playWhistle();
  }

  _advancePeriod() {
    this.sound.playWhistle();
    if (this.period < 3) {
      this.period++;
      this.timeLeft = this.periodDuration;
      // Zamboni resurfaces clean mirror ice between periods!
      this.arena.resurfaceZamboni(
        this.homeFranchise.primary,
        this.awayFranchise.primary,
        `PERIOD ${this.period}`
      );
      this.arena.resetWaterBottles();
      this._resetFaceoffPositions();
      this.showCallout(`ZAMBONI FRESH ICE! PERIOD ${this.period} UNDERWAY!`, 'INTERMISSION');
    } else if (this.score.home !== this.score.away) {
      this._finishMatch();
    } else if (this.period === 3) {
      this.period = 4;
      this.timeLeft = 60;
      this._resetFaceoffPositions();
      this.arena.triggerLedEvent('⚡ SUDDEN DEATH GOLDEN-GOAL OVERTIME! ⚡', '#fbbf24', 4);
      this.showCallout('OVERTIME! NEXT GOAL WINS IT ALL!', 'SUDDEN DEATH');
    } else {
      this._beginShootout();
    }
    this._syncScorebug();
  }

  // --- INTERACTIVE 1v1 SHOOTOUT MODE ---
  _beginShootout() {
    this.state = 'SHOOTOUT';
    this.shootoutState = {
      round: 1,
      homeGoals: 0,
      awayGoals: 0,
      turn: 'home',
      timer: 8.0,
      resolved: false,
      shotFired: false
    };
    this._setupShootoutTurn();
  }

  _setupShootoutTurn() {
    const so = this.shootoutState;
    so.resolved = false;
    so.shotFired = false;
    so.timer = 8.0;

    for (const s of this.skaters) {
      if (s.isGoalie) {
        s.x = s.team === 'home' ? -RINK.GOAL_X + 1.35 : RINK.GOAL_X - 1.35;
        s.z = 0;
      } else {
        s.x = 0;
        s.z = s.team === 'home' ? -13.2 : 13.2;
        s.vx = 0;
        s.vz = 0;
        s.controller = 'ai';
      }
    }

    if (so.turn === 'home') {
      const shooter = this.skaters.find((s) => s.id === 'home_C');
      shooter.controller = 'p1';
      shooter.x = -2;
      shooter.z = 0;
      shooter.fx = 1;
      shooter.fz = 0;
      this.puck.carrier = shooter;
      this.showCallout(`SHOOTOUT R${so.round}: YOUR BREAKAWAY!`, 'SHOOTOUT');
    } else {
      const shooter = this.skaters.find((s) => s.id === 'away_C');
      shooter.controller = this.playersMode === '2p-versus' ? 'p2' : 'ai';
      shooter.x = 2;
      shooter.z = 0;
      shooter.fx = -1;
      shooter.fz = 0;
      this.puck.carrier = shooter;
      this.showCallout(`SHOOTOUT R${so.round}: ${this.awayFranchise.abbr} ATTEMPT!`, 'SHOOTOUT');
    }
    this._syncScorebug();
  }

  _stepShootoutLogic(dt) {
    const so = this.shootoutState;
    so.timer -= dt;

    if (so.resolved) {
      if (so.timer <= 0) {
        if (so.turn === 'home') {
          so.turn = 'away';
          this._setupShootoutTurn();
        } else {
          if (so.round >= 3 && so.homeGoals !== so.awayGoals) {
            this.score.home += so.homeGoals > so.awayGoals ? 1 : 0;
            this.score.away += so.awayGoals > so.homeGoals ? 1 : 0;
            this._finishMatch();
            return;
          }
          so.round++;
          so.turn = 'home';
          this._setupShootoutTurn();
        }
      }
      return;
    }

    if (!this.puck.carrier) so.shotFired = true;

    if (so.timer <= 0 || (so.shotFired && Math.hypot(this.puck.vx, this.puck.vz) < 2.2)) {
      this._resolveShootoutGoal(false);
    }
  }

  _resolveShootoutGoal(scored) {
    const so = this.shootoutState;
    if (!so || so.resolved) return;
    so.resolved = true;
    so.timer = 1.8;
    if (scored) {
      if (so.turn === 'home') so.homeGoals++;
      else so.awayGoals++;
      this.sound.playGoalHorn(so.turn === 'home');
      this.showCallout(
        `SHOOTOUT GOAL! (${this.homeFranchise.abbr} ${so.homeGoals} - ${so.awayGoals} ${this.awayFranchise.abbr})`,
        'GOAL'
      );
    } else {
      this.sound.playWhistle();
      this.showCallout(
        `DENIED BY THE GOALTENDER! (${so.homeGoals} - ${so.awayGoals})`,
        'SAVED'
      );
    }
  }

  _finishMatch() {
    this.state = 'GAME_OVER';
    const homeWon = this.score.home > this.score.away;
    const $ = (id) => document.getElementById(id);

    $('bs-home-name').textContent = this.homeFranchise.abbr;
    $('bs-away-name').textContent = this.awayFranchise.abbr;
    $('bs-home-shots').textContent = String(this.stats.homeShots);
    $('bs-away-shots').textContent = String(this.stats.awayShots);
    $('bs-home-hits').textContent = String(this.stats.homeHits);
    $('bs-away-hits').textContent = String(this.stats.awayHits);
    $('bs-home-1t').textContent = String(this.stats.home1T);
    $('bs-away-1t').textContent = String(this.stats.away1T);
    $('go-scoreline').textContent = `${this.homeFranchise.abbr} ${this.score.home} — ${this.score.away} ${this.awayFranchise.abbr}`;

    const nextBtn = $('btn-next-action');

    if (this.mode === 'cup') {
      const roundNames = ['QUARTERFINALS', 'SEMIFINALS', '2026 NEXUS CUP FINAL'];
      $('go-kicker').textContent = roundNames[this.cupRound];
      if (homeWon) {
        if (this.cupRound < 2) {
          $('go-headline').textContent = 'SERIES WON! ADVANCING!';
          $('go-sub').textContent = `Next Up: ${roundNames[this.cupRound + 1]}`;
          nextBtn.textContent = '▶ PLAY NEXT CUP ROUND [ENTER]';
          this._cupAdvancePending = true;
        } else {
          this.career.cups++;
          saveCareer(this.career);
          $('go-headline').textContent = '🏆 2026 NEXUS CUP CHAMPIONS! 🏆';
          $('go-sub').textContent = `${this.homeFranchise.city} lifts the Nexus Cup! Career Cups: ${this.career.cups}`;
          nextBtn.textContent = 'NEW CUP RUN [ENTER]';
          this._cupAdvancePending = false;
          this.cupRound = 0;
        }
      } else {
        $('go-headline').textContent = 'ELIMINATED FROM PLAYOFFS';
        $('go-sub').textContent = 'Regroup and make another run at the 2026 Nexus Cup!';
        nextBtn.textContent = 'RETRY ROUND [ENTER]';
        this._cupAdvancePending = false;
      }
    } else if (this.mode === 'daily') {
      $('go-kicker').textContent = `DAILY CHALLENGE • ${getTodayKey()}`;
      if (homeWon) {
        const today = getTodayKey();
        if (this.career.lastDailyWonDate !== today) {
          this.career.dailyStreak++;
          this.career.lastDailyWonDate = today;
          saveCareer(this.career);
        }
        $('go-headline').textContent = '🔥 DAILY CHALLENGE CONQUERED! 🔥';
        $('go-sub').textContent = `Daily Streak: ${this.career.dailyStreak} Day(s)! Come back tomorrow for a brand-new challenge!`;
      } else {
        $('go-headline').textContent = 'CHALLENGE FAILED — TRY AGAIN!';
        $('go-sub').textContent = this.modifier?.desc || '';
      }
      nextBtn.textContent = 'REPLAY DAILY [ENTER]';
    } else {
      $('go-kicker').textContent = 'FINAL HORN';
      $('go-headline').textContent = homeWon ? 'VICTORY ON THE ICE!' : 'DEFEAT AT THE BUZZER';
      $('go-sub').textContent = `${DIFFICULTY_TIERS[this.difficulty].label} Difficulty`;
      nextBtn.textContent = 'REMATCH [ENTER]';
    }

    $('gameover-overlay').classList.remove('hidden');
  }

  handlePostGamePrimary() {
    if (this.mode === 'cup' && this._cupAdvancePending) {
      this._cupAdvancePending = false;
      this.cupRound++;
    }
    this.startMatch();
  }

  showCallout(text, badge = 'LIVE MIC') {
    const el = document.getElementById('callout-toast');
    document.getElementById('callout-badge').textContent = badge;
    document.getElementById('callout-text').textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._calloutTimer);
    this._calloutTimer = setTimeout(() => el.classList.add('hidden'), 3600);
  }

  _syncScorebug() {
    const $ = (id) => document.getElementById(id);
    const home = this.homeFranchise;
    const away = this.awayFranchise;
    $('sb-home-box').style.borderLeftColor = home.primary;
    $('sb-away-box').style.borderRightColor = away.primary;
    $('sb-home-abbr').textContent = home.abbr;
    $('sb-away-abbr').textContent = away.abbr;
    $('sb-home-score').textContent = String(this.score.home);
    $('sb-away-score').textContent = String(this.score.away);
    $('sb-home-sog').textContent = `${this.stats.homeShots} SOG`;
    $('sb-away-sog').textContent = `${this.stats.awayShots} SOG`;

    const pText =
      this.state === 'SHOOTOUT'
        ? `SO R${this.shootoutState?.round || 1}`
        : { 1: '1ST', 2: '2ND', 3: '3RD', 4: 'OT' }[this.period] || '1ST';
    const sec = Math.max(
      0,
      Math.ceil(this.state === 'SHOOTOUT' ? this.shootoutState?.timer || 0 : this.timeLeft)
    );
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    const clockStr = `${mm}:${ss}`;

    $('sb-period').textContent = pText;
    $('sb-clock').textContent = clockStr;
    $('sb-mode-tag').textContent =
      this.mode === 'daily'
        ? 'DAILY'
        : this.mode === 'cup'
          ? `CUP R${this.cupRound + 1}`
          : DIFFICULTY_TIERS[this.difficulty].label;

    if (this._lastJumboClock !== clockStr || this._lastJumboHome !== this.score.home || this._lastJumboAway !== this.score.away) {
      this._lastJumboClock = clockStr;
      this._lastJumboHome = this.score.home;
      this._lastJumboAway = this.score.away;
      this.arena.updateJumbotron(
        home.abbr,
        this.score.home,
        away.abbr,
        this.score.away,
        pText,
        clockStr,
        home.primary,
        away.primary
      );
    }
  }

  _updateCamera(dt, elapsedSec) {
    // Orbiting cinematic camera while in Main Menu!
    if (this.state === 'MENU') {
      const ang = elapsedSec * 0.22;
      this.arena.camera.position.set(Math.cos(ang) * 28, 16.5, Math.sin(ang) * 22);
      this.arena.camera.lookAt(this.puck.x * 0.35, 0.8, this.puck.z * 0.35);
      return;
    }

    const p1 = this._getControlledSkater('p1') || this.skaters[0];
    let desiredPos = new THREE.Vector3();
    let desiredLook = new THREE.Vector3();

    // Dramatic close-up Goal Cam during slow-mo celebration!
    if (this.state === 'GOAL_CELEB') {
      const gx = this.puck.x > 0 ? RINK.GOAL_X - 7.5 : -RINK.GOAL_X + 7.5;
      desiredPos.set(gx, 4.8, this.puck.z * 0.5 + 6.5);
      desiredLook.set(Math.sign(this.puck.x) * RINK.GOAL_X, 1.1, 0);
    } else if (this.cameraMode === 'broadcast') {
      // Modern EA NHL Broadcast Dynamic Camera
      const focusX = clamp(this.puck.x * 0.72 + (p1 ? p1.x * 0.18 : 0), -18, 18);
      const focusZ = clamp(this.puck.z * 0.45, -6, 6);
      desiredPos.set(focusX, 19.5, 22.8 + focusZ * 0.35);
      desiredLook.set(focusX * 0.92, 0.6, focusZ * 0.55);
    } else if (this.cameraMode === 'action') {
      // North-South Ice Action Camera (behind home team looking toward +X net!)
      const focusX = clamp((this.puck.x + (p1 ? p1.x : 0)) * 0.5, -22, 20);
      const focusZ = clamp(this.puck.z * 0.55, -9, 9);
      desiredPos.set(focusX - 15.5, 9.6, focusZ * 0.82);
      desiredLook.set(focusX + 8.5, 0.9, focusZ * 0.5);
    } else if (this.cameraMode === 'chase' && p1) {
      // 3rd-Person Pro Chase Camera behind controlled skater + smart puck pull-back
      const puckDist = Math.hypot(this.puck.x - p1.x, this.puck.z - p1.z);
      const back = 7.2 + clamp(puckDist * 0.18, 0, 4.5);
      desiredPos.set(p1.x - p1.fx * back, 4.4 + clamp(puckDist * 0.08, 0, 2.2), p1.z - p1.fz * back);
      desiredLook.set(
        p1.x + p1.fx * 6.5 + (this.puck.x - p1.x) * 0.35,
        1.0,
        p1.z + p1.fz * 6.5 + (this.puck.z - p1.z) * 0.35
      );
    } else {
      // Classic Overhead '94 Tribute
      const focusX = clamp(this.puck.x * 0.65, -15, 15);
      desiredPos.set(focusX, 29.5, 8.5);
      desiredLook.set(focusX, 0, 0);
    }

    const smooth = 1 - Math.pow(0.0015, dt);
    this.camPos.lerp(desiredPos, smooth);
    this.camLook.lerp(desiredLook, smooth);

    if (this.shakeAmount > 0.005) {
      this.shakeAmount = Math.max(0, this.shakeAmount - dt * 2.2);
      this.arena.camera.position.set(
        this.camPos.x + (Math.random() - 0.5) * this.shakeAmount,
        this.camPos.y + (Math.random() - 0.5) * this.shakeAmount,
        this.camPos.z + (Math.random() - 0.5) * this.shakeAmount
      );
    } else {
      this.arena.camera.position.copy(this.camPos);
    }
    this.arena.camera.lookAt(this.camLook);
  }

  _drawRadarAndMeters() {
    if (this.state === 'MENU') return;

    // Stamina & Overdrive HUD bars
    const p1 = this._getControlledSkater('p1');
    if (p1) {
      const st = Math.round(p1.stamina);
      document.getElementById('stamina-pct').textContent = `${st}%`;
      document.getElementById('stamina-fill').style.width = `${st}%`;

      const speedRatio = Math.min(1, Math.hypot(p1.vx, p1.vz) / 13);
      this.sound.setAmbientState(this.state === 'PLAYING', speedRatio, Math.abs(p1.lean));
    } else {
      this.sound.setAmbientState(false, 0, 0);
    }

    const odVal =
      this.overdrive.homeTimer > 0
        ? Math.round((this.overdrive.homeTimer / 10) * 100)
        : Math.round(this.overdrive.home);
    document.getElementById('overdrive-pct').textContent =
      this.overdrive.homeTimer > 0 ? 'ACTIVE!' : odVal >= 100 ? 'READY [X]' : `${odVal}%`;
    document.getElementById('overdrive-fill').style.width = `${odVal}%`;
    document.getElementById('overdrive-card').classList.toggle('ready', odVal >= 100 || this.overdrive.homeTimer > 0);

    this._syncScorebug();

    // Live 2D Ice Radar Minimap
    const rc = document.getElementById('radar-canvas');
    const ctx = rc.getContext('2d');
    const W = rc.width;
    const H = rc.height;
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = '#0b1329';
    ctx.beginPath();
    ctx.roundRect(2, 2, W - 4, H - 4, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Center & Blue lines
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
    ctx.beginPath();
    ctx.moveTo(W / 2, 4);
    ctx.lineTo(W / 2, H - 4);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)';
    for (const bx of [0.34, 0.66]) {
      ctx.beginPath();
      ctx.moveTo(W * bx, 4);
      ctx.lineTo(W * bx, H - 4);
      ctx.stroke();
    }

    const mapX = (wx) => ((wx + RINK.HALF_W) / (RINK.HALF_W * 2)) * (W - 12) + 6;
    const mapZ = (wz) => ((wz + RINK.HALF_Z) / (RINK.HALF_Z * 2)) * (H - 12) + 6;

    for (const s of this.skaters) {
      const rx = mapX(s.x);
      const rz = mapZ(s.z);
      ctx.beginPath();
      ctx.arc(rx, rz, s.controller !== 'ai' ? 4.5 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle =
        s.controller === 'p1'
          ? '#fbbf24'
          : s.team === 'home'
            ? this.homeFranchise.primary
            : this.awayFranchise.primary;
      ctx.fill();
    }

    // Puck dot
    ctx.beginPath();
    ctx.arc(mapX(this.puck.x), mapZ(this.puck.z), 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }

  _frame(ts) {
    const rawDt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    this.elapsedSec += rawDt;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= rawDt;
    } else if (this.state !== 'PAUSED' && this.state !== 'GAME_OVER') {
      this._stepGameplay(rawDt);
    }

    // Find open pass target for P1 visual ring hint
    const p1 = this._getControlledSkater('p1');
    let passHint = null;
    if (p1 && this.puck.carrier === p1) {
      const mates = this.skaters.filter((s) => s.team === p1.team && !s.isGoalie && s !== p1);
      passHint = findBestPassTarget(p1, mates);
    }

    for (const s of this.skaters) {
      syncSkaterVisual(s, this.puck.carrier, this.elapsedSec, passHint);
    }
    this.fx.updatePuckVisual(this.puck);
    this.fx.update(rawDt);
    this.arena.update(rawDt, this.elapsedSec);
    this._updateCamera(rawDt, this.elapsedSec);
    this._drawRadarAndMeters();
    this.arena.render();

    requestAnimationFrame((nextTs) => this._frame(nextTs));
  }
}

new HockeyGame2026();
