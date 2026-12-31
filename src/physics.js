import { RINK } from './arena3d.js';
import { DIFFICULTY_TIERS } from './teams.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Enforce curved-corner NHL rink boundary; returns { hit, nx, nz }
export function constrainToCurvedRink(entity, radius = 0.55, bounceRestitution = 0.75) {
  const innerW = RINK.HALF_W - radius;
  const innerZ = RINK.HALF_Z - radius;
  const cr = Math.max(0.5, RINK.CORNER_R - radius);
  const cx = innerW - cr;
  const cz = innerZ - cr;

  let hit = false;
  let nx = 0;
  let nz = 0;

  if (Math.abs(entity.x) > cx && Math.abs(entity.z) > cz) {
    // Inside one of the 4 rounded corners
    const cornerX = Math.sign(entity.x) * cx;
    const cornerZ = Math.sign(entity.z) * cz;
    const dx = entity.x - cornerX;
    const dz = entity.z - cornerZ;
    const dist = Math.hypot(dx, dz);
    if (dist > cr && dist > 0.0001) {
      nx = -dx / dist;
      nz = -dz / dist;
      entity.x = cornerX + (dx / dist) * cr;
      entity.z = cornerZ + (dz / dist) * cr;
      hit = true;
    }
  } else {
    if (entity.x > innerW) {
      entity.x = innerW;
      nx = -1;
      hit = true;
    } else if (entity.x < -innerW) {
      entity.x = -innerW;
      nx = 1;
      hit = true;
    }
    if (entity.z > innerZ) {
      entity.z = innerZ;
      nz = -1;
      hit = true;
    } else if (entity.z < -innerZ) {
      entity.z = -innerZ;
      nz = 1;
      hit = true;
    }
  }

  if (hit && bounceRestitution >= 0) {
    const vn = entity.vx * nx + entity.vz * nz;
    if (vn < 0) {
      entity.vx -= (1 + bounceRestitution) * vn * nx;
      entity.vz -= (1 + bounceRestitution) * vn * nz;
    }
  }

  return { hit, nx, nz };
}

export function createSkaterState({
  id,
  team,
  role,
  x,
  z,
  number,
  franchise,
  isGoalie = false,
  controller = 'ai'
}) {
  const st = franchise.stats;
  return {
    id,
    team, // 'home' (attacks +X) | 'away' (attacks -X)
    role, // 'C' | 'LW' | 'RW' | 'G'
    x,
    z,
    vx: 0,
    vz: 0,
    fx: team === 'home' ? 1 : -1,
    fz: 0,
    number,
    isGoalie,
    controller, // 'p1' | 'p2' | 'ai'
    radius: isGoalie ? 0.82 : 0.64,
    baseSpeed: isGoalie ? 7.8 : 10.6 + (st.speed - 85) * 0.14,
    shotStat: st.shot,
    checkStat: st.check,
    passStat: st.pass,
    goalieStat: st.goalie,
    stamina: 100,
    lean: 0,
    stridePhase: Math.random() * 6.28,
    shotCharge: 0,
    swingTimer: 0,
    shootCooldown: 0,
    dekeTimer: 0,
    dekeCooldown: 0,
    spinAngle: 0,
    stunTimer: 0,
    checkCooldown: 0,
    checkLungeTimer: 0,
    pokeTimer: 0,
    pokeCooldown: 0,
    butterflyTimer: 0,
    oneTimerPrimed: 0,
    overdriveActive: false,
    mesh: null
  };
}

export function stepSkaterMovement(skater, input, dt, modifier, arena, fx, sound, isControlled) {
  if (skater.shootCooldown > 0) skater.shootCooldown = Math.max(0, skater.shootCooldown - dt);
  if (skater.swingTimer > 0) skater.swingTimer = Math.max(0, skater.swingTimer - dt);
  if (skater.dekeCooldown > 0) skater.dekeCooldown = Math.max(0, skater.dekeCooldown - dt);
  if (skater.checkCooldown > 0) skater.checkCooldown = Math.max(0, skater.checkCooldown - dt);
  if (skater.checkLungeTimer > 0) skater.checkLungeTimer = Math.max(0, skater.checkLungeTimer - dt);
  if (skater.pokeTimer > 0) skater.pokeTimer = Math.max(0, skater.pokeTimer - dt);
  if (skater.pokeCooldown > 0) skater.pokeCooldown = Math.max(0, skater.pokeCooldown - dt);
  if (skater.butterflyTimer > 0) skater.butterflyTimer = Math.max(0, skater.butterflyTimer - dt);
  if (skater.oneTimerPrimed > 0) skater.oneTimerPrimed = Math.max(0, skater.oneTimerPrimed - dt);

  if (skater.dekeTimer > 0) {
    skater.dekeTimer = Math.max(0, skater.dekeTimer - dt);
    skater.spinAngle = (skater.dekeTimer / 0.28) * Math.PI * 2;
  } else {
    skater.spinAngle = 0;
  }

  if (skater.stunTimer > 0) {
    skater.stunTimer = Math.max(0, skater.stunTimer - dt);
    skater.vx *= Math.pow(0.22, dt);
    skater.vz *= Math.pow(0.22, dt);
    skater.x += skater.vx * dt;
    skater.z += skater.vz * dt;
    constrainToCurvedRink(skater, skater.radius, 0.35);
    return;
  }

  let mx = input.mx || 0;
  let mz = input.mz || 0;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }

  const sprinting = Boolean(input.sprint && skater.stamina > 4 && mag > 0.1);
  const overdriveMult = skater.overdriveActive ? 1.28 : 1.0;
  const modSpeed = modifier?.skaterSpeedMult || 1.0;
  const maxSpeed =
    skater.baseSpeed * (sprinting ? 1.32 : 1.0) * overdriveMult * modSpeed * (skater.shotCharge > 0 ? 0.78 : 1.0);

  const prevX = skater.x;
  const prevZ = skater.z;
  const prevSpeed = Math.hypot(skater.vx, skater.vz);

  if (mag > 0.06) {
    const accel = (sprinting ? 36 : 26) * overdriveMult;
    const targetVx = mx * maxSpeed;
    const targetVz = mz * maxSpeed;

    // Edge-carving momentum blend
    const grip = skater.dekeTimer > 0 ? 14.0 : 6.8;
    skater.vx += (targetVx - skater.vx) * Math.min(1, grip * dt);
    skater.vz += (targetVz - skater.vz) * Math.min(1, grip * dt);

    const curSpd = Math.hypot(skater.vx, skater.vz);
    if (curSpd > maxSpeed) {
      skater.vx = (skater.vx / curSpd) * maxSpeed;
      skater.vz = (skater.vz / curSpd) * maxSpeed;
    }

    // Compute visual turn lean
    const cross = skater.fx * mz - skater.fz * mx;
    skater.lean += (clamp(cross * 1.8, -1, 1) - skater.lean) * Math.min(1, 10 * dt);

    if (!input.strafeTarget) {
      const fLen = Math.hypot(skater.vx, skater.vz);
      if (fLen > 0.25) {
        skater.fx = skater.vx / fLen;
        skater.fz = skater.vz / fLen;
      }
    }

    // Hard hockey stop / sharp edge carve -> snow spray + deeper ice scar!
    const dot = prevSpeed > 6 ? (skater.vx * mx + skater.vz * mz) / prevSpeed : 1;
    if (dot < -0.25 && prevSpeed > 7.5 && Math.random() < 0.45) {
      fx.spawnSnowSpray(skater.x, skater.z, skater.vx, skater.vz);
      if (isControlled) sound.playIceSpray();
    }
  } else {
    // Crisp ice glide friction
    const glide = Math.pow(0.18, dt);
    skater.vx *= glide;
    skater.vz *= glide;
    skater.lean *= Math.pow(0.05, dt);
  }

  if (input.strafeTarget) {
    const dx = input.strafeTarget.x - skater.x;
    const dz = input.strafeTarget.z - skater.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.1) {
      skater.fx = dx / d;
      skater.fz = dz / d;
    }
  }

  skater.x += skater.vx * dt;
  skater.z += skater.vz * dt;
  const curSpeed = Math.hypot(skater.vx, skater.vz);
  skater.stridePhase += (2.5 + curSpeed * 1.15) * dt;

  // Carve persistent skate blade tracks into the 3D ice!
  if (!skater.isGoalie && curSpeed > 2.2) {
    arena.carveSkateMark(prevX, prevZ, skater.x, skater.z, Math.abs(skater.lean) > 0.65 || sprinting);
  }

  constrainToCurvedRink(skater, skater.radius, 0.25);

  if (sprinting && !skater.overdriveActive) {
    skater.stamina = Math.max(0, skater.stamina - 24 * dt);
  } else {
    skater.stamina = Math.min(100, skater.stamina + 16 * dt);
  }
}

export function findBestPassTarget(passer, teammates) {
  const attackDir = passer.team === 'home' ? 1 : -1;
  let best = null;
  let bestScore = -1e9;

  for (const tm of teammates) {
    if (tm === passer || tm.isGoalie || tm.stunTimer > 0) continue;
    const dx = tm.x - passer.x;
    const dz = tm.z - passer.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 2.0 || dist > 38) continue;

    // Reward open ice up-ice + alignment with passer facing
    const upIceScore = tm.x * attackDir * 1.4;
    const align = (dx * passer.fx + dz * passer.fz) / dist;
    const score = upIceScore + align * 12 - dist * 0.22;
    if (score > bestScore) {
      bestScore = score;
      best = tm;
    }
  }
  return best;
}

export function computeSkaterAI(skater, gameState, diffCfg) {
  const { puck, skaters } = gameState;
  const isHome = skater.team === 'home';
  const ownGoalX = isHome ? -RINK.GOAL_X : RINK.GOAL_X;
  const oppGoalX = isHome ? RINK.GOAL_X : -RINK.GOAL_X;
  const attackDir = isHome ? 1 : -1;

  // Goalie crease positioning & angle cutting
  if (skater.isGoalie) {
    const creaseX = ownGoalX + attackDir * 1.35;
    const clampedZ = clamp(puck.z * 0.68, -RINK.GOAL_HALF_Z + 0.45, RINK.GOAL_HALF_Z - 0.45);
    const dx = creaseX - skater.x;
    const dz = clampedZ - skater.z;
    const dist = Math.hypot(dx, dz);
    return {
      mx: dist > 0.12 ? clamp(dx * 2.4, -1, 1) : 0,
      mz: dist > 0.12 ? clamp(dz * 2.8, -1, 1) : 0,
      sprint: false,
      strafeTarget: puck,
      wantShoot: false,
      wantPass: false,
      wantCheck: false
    };
  }

  const speedScale = isHome ? 0.96 : diffCfg.aiSpeed;

  // 1. This AI skater carries the puck -> drive slot, deke, dish cross-crease or rip shot!
  if (puck.carrier === skater) {
    const slotX = oppGoalX - attackDir * 7.5;
    const laneZ = skater.role === 'LW' ? -3.4 : skater.role === 'RW' ? 3.4 : 0;
    const dx = slotX - skater.x;
    const dz = laneZ - skater.z;
    const distToNet = Math.hypot(oppGoalX - skater.x, puck.z);

    // Check if an open teammate is in prime one-timer position or human called for pass
    const teammates = skaters.filter((s) => s.team === skater.team && !s.isGoalie && s !== skater);
    const openMate = findBestPassTarget(skater, teammates);

    const wantShoot =
      distToNet < 16.5 &&
      skater.shootCooldown <= 0 &&
      Math.random() < (isHome ? 0.016 : diffCfg.aiShootFreq);

    const wantPass =
      !wantShoot &&
      openMate &&
      openMate.x * attackDir > skater.x * attackDir + 2.5 &&
      Math.random() < (isHome ? 0.018 : diffCfg.aiPassFreq);

    return {
      mx: clamp(dx, -1, 1) * speedScale,
      mz: clamp(dz * 0.45, -1, 1) * speedScale,
      sprint: distToNet > 12,
      strafeTarget: null,
      wantShoot,
      wantPass,
      passTarget: openMate,
      wantCheck: false
    };
  }

  // 2. Teammate has the puck -> triangle offensive support & backdoor one-timer lane!
  if (puck.carrier && puck.carrier.team === skater.team) {
    const carrier = puck.carrier;
    let targetX = clamp(carrier.x + attackDir * 7.5, -RINK.GOAL_X + 3, RINK.GOAL_X - 3);
    let targetZ = 0;
    if (skater.role === 'LW') targetZ = -6.2;
    else if (skater.role === 'RW') targetZ = 6.2;
    else targetZ = carrier.z > 0 ? -4.8 : 4.8;

    // High defender stays slightly back at blue line to prevent breakaways
    if (skater.role === 'C' && carrier !== skater) {
      targetX = clamp(carrier.x - attackDir * 4.5, -18, 18);
    }

    const dx = targetX - skater.x;
    const dz = targetZ - skater.z;
    return {
      mx: clamp(dx * 0.4, -1, 1) * speedScale,
      mz: clamp(dz * 0.4, -1, 1) * speedScale,
      sprint: Math.hypot(dx, dz) > 8,
      strafeTarget: carrier.x * attackDir > 6 ? { x: oppGoalX, z: 0 } : null,
      wantShoot: false,
      wantPass: false,
      wantCheck: false
    };
  }

  // 3. Loose puck or Opponent carries puck -> closest forechecker pressures puck, others guard slot!
  const fieldMates = skaters.filter((s) => s.team === skater.team && !s.isGoalie);
  const closestToPuck = fieldMates.reduce((best, cur) => {
    const dCur = Math.hypot(cur.x - puck.x, cur.z - puck.z);
    const dBest = Math.hypot(best.x - puck.x, best.z - puck.z);
    return dCur < dBest ? cur : best;
  }, fieldMates[0]);

  if (closestToPuck === skater || !puck.carrier) {
    const dx = puck.x - skater.x;
    const dz = puck.z - skater.z;
    const dist = Math.hypot(dx, dz);
    const wantCheck =
      Boolean(puck.carrier && puck.carrier.team !== skater.team) &&
      dist < 2.25 &&
      skater.checkCooldown <= 0 &&
      Math.random() < (isHome ? 0.015 : diffCfg.aiCheckFreq);

    return {
      mx: dist > 0.1 ? (dx / dist) * speedScale : 0,
      mz: dist > 0.1 ? (dz / dist) * speedScale : 0,
      sprint: dist > 4.5,
      strafeTarget: null,
      wantShoot: false,
      wantPass: false,
      wantCheck
    };
  }

  // Defensive gap control between puck and own net
  const defX = (puck.x + ownGoalX) * 0.52;
  const defZ = clamp(puck.z * 0.5 + (skater.role === 'LW' ? -3.2 : 3.2), -10, 10);
  const dx = defX - skater.x;
  const dz = defZ - skater.z;
  return {
    mx: clamp(dx * 0.35, -1, 1) * speedScale,
    mz: clamp(dz * 0.35, -1, 1) * speedScale,
    sprint: Math.hypot(dx, dz) > 9,
    strafeTarget: puck,
    wantShoot: false,
    wantPass: false,
    wantCheck: false
  };
}

// Step 3D Puck with curved boards, gravity, iron goalposts & goal detection!
export function stepPuckPhysics(puck, dt, arena, fx, sound) {
  if (puck.pickupCooldown > 0) puck.pickupCooldown = Math.max(0, puck.pickupCooldown - dt);

  if (puck.carrier) {
    const c = puck.carrier;
    // Stick-blade dribble weave
    const dribble = Math.sin(c.stridePhase * 1.1) * 0.18;
    const perpX = -c.fz;
    const perpZ = c.fx;
    puck.x = c.x + c.fx * 0.96 + perpX * dribble;
    puck.z = c.z + c.fz * 0.96 + perpZ * dribble;
    puck.y = 0.06;
    puck.vx = c.vx;
    puck.vy = 0;
    puck.vz = c.vz;
    puck.passTarget = null;
    puck.shotKind = c.overdriveActive ? 'overdrive' : 'normal';
    return null;
  }

  const prevX = puck.x;

  // Gravity & vertical bounce on ice
  puck.vy -= 24.0 * dt;
  puck.x += puck.vx * dt;
  puck.y += puck.vy * dt;
  puck.z += puck.vz * dt;

  if (puck.y <= 0.06) {
    puck.y = 0.06;
    if (Math.abs(puck.vy) > 1.8) {
      puck.vy = -puck.vy * 0.42;
    } else {
      puck.vy = 0;
    }
    // Ice slide friction (very low for crisp hockey feel!)
    const slide = Math.pow(0.58, dt);
    puck.vx *= slide;
    puck.vz *= slide;
  }

  // Goal-mouth, Goalpost PING, Crossbar & Goal Scoring Check!
  for (const [side, sgn] of [
    ['left', -1],
    ['right', 1]
  ]) {
    const gx = sgn * RINK.GOAL_X;
    const crossedGoalPlane =
      sgn < 0 ? prevX >= gx && puck.x < gx : prevX <= gx && puck.x > gx;

    // Iron Post collisions at (gx, z = ±GOAL_HALF_Z)
    for (const postZ of [-RINK.GOAL_HALF_Z, RINK.GOAL_HALF_Z]) {
      const dx = puck.x - gx;
      const dz = puck.z - postZ;
      const d = Math.hypot(dx, dz);
      if (d < 0.31 && puck.y <= RINK.GOAL_HEIGHT + 0.12) {
        const nx = dx / (d || 1);
        const nz = dz / (d || 1);
        puck.x = gx + nx * 0.32;
        puck.z = postZ + nz * 0.32;
        const vn = puck.vx * nx + puck.vz * nz;
        if (vn < 0) {
          puck.vx -= 1.82 * vn * nx;
          puck.vz -= 1.82 * vn * nz;
          sound.playPostPing();
          fx.spawnHitBurst(gx, postZ, '#ef4444', 14);
          return { event: 'post', side };
        }
      }
    }

    if (crossedGoalPlane && Math.abs(puck.z) < RINK.GOAL_HALF_Z - 0.08) {
      // Crossbar iron check!
      if (Math.abs(puck.y - RINK.GOAL_HEIGHT) < 0.16) {
        puck.vx *= -0.75;
        puck.vy = Math.abs(puck.vy) * 0.65 + 3.0;
        sound.playPostPing();
        fx.spawnHitBurst(gx, puck.z, '#ef4444', 14);
        return { event: 'post', side };
      }

      // GOAL SCORED! (Under the crossbar!)
      if (puck.y < RINK.GOAL_HEIGHT) {
        const topShelf = puck.y > RINK.GOAL_HEIGHT * 0.58;
        if (topShelf) {
          arena.popWaterBottle(side);
        }
        arena.pulseNetRipple(side);
        puck.vx *= 0.18;
        puck.vz *= 0.18;
        puck.vy = 0;
        // 'right' net means 'home' team scored; 'left' net means 'away' team scored!
        return {
          event: 'goal',
          scoringTeam: side === 'right' ? 'home' : 'away',
          side,
          topShelf
        };
      }
    }

    // Exterior side/back of goal cage solid barrier so puck doesn't ghost through back of net
    const backX = gx + sgn * RINK.GOAL_DEPTH;
    const inCageX = sgn < 0 ? puck.x <= gx && puck.x >= backX : puck.x >= gx && puck.x <= backX;
    if (inCageX && Math.abs(puck.z) >= RINK.GOAL_HALF_Z && Math.abs(puck.z) <= RINK.GOAL_HALF_Z + 0.32 && puck.y < RINK.GOAL_HEIGHT) {
      puck.z = Math.sign(puck.z) * (RINK.GOAL_HALF_Z + 0.33);
      puck.vz *= -0.65;
    }
    if (Math.abs(puck.z) < RINK.GOAL_HALF_Z && puck.y < RINK.GOAL_HEIGHT) {
      const crossedBackFromOutside =
        sgn < 0 ? prevX < backX && puck.x >= backX : prevX > backX && puck.x <= backX;
      if (crossedBackFromOutside || (Math.abs(puck.x - backX) <= 0.32 && sgn * puck.vx < 0)) {
        puck.x = backX + sgn * 0.33;
        puck.vx *= -0.65;
      }
    }
  }

  // Curved perimeter rink boards bounce
  const b = constrainToCurvedRink(puck, 0.24, 0.82);
  if (b.hit && Math.hypot(puck.vx, puck.vz) > 10) {
    sound.playBoardHit(false);
  }

  return null;
}
