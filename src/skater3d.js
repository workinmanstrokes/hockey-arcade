import * as THREE from 'three';

function makeJerseyBackTexture(number, primaryHex, secondaryHex) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = secondaryHex;
  ctx.fillRect(0, 96, 128, 18);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#090d16';
  ctx.lineWidth = 7;
  ctx.font = '900 66px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeText(String(number), 64, 54);
  ctx.fillText(String(number), 64, 54);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSkaterMesh(skater, franchise) {
  const root = new THREE.Group();
  const isGoalie = skater.isGoalie;

  const primaryMat = new THREE.MeshStandardMaterial({
    color: franchise.primary,
    roughness: 0.35,
    metalness: 0.18
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: franchise.secondary,
    roughness: 0.3,
    metalness: 0.25
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.65
  });
  const bladeMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    metalness: 0.92,
    roughness: 0.12
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: franchise.visor,
    emissive: franchise.visor,
    emissiveIntensity: 0.95,
    roughness: 0.1,
    metalness: 0.8
  });
  const boneMat = new THREE.MeshStandardMaterial({
    color: '#e7e5e4',
    roughness: 0.4
  });

  // Body pivot leans into turns, slapshots, and hits
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.72;
  root.add(bodyPivot);

  // Legs (left & right hip pivots)
  const makeLeg = (sideSign) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(sideSign * (isGoalie ? 0.28 : 0.2), 0, 0);

    if (isGoalie) {
      // Wide goalie butterfly pads
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.72, 0.26), secondaryMat);
      pad.position.set(0, -0.34, 0.05);
      pad.castShadow = true;
      legPivot.add(pad);
    } else {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.34, 6, 10), pantsMat);
      thigh.position.y = -0.28;
      thigh.castShadow = true;
      legPivot.add(thigh);

      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.085, 0.3, 10), primaryMat);
      sock.position.y = -0.5;
      legPivot.add(sock);
    }

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.3), pantsMat);
    boot.position.set(0, -0.64, 0.04);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.06, 0.36), bladeMat);
    blade.position.set(0, -0.7, 0.04);
    legPivot.add(boot, blade);

    bodyPivot.add(legPivot);
    return legPivot;
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Torso with jersey number backplate
  const jerseyTex = makeJerseyBackTexture(skater.number, franchise.primary, franchise.secondary);
  const jerseyBackMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.38,
    metalness: 0.12
  });
  const torsoW = isGoalie ? 0.78 : 0.62;
  const torsoH = isGoalie ? 0.72 : 0.68;
  const torsoD = isGoalie ? 0.44 : 0.36;
  const torsoMats = [primaryMat, primaryMat, secondaryMat, pantsMat, primaryMat, jerseyBackMat];
  const torso = new THREE.Mesh(new THREE.BoxGeometry(torsoW, torsoH, torsoD), torsoMats);
  torso.position.y = 0.36;
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Shoulder pads + optional Mutant spikes!
  for (const sgn of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), secondaryMat);
    pad.scale.set(1.15, 0.65, 1.0);
    pad.position.set(sgn * (torsoW * 0.52), 0.66, 0);
    bodyPivot.add(pad);

    if (franchise.mutant) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.28, 6), boneMat);
      spike.position.set(sgn * (torsoW * 0.56), 0.84, 0);
      spike.rotation.z = -sgn * 0.35;
      bodyPivot.add(spike);
    }
  }

  // Helmet & Cyber Visor (faces +Z in local space)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.92, 0.02);
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 16, 14),
    franchise.mutant ? boneMat : primaryMat
  );
  helmet.castShadow = true;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.16), visorMat);
  visor.position.set(0, 0.01, 0.16);
  headGroup.add(helmet, visor);

  if (franchise.mutant) {
    for (const sgn of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.3, 7), boneMat);
      horn.position.set(sgn * 0.19, 0.2, 0.02);
      horn.rotation.z = -sgn * 0.55;
      horn.rotation.x = 0.25;
      headGroup.add(horn);
    }
  }
  bodyPivot.add(headGroup);

  // Articulated Stick Arm + Carbon-Fiber 3D Hockey Stick
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0.34, 0.56, 0.08);
  bodyPivot.add(stickPivot);

  const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.36, 6, 8), primaryMat);
  arm.position.set(0.05, -0.2, 0.12);
  arm.rotation.x = 0.55;
  stickPivot.add(arm);

  if (isGoalie) {
    // Goalie catching glove on left side + wide paddle stick on right
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.34, 0.12), secondaryMat);
    glove.position.set(-0.5, 0.38, 0.22);
    glove.rotation.z = 0.35;
    bodyPivot.add(glove);
  }

  const stickMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.55,
    roughness: 0.25
  });
  const tapeMat = new THREE.MeshStandardMaterial({
    color: franchise.secondary,
    emissive: franchise.secondary,
    emissiveIntensity: 0.28,
    roughness: 0.5
  });

  const shaftLen = isGoalie ? 1.25 : 1.38;
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.04, shaftLen, 0.04), stickMat);
  shaft.position.set(0.08, -0.62, 0.42);
  shaft.rotation.x = 0.62;
  shaft.rotation.z = -0.18;
  stickPivot.add(shaft);

  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.035, isGoalie ? 0.14 : 0.1, 0.38),
    tapeMat
  );
  blade.position.set(0.2, -1.16, 0.86);
  stickPivot.add(blade);

  // On-Ice Player Indicator Ring (Gold for P1, Cyan for P2, Glow for Overdrive/Carrier)
  const ringGeo = new THREE.RingGeometry(0.68, 0.86, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#fbbf24',
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide
  });
  const baseRing = new THREE.Mesh(ringGeo, ringMat);
  baseRing.position.y = 0.025;
  root.add(baseRing);

  // Dynamic Shot-Charge / Stamina Arc around controlled skater
  const chargeGeo = new THREE.RingGeometry(0.92, 1.08, 32);
  chargeGeo.rotateX(-Math.PI / 2);
  const chargeMat = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide
  });
  const chargeRing = new THREE.Mesh(chargeGeo, chargeMat);
  chargeRing.position.y = 0.03;
  root.add(chargeRing);

  // Floating Chevron above controlled player(s)
  const chevGeo = new THREE.ConeGeometry(0.18, 0.34, 4);
  chevGeo.rotateX(Math.PI);
  const chevMat = new THREE.MeshBasicMaterial({ color: '#fbbf24' });
  const chevron = new THREE.Mesh(chevGeo, chevMat);
  chevron.position.y = 2.35;
  chevron.visible = false;
  root.add(chevron);

  // Overdrive Electric Aura Sphere
  const auraMat = new THREE.MeshBasicMaterial({
    color: franchise.visor,
    transparent: true,
    opacity: 0,
    wireframe: true
  });
  const aura = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, 1.8, 12, 1, true), auraMat);
  aura.position.y = 0.95;
  root.add(aura);

  root.userData = {
    bodyPivot,
    leftLeg,
    rightLeg,
    stickPivot,
    baseRing,
    ringMat,
    chargeRing,
    chargeMat,
    chevron,
    chevMat,
    aura,
    auraMat
  };

  return root;
}

export function syncSkaterVisual(skater, puckCarrier, elapsedSec, passTargetSkater = null) {
  const mesh = skater.mesh;
  if (!mesh) return;
  const u = mesh.userData;

  mesh.position.set(skater.x, 0, skater.z);
  const heading = Math.atan2(skater.fx, skater.fz);
  mesh.rotation.y = heading + (skater.spinAngle || 0);

  const speed = Math.hypot(skater.vx, skater.vz);
  const speedNorm = Math.min(1, speed / 12);

  // Stride leg pump
  const stride = skater.isGoalie ? 0 : Math.sin(skater.stridePhase) * 0.65 * speedNorm;
  u.leftLeg.rotation.x = stride;
  u.rightLeg.rotation.x = -stride;

  // Forward skating lean, lateral edge lean, stunned knock-down!
  if (skater.stunTimer > 0) {
    u.bodyPivot.position.y = 0.32;
    u.bodyPivot.rotation.x = -1.25;
    u.bodyPivot.rotation.z = 0.4;
  } else if (skater.isGoalie && skater.butterflyTimer > 0) {
    u.bodyPivot.position.y = 0.48;
    u.leftLeg.rotation.z = -0.85;
    u.rightLeg.rotation.z = 0.85;
    u.bodyPivot.rotation.x = 0.18;
    u.bodyPivot.rotation.z = 0;
  } else {
    u.leftLeg.rotation.z = 0;
    u.rightLeg.rotation.z = 0;
    u.bodyPivot.position.y = 0.72 - speedNorm * 0.06;
    u.bodyPivot.rotation.x = speedNorm * 0.28 + (skater.checkLungeTimer > 0 ? 0.42 : 0);
    u.bodyPivot.rotation.z = -skater.lean * 0.32;
  }

  // Stick wind-up (slapshot charge), follow-through, or poke check!
  if (skater.shotCharge > 0) {
    u.stickPivot.rotation.x = -0.95 * Math.min(1, skater.shotCharge);
  } else if (skater.swingTimer > 0) {
    u.stickPivot.rotation.x = 0.88;
  } else if (skater.pokeTimer > 0) {
    u.stickPivot.rotation.x = 0.55;
    u.stickPivot.position.z = 0.48;
  } else {
    u.stickPivot.rotation.x = Math.sin(skater.stridePhase * 0.5) * 0.1 * speedNorm;
    u.stickPivot.position.z = 0.08;
  }

  // Controlled player chevron & base ring
  const isP1 = skater.controller === 'p1';
  const isP2 = skater.controller === 'p2';
  const isCarrier = puckCarrier === skater;
  const isPassTarget = passTargetSkater === skater;

  if (isP1 || isP2) {
    const col = isP1 ? '#fbbf24' : '#22d3ee';
    u.chevron.visible = true;
    u.chevMat.color.set(col);
    u.chevron.position.y = 2.32 + Math.sin(elapsedSec * 6) * 0.08;
    u.chevron.rotation.y = elapsedSec * 2.4;

    u.ringMat.color.set(isCarrier ? '#ffffff' : col);
    u.ringMat.opacity = 0.82;
  } else if (isCarrier) {
    u.chevron.visible = false;
    u.ringMat.color.set(skater.team === 'home' ? '#34d399' : '#fb7185');
    u.ringMat.opacity = 0.72;
  } else if (isPassTarget) {
    u.chevron.visible = false;
    u.ringMat.color.set('#38bdf8');
    u.ringMat.opacity = 0.42 + 0.25 * Math.sin(elapsedSec * 10);
  } else {
    u.chevron.visible = false;
    u.ringMat.opacity = 0;
  }

  // Shot charge ring around skates
  if (skater.shotCharge > 0.04) {
    u.chargeMat.opacity = 0.92;
    u.chargeMat.color.set(skater.shotCharge > 0.78 ? '#f43f5e' : '#fbbf24');
    const s = 0.85 + skater.shotCharge * 0.45;
    u.chargeRing.scale.set(s, 1, s);
  } else if ((isP1 || isP2) && skater.oneTimerPrimed > 0) {
    u.chargeMat.opacity = 0.9;
    u.chargeMat.color.set('#d946ef');
    const s = 1.15 + Math.sin(elapsedSec * 22) * 0.12;
    u.chargeRing.scale.set(s, 1, s);
  } else {
    u.chargeMat.opacity = 0;
  }

  // Overdrive electric aura
  if (skater.overdriveActive) {
    u.auraMat.opacity = 0.34 + 0.18 * Math.sin(elapsedSec * 18);
    u.aura.rotation.y = elapsedSec * 5;
  } else {
    u.auraMat.opacity = 0;
  }
}

export class FXManager2026 {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.rings = [];

    // Pool of 260 crisp glowing 3D cube/spark particles
    const geo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    this.pool = [];
    for (let i = 0; i < 260; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0 });
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      scene.add(m);
      this.pool.push({ mesh: m, active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
    }

    // 3D Puck + Glowing Comet Ribbon Trail
    const puckGroup = new THREE.Group();
    const puckBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.11, 20),
      new THREE.MeshStandardMaterial({ color: '#090d16', roughness: 0.25, metalness: 0.4 })
    );
    puckBody.castShadow = true;
    const puckRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.025, 8, 24),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    puckRim.rotation.x = Math.PI / 2;
    puckGroup.add(puckBody, puckRim);
    this.puckRimMat = puckRim.material;
    this.puckMesh = puckGroup;
    scene.add(puckGroup);

    // Shadow blob under airborne puck so height (`y`) is effortlessly readable!
    const shadowGeo = new THREE.CircleGeometry(0.28, 20);
    shadowGeo.rotateX(-Math.PI / 2);
    this.puckShadow = new THREE.Mesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({ color: '#020617', transparent: true, opacity: 0.55 })
    );
    this.puckShadow.position.y = 0.015;
    scene.add(this.puckShadow);

    // Puck trail spheres (14 segments)
    this.trailDots = [];
    const trailGeo = new THREE.SphereGeometry(0.18, 10, 10);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0
      });
      const m = new THREE.Mesh(trailGeo, mat);
      m.visible = false;
      scene.add(m);
      this.trailDots.push(m);
    }
    this.trailHistory = [];
  }

  _allocParticle() {
    for (const p of this.pool) {
      if (!p.active) return p;
    }
    return this.pool[Math.floor(Math.random() * this.pool.length)];
  }

  spawnSnowSpray(x, z, vx, vz) {
    for (let i = 0; i < 8; i++) {
      const p = this._allocParticle();
      p.active = true;
      p.mesh.visible = true;
      p.mesh.position.set(x + (Math.random() - 0.5) * 0.3, 0.08, z + (Math.random() - 0.5) * 0.3);
      p.vx = -vx * 0.25 + (Math.random() - 0.5) * 3.2;
      p.vy = 1.2 + Math.random() * 2.6;
      p.vz = -vz * 0.25 + (Math.random() - 0.5) * 3.2;
      p.maxLife = 0.28 + Math.random() * 0.2;
      p.life = p.maxLife;
      p.mesh.material.color.set('#e0f2fe');
      p.mesh.scale.setScalar(0.95);
    }
  }

  spawnHitBurst(x, z, colorHex = '#fbbf24', count = 22) {
    for (let i = 0; i < count; i++) {
      const p = this._allocParticle();
      p.active = true;
      p.mesh.visible = true;
      p.mesh.position.set(x, 0.85 + Math.random() * 0.5, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 8.5;
      p.vx = Math.cos(ang) * spd;
      p.vy = 1.5 + Math.random() * 5.5;
      p.vz = Math.sin(ang) * spd;
      p.maxLife = 0.42 + Math.random() * 0.3;
      p.life = p.maxLife;
      p.mesh.material.color.set(i % 2 === 0 ? colorHex : '#ffffff');
      p.mesh.scale.setScalar(1.35);
    }

    // Shockwave ring on the ice
    const rGeo = new THREE.RingGeometry(0.3, 0.52, 32);
    rGeo.rotateX(-Math.PI / 2);
    const rMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(rGeo, rMat);
    ring.position.set(x, 0.04, z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, life: 0.42, maxLife: 0.42 });
  }

  spawnGoalPyro(goalX, colorHex) {
    for (const zOff of [-3.2, 3.2]) {
      for (let i = 0; i < 32; i++) {
        const p = this._allocParticle();
        p.active = true;
        p.mesh.visible = true;
        p.mesh.position.set(goalX, 0.4, zOff);
        p.vx = (Math.random() - 0.5) * 5;
        p.vy = 7 + Math.random() * 11;
        p.vz = (Math.random() - 0.5) * 5;
        p.maxLife = 0.85 + Math.random() * 0.6;
        p.life = p.maxLife;
        p.mesh.material.color.set(i % 3 === 0 ? '#fbbf24' : colorHex);
        p.mesh.scale.setScalar(1.7);
      }
    }
  }

  updatePuckVisual(puck) {
    this.puckMesh.position.set(puck.x, Math.max(0.06, puck.y), puck.z);
    this.puckShadow.position.set(puck.x, 0.015, puck.z);
    const hScale = Math.max(0.45, 1 - puck.y * 0.22);
    this.puckShadow.scale.setScalar(hScale);

    const speed = Math.hypot(puck.vx, puck.vz);
    const trailColor =
      puck.shotKind === 'onetimer' || puck.shotKind === 'overdrive'
        ? '#e879f9'
        : puck.shotKind === 'slap'
          ? '#fbbf24'
          : '#38bdf8';
    this.puckRimMat.color.set(trailColor);

    this.trailHistory.unshift({ x: puck.x, y: Math.max(0.08, puck.y), z: puck.z, speed, color: trailColor });
    if (this.trailHistory.length > this.trailDots.length) {
      this.trailHistory.pop();
    }

    for (let i = 0; i < this.trailDots.length; i++) {
      const dot = this.trailDots[i];
      const h = this.trailHistory[i];
      if (!h || (h.speed < 9 && !puck.carrier)) {
        dot.visible = false;
        continue;
      }
      if (puck.carrier && i > 3) {
        dot.visible = false;
        continue;
      }
      dot.visible = true;
      dot.position.set(h.x, h.y, h.z);
      const t = 1 - i / this.trailDots.length;
      const hot = Math.min(1, h.speed / 28);
      dot.scale.setScalar(t * (0.55 + hot * 0.85));
      dot.material.color.set(h.color);
      dot.material.opacity = t * (0.22 + hot * 0.55);
    }
  }

  update(dt) {
    for (const p of this.pool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vy -= 14 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.05, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.material.opacity = p.life / p.maxLife;
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const prog = 1 - r.life / r.maxLife;
      const sc = 1 + prog * 6.5;
      r.mesh.scale.set(sc, 1, sc);
      r.mesh.material.opacity = (1 - prog) * 0.85;
    }
  }
}
