export const FRANCHISES = [
  {
    id: 'vipers',
    city: 'DETROIT',
    name: 'CYBER VIPERS',
    abbr: 'DET',
    archetype: 'All-Around Elite',
    primary: '#10b981',
    secondary: '#fbbf24',
    dark: '#064e3b',
    visor: '#34d399',
    mutant: false,
    stats: { speed: 88, shot: 89, check: 86, pass: 90, goalie: 88 }
  },
  {
    id: 'ronin',
    city: 'TOKYO',
    name: 'NEON RONIN',
    abbr: 'TKY',
    archetype: 'Hyper Speed & Dekes',
    primary: '#ec4899',
    secondary: '#22d3ee',
    dark: '#831843',
    visor: '#67e8f9',
    mutant: false,
    stats: { speed: 96, shot: 86, check: 78, pass: 94, goalie: 85 }
  },
  {
    id: 'skulls',
    city: 'WASTELAND',
    name: 'MUTANT SKULLS',
    abbr: 'MUT',
    archetype: 'Mutant Chaos & Enforcers',
    primary: '#84cc16',
    secondary: '#dc2626',
    dark: '#365314',
    visor: '#bef264',
    mutant: true,
    stats: { speed: 87, shot: 93, check: 97, pass: 82, goalie: 86 }
  },
  {
    id: 'titans',
    city: 'MONTREAL',
    name: 'FROST TITANS',
    abbr: 'MTL',
    archetype: 'Top-Shelf Snipers',
    primary: '#2563eb',
    secondary: '#f43f5e',
    dark: '#1e3a8a',
    visor: '#60a5fa',
    mutant: false,
    stats: { speed: 89, shot: 96, check: 85, pass: 91, goalie: 89 }
  },
  {
    id: 'bruisers',
    city: 'GOTHAM',
    name: 'IRON BRUISERS',
    abbr: 'GTH',
    archetype: 'Glass-Shattering Power',
    primary: '#f97316',
    secondary: '#facc15',
    dark: '#7c2d12',
    visor: '#fb923c',
    mutant: true,
    stats: { speed: 84, shot: 94, check: 98, pass: 83, goalie: 90 }
  },
  {
    id: 'valkyries',
    city: 'STOCKHOLM',
    name: 'VALKYRIES',
    abbr: 'STK',
    archetype: 'One-Timer Specialists',
    primary: '#eab308',
    secondary: '#38bdf8',
    dark: '#713f12',
    visor: '#fde047',
    mutant: false,
    stats: { speed: 92, shot: 90, check: 82, pass: 97, goalie: 88 }
  },
  {
    id: 'aces',
    city: 'VEGAS',
    name: 'HYPER ACES',
    abbr: 'VGK',
    archetype: 'Overdrive High-Rollers',
    primary: '#d97706',
    secondary: '#ef4444',
    dark: '#451a03',
    visor: '#fcd34d',
    mutant: false,
    stats: { speed: 91, shot: 92, check: 88, pass: 89, goalie: 87 }
  },
  {
    id: 'wolves',
    city: 'ANCHORAGE',
    name: 'GLACIER WOLVES',
    abbr: 'ANC',
    archetype: 'Fortress Defense',
    primary: '#06b6d4',
    secondary: '#e2e8f0',
    dark: '#164e63',
    visor: '#22d3ee',
    mutant: false,
    stats: { speed: 88, shot: 87, check: 92, pass: 88, goalie: 96 }
  }
];

export const DIFFICULTY_TIERS = {
  Rookie: {
    id: 'Rookie',
    label: 'ROOKIE',
    aiSpeed: 0.84,
    aiShot: 0.82,
    aiReaction: 0.55,
    aiPassFreq: 0.008,
    aiShootFreq: 0.014,
    aiCheckFreq: 0.007,
    goalieReflex: 0.48
  },
  Pro: {
    id: 'Pro',
    label: 'PRO',
    aiSpeed: 0.98,
    aiShot: 0.98,
    aiReaction: 0.78,
    aiPassFreq: 0.015,
    aiShootFreq: 0.022,
    aiCheckFreq: 0.014,
    goalieReflex: 0.64
  },
  AllStar: {
    id: 'AllStar',
    label: 'ALL-STAR',
    aiSpeed: 1.08,
    aiShot: 1.1,
    aiReaction: 0.92,
    aiPassFreq: 0.024,
    aiShootFreq: 0.03,
    aiCheckFreq: 0.022,
    goalieReflex: 0.75
  },
  Mutant2026: {
    id: 'Mutant2026',
    label: 'MUTANT 2026',
    aiSpeed: 1.18,
    aiShot: 1.22,
    aiReaction: 1.05,
    aiPassFreq: 0.032,
    aiShootFreq: 0.038,
    aiCheckFreq: 0.032,
    goalieReflex: 0.83
  }
};

const DAILY_MODIFIERS = [
  {
    id: 'turbo-overdrive',
    name: 'TURBO OVERDRIVE',
    desc: 'Overdrive charges 2.5x faster & slapshots ignite plasma trails!',
    overdriveMult: 2.5,
    shotSpeedMult: 1.18,
    skaterSpeedMult: 1.08,
    checkForceMult: 1.1
  },
  {
    id: 'glass-shatter',
    name: 'HEAVY METAL BRAWL',
    desc: 'Crushing 1.6x body checks, instant stamina regen on hits, No-Mercy Mutant ice!',
    overdriveMult: 1.4,
    shotSpeedMult: 1.05,
    skaterSpeedMult: 1.04,
    checkForceMult: 1.6
  },
  {
    id: 'snipers-alley',
    name: "SNIPER'S ALLEY",
    desc: 'Laser-guided top-shelf slapshots & +35% One-Timer velocity!',
    overdriveMult: 1.3,
    shotSpeedMult: 1.32,
    skaterSpeedMult: 1.05,
    checkForceMult: 1.0
  },
  {
    id: 'hyper-ice',
    name: 'ZERO-FRICTION HYPER ICE',
    desc: 'Blistering +22% skating speed & lightning-fast puck rebounds!',
    overdriveMult: 1.5,
    shotSpeedMult: 1.15,
    skaterSpeedMult: 1.22,
    checkForceMult: 1.2
  },
  {
    id: 'clutch-gauntlet',
    name: 'CLUTCH GAUNTLET',
    desc: 'Start trailing 0–2 in the 3rd Period (90s) against All-Star AI — stage the comeback!',
    overdriveMult: 1.8,
    shotSpeedMult: 1.12,
    skaterSpeedMult: 1.08,
    checkForceMult: 1.15,
    startScoreAway: 2,
    startPeriod: 3,
    periodSec: 90
  }
];

function hashDateSeed(dateKey) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function getTodayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDailyChallenge(dateKey = getTodayKey()) {
  const seed = hashDateSeed(dateKey);
  const homeIdx = seed % FRANCHISES.length;
  const awayIdx = (homeIdx + 1 + ((seed >>> 4) % (FRANCHISES.length - 1))) % FRANCHISES.length;
  const mod = DAILY_MODIFIERS[(seed >>> 8) % DAILY_MODIFIERS.length];
  const diffPool = ['Pro', 'AllStar', 'Mutant2026'];
  const difficulty = diffPool[(seed >>> 12) % diffPool.length];

  const home = FRANCHISES[homeIdx];
  const away = FRANCHISES[awayIdx];

  return {
    dateKey,
    title: `${home.city} vs ${away.city}`,
    subtitle: `${mod.name} • ${DIFFICULTY_TIERS[difficulty].label}`,
    homeTeamId: home.id,
    awayTeamId: away.id,
    difficulty,
    modifier: mod
  };
}
