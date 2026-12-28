import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export const RINK = {
  HALF_W: 30.0, // X: -30 to +30 (60m length)
  HALF_Z: 15.0, // Z: -15 to +15 (30m width)
  CORNER_R: 7.5,
  GOAL_X: 26.2,
  GOAL_HALF_Z: 2.35, // 4.7m arcade wide mouth for high-scoring excitement
  GOAL_HEIGHT: 1.85,
  GOAL_DEPTH: 1.45
};

function makeRoundedRinkShape(halfW, halfZ, r) {
  const s = new THREE.Shape();
  const w = halfW;
  const z = halfZ;
  s.moveTo(-w + r, -z);
  s.lineTo(w - r, -z);
  s.quadraticCurveTo(w, -z, w, -z + r);
  s.lineTo(w, z - r);
  s.quadraticCurveTo(w, z, w - r, z);
  s.lineTo(-w + r, z);
  s.quadraticCurveTo(-w, z, -w, z - r);
  s.lineTo(-w, -z + r);
  s.quadraticCurveTo(-w, -z, -w + r, -z);
  return s;
}

function perimeterPoints(halfW, halfZ, r, segments = 128) {
  const shape = makeRoundedRinkShape(halfW, halfZ, r);
  return shape.getSpacedPoints(segments);
}

export class Arena2026 {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#040711');
    this.scene.fog = new THREE.FogExp2('#050916', 0.0075);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.25, 220);
    this.camera.position.set(0, 24, 28);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    // Post-processing Bloom
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.62, 0.76);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);

    this.ledBannerText = 'NEXUS ICE ARENA 2026 • NO REFS • NO MERCY';
    this.ledColor = '#22d3ee';
    this.ledFlashTimer = 0;
    this.glassFlash = 0;
    this.goalStrobeTimer = 0;
    this.goalStrobeSide = null;
    this.bottles = {};

    this._buildLighting();
    this._buildIceSurface();
    this._buildBoardsAndGlass();
    this._buildGoals();
    this._buildStadiumAndJumbotron();
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w < 10 || h < 10) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  _buildLighting() {
    const hemi = new THREE.HemisphereLight('#dbeafe', '#0f172a', 1.15);
    this.scene.add(hemi);

    // Main overhead arena broadcast rig
    const keyLight = new THREE.DirectionalLight('#f8fafc', 1.75);
    keyLight.position.set(8, 38, 16);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -36;
    keyLight.shadow.camera.right = 36;
    keyLight.shadow.camera.top = 22;
    keyLight.shadow.camera.bottom = -22;
    keyLight.shadow.camera.near = 8;
    keyLight.shadow.camera.far = 75;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    // Rim / Accent Arena Spotlights
    this.homeSpot = new THREE.PointLight('#10b981', 35, 42, 1.5);
    this.homeSpot.position.set(-18, 16, 0);
    this.scene.add(this.homeSpot);

    this.awaySpot = new THREE.PointLight('#f43f5e', 35, 42, 1.5);
    this.awaySpot.position.set(18, 16, 0);
    this.scene.add(this.awaySpot);

    this.strobeLight = new THREE.PointLight('#fbbf24', 0, 65, 1.3);
    this.strobeLight.position.set(0, 18, 0);
    this.scene.add(this.strobeLight);
  }

  _buildIceSurface() {
    // High-res base rink markings canvas (2048 x 1024)
    this.iceCanvas = document.createElement('canvas');
    this.iceCanvas.width = 2048;
    this.iceCanvas.height = 1024;
    this.iceBaseCanvas = document.createElement('canvas');
    this.iceBaseCanvas.width = 2048;
    this.iceBaseCanvas.height = 1024;

    this._paintCleanRink(this.iceBaseCanvas.getContext('2d'), '#10b981', '#f43f5e', 'NEXUS 26');

    this.iceTex = new THREE.CanvasTexture(this.iceCanvas);
    this.iceTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.iceTex.colorSpace = THREE.SRGBColorSpace;
    this.resurfaceZamboni('#10b981', '#f43f5e', 'NEXUS 26');

    // Roughness map so carved skate scars look matte/frosty while clean ice shines like a mirror!
    this.roughCanvas = document.createElement('canvas');
    this.roughCanvas.width = 1024;
    this.roughCanvas.height = 512;
    this.roughCtx = this.roughCanvas.getContext('2d');
    this.roughCtx.fillStyle = '#242424';
    this.roughCtx.fillRect(0, 0, 1024, 512);
    this.roughTex = new THREE.CanvasTexture(this.roughCanvas);

    const shape = makeRoundedRinkShape(RINK.HALF_W, RINK.HALF_Z, RINK.CORNER_R);
    const geo = new THREE.ShapeGeometry(shape, 48);
    geo.rotateX(-Math.PI / 2);

    // Map planar UVs [0..1] across [-HALF_W..HALF_W] and [-HALF_Z..HALF_Z]
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      uvs[i * 2] = (x + RINK.HALF_W) / (RINK.HALF_W * 2);
      uvs[i * 2 + 1] = 1.0 - (z + RINK.HALF_Z) / (RINK.HALF_Z * 2);
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

    const iceMat = new THREE.MeshPhysicalMaterial({
      map: this.iceTex,
      roughnessMap: this.roughTex,
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      reflectivity: 0.85
    });

    this.iceMesh = new THREE.Mesh(geo, iceMat);
    this.iceMesh.receiveShadow = true;
    this.scene.add(this.iceMesh);

    // Sub-ice dark concrete slab surround
    const floorGeo = new THREE.PlaneGeometry(150, 110);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({ color: '#060a14', roughness: 0.9 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.05;
    this.scene.add(floor);
  }

  _paintCleanRink(ctx, homeColor, awayColor, centerLabel = 'NEXUS 26') {
    const W = 2048;
    const H = 1024;
    const sx = (wx) => ((wx + RINK.HALF_W) / (RINK.HALF_W * 2)) * W;
    const sz = (wz) => ((wz + RINK.HALF_Z) / (RINK.HALF_Z * 2)) * H;
    const pxPerM = W / (RINK.HALF_W * 2);

    // Crisp broadcast arctic white-blue ice gradient
    const grad = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, W * 0.62);
    grad.addColorStop(0, '#eef7ff');
    grad.addColorStop(0.65, '#dcebfa');
    grad.addColorStop(1, '#c8ddf2');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle sub-ice frost texture lines
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 160; i++) {
      const y = (i / 160) * H;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Goal lines
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 5;
    for (const gx of [-RINK.GOAL_X, RINK.GOAL_X]) {
      ctx.beginPath();
      ctx.moveTo(sx(gx), 0);
      ctx.lineTo(sx(gx), H);
      ctx.stroke();
    }

    // Blue lines
    ctx.fillStyle = '#1d4ed8';
    for (const bx of [-9.5, 9.5]) {
      ctx.fillRect(sx(bx) - 10, 0, 20, H);
    }

    // Center Red Line (dashed 2026 pro pattern)
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(sx(0) - 11, 0, 22, H);
    ctx.fillStyle = '#eef7ff';
    for (let y = 24; y < H; y += 56) {
      ctx.fillRect(sx(0) - 5, y, 10, 24);
    }

    // Center Ice 2026 Crest
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.beginPath();
    ctx.arc(0, 0, 4.5 * pxPerM, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#1d4ed8';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 3.6 * pxPerM, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#dc2626';
    ctx.stroke();

    ctx.font = '900 44px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(centerLabel, 0, -10);
    ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(29, 78, 216, 0.45)';
    ctx.fillText('ARCADE HOCKEY', 0, 24);
    ctx.restore();

    // Center dot
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#1d4ed8';
    ctx.fill();

    // 4 End-Zone Faceoff Circles + Hashmarks + 4 Neutral Dots
    const circleR = 4.2 * pxPerM;
    for (const fx of [-19.5, 19.5]) {
      for (const fz of [-6.8, 6.8]) {
        const cx = sx(fx);
        const cy = sz(fz);
        ctx.beginPath();
        ctx.arc(cx, cy, circleR, 0, Math.PI * 2);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        ctx.fillStyle = '#dc2626';
        ctx.fill();

        // Hashmarks
        for (const sgn of [-1, 1]) {
          for (const hOff of [-18, 18]) {
            ctx.beginPath();
            ctx.moveTo(cx + hOff, cy + sgn * circleR);
            ctx.lineTo(cx + hOff, cy + sgn * (circleR + 18));
            ctx.stroke();
          }
        }
      }
    }

    // Neutral zone dots
    for (const nx of [-7.2, 7.2]) {
      for (const nz of [-6.8, 6.8]) {
        ctx.beginPath();
        ctx.arc(sx(nx), sz(nz), 9, 0, Math.PI * 2);
        ctx.fillStyle = '#dc2626';
        ctx.fill();
      }
    }

    // Goal Creases (semi-circular pro blue crease with team tint)
    for (const [gx, dir, tint] of [
      [-RINK.GOAL_X, 1, homeColor],
      [RINK.GOAL_X, -1, awayColor]
    ]) {
      const cx = sx(gx);
      const cy = sz(0);
      const cr = 2.65 * pxPerM;
      ctx.beginPath();
      ctx.arc(cx, cy, cr, dir > 0 ? -Math.PI / 2 : Math.PI / 2, dir > 0 ? Math.PI / 2 : Math.PI * 1.5);
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.36)';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#dc2626';
      ctx.stroke();
      // Subtle team accent arc
      ctx.beginPath();
      ctx.arc(cx, cy, cr * 0.65, dir > 0 ? -Math.PI / 2 : Math.PI / 2, dir > 0 ? Math.PI / 2 : Math.PI * 1.5);
      ctx.strokeStyle = tint + '55';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }

  resurfaceZamboni(homeColor = '#10b981', awayColor = '#f43f5e', centerLabel = 'NEXUS 26') {
    this._paintCleanRink(this.iceBaseCanvas.getContext('2d'), homeColor, awayColor, centerLabel);
    const ctx = this.iceCanvas.getContext('2d');
    ctx.drawImage(this.iceBaseCanvas, 0, 0);
    this.iceTex.needsUpdate = true;

    if (this.roughCtx) {
      this.roughCtx.fillStyle = '#222222';
      this.roughCtx.fillRect(0, 0, 1024, 512);
      this.roughTex.needsUpdate = true;
    }

    if (this.homeSpot) this.homeSpot.color.set(homeColor);
    if (this.awaySpot) this.awaySpot.color.set(awayColor);
  }

  carveSkateMark(x1, z1, x2, z2, heavy = false) {
    const W = 2048;
    const H = 1024;
    const u1 = ((x1 + RINK.HALF_W) / (RINK.HALF_W * 2)) * W;
    const v1 = ((z1 + RINK.HALF_Z) / (RINK.HALF_Z * 2)) * H;
    const u2 = ((x2 + RINK.HALF_W) / (RINK.HALF_W * 2)) * W;
    const v2 = ((z2 + RINK.HALF_Z) / (RINK.HALF_Z * 2)) * H;

    const ctx = this.iceCanvas.getContext('2d');
    ctx.strokeStyle = heavy ? 'rgba(255,255,255,0.52)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = heavy ? 3.5 : 1.8;
    ctx.beginPath();
    ctx.moveTo(u1, v1);
    ctx.lineTo(u2, v2);
    ctx.stroke();
    this._iceDirty = true;

    if (this.roughCtx) {
      this.roughCtx.strokeStyle = heavy ? 'rgba(185,185,185,0.55)' : 'rgba(130,130,130,0.28)';
      this.roughCtx.lineWidth = heavy ? 3 : 1.5;
      this.roughCtx.beginPath();
      this.roughCtx.moveTo(u1 * 0.5, v1 * 0.5);
      this.roughCtx.lineTo(u2 * 0.5, v2 * 0.5);
      this.roughCtx.stroke();
    }
  }

  _buildBoardsAndGlass() {
    const pts = perimeterPoints(RINK.HALF_W + 0.18, RINK.HALF_Z + 0.18, RINK.CORNER_R + 0.18, 140);

    // Build continuous extruded ribbon walls around perimeter
    const buildWallStrip = (yBottom, yTop, material, uRepeat = 8) => {
      const positions = [];
      const uvs = [];
      const indices = [];
      let distAcc = 0;

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (i > 0) {
          distAcc += p.distanceTo(pts[i - 1]);
        }
        // Shape points are (x, z)
        positions.push(p.x, yBottom, p.y);
        positions.push(p.x, yTop, p.y);
        const u = (distAcc / 170) * uRepeat;
        uvs.push(u, 0);
        uvs.push(u, 1);
      }

      for (let i = 0; i < pts.length - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      return mesh;
    };

    // Animated LED / Sponsor Dasher Board Texture
    this.ledCanvas = document.createElement('canvas');
    this.ledCanvas.width = 1024;
    this.ledCanvas.height = 128;
    this.ledTex = new THREE.CanvasTexture(this.ledCanvas);
    this.ledTex.wrapS = THREE.RepeatWrapping;
    this.ledTex.colorSpace = THREE.SRGBColorSpace;
    this._updateLedCanvas(0);

    const boardMat = new THREE.MeshStandardMaterial({
      map: this.ledTex,
      emissiveMap: this.ledTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.42,
      roughness: 0.35,
      metalness: 0.15,
      side: THREE.DoubleSide
    });
    this.boardMesh = buildWallStrip(0, 1.12, boardMat, 6);
    this.boardMesh.castShadow = true;
    this.boardMesh.receiveShadow = true;
    this.scene.add(this.boardMesh);

    // Top yellow/gold dasher rail
    const railMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      roughness: 0.3,
      metalness: 0.4,
      side: THREE.DoubleSide
    });
    this.scene.add(buildWallStrip(1.12, 1.2, railMat, 1));

    // Transparent Tinted 3D Plexiglass Shielding above boards
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: '#93c5fd',
      transparent: true,
      opacity: 0.18,
      roughness: 0.08,
      metalness: 0.1,
      transmission: 0.4,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.glassMesh = buildWallStrip(1.2, 2.95, this.glassMat, 1);
    this.scene.add(this.glassMesh);

    // Steel glass stanchions around the rink
    const stanchionGeo = new THREE.BoxGeometry(0.08, 1.8, 0.08);
    const stanchionMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.85, roughness: 0.25 });
    for (let i = 0; i < pts.length - 1; i += 5) {
      const st = new THREE.Mesh(stanchionGeo, stanchionMat);
      st.position.set(pts[i].x, 2.08, pts[i].y);
      this.scene.add(st);
    }
  }

  _updateLedCanvas(timeSec) {
    const ctx = this.ledCanvas.getContext('2d');
    const W = 1024;
    const H = 128;

    ctx.fillStyle = '#090f1f';
    ctx.fillRect(0, 0, W, H);

    // Yellow kickplate at bottom
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, H - 20, W, 20);

    // Glowing top neon strip
    ctx.fillStyle = this.ledColor;
    ctx.fillRect(0, 0, W, 10);

    // Scrolling LED text
    const scroll = ((timeSec * 140) % W) | 0;
    ctx.font = '900 42px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = this.ledFlashTimer > 0 && Math.floor(timeSec * 14) % 2 === 0 ? '#ffffff' : this.ledColor;
    ctx.textBaseline = 'middle';
    const str = `  ★ ${this.ledBannerText} ★  `;
    ctx.fillText(str, -scroll, H * 0.48);
    ctx.fillText(str, W - scroll, H * 0.48);

    this.ledTex.needsUpdate = true;
  }

  triggerLedEvent(text, color = '#fbbf24', duration = 3.2) {
    this.ledBannerText = text;
    this.ledColor = color;
    this.ledFlashTimer = duration;
  }

  triggerGlassImpact() {
    this.glassFlash = 1.0;
  }

  triggerGoalCelebration(side, color) {
    this.goalStrobeTimer = 3.2;
    this.goalStrobeSide = side;
    this.strobeLight.color.set(color);
    this.triggerLedEvent('GOAL! GOAL! GOAL! LIGHT THE LAMP!', color, 3.5);
  }

  popWaterBottle(side) {
    const b = this.bottles[side];
    if (!b || b.flying) return;
    b.flying = true;
    b.vel.set((side === 'right' ? 1 : -1) * (3.5 + Math.random() * 2.5), 7.8 + Math.random() * 2.5, (Math.random() - 0.5) * 4);
    b.spin.set(12, 8, -15);
  }

  resetWaterBottles() {
    for (const side of ['left', 'right']) {
      const b = this.bottles[side];
      if (!b) continue;
      b.flying = false;
      const gx = side === 'left' ? -RINK.GOAL_X - 0.35 : RINK.GOAL_X + 0.35;
      b.mesh.position.set(gx, RINK.GOAL_HEIGHT + 0.22, 0.35);
      b.mesh.rotation.set(0, 0, 0);
    }
  }

  _buildGoals() {
    const pipeMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      roughness: 0.22,
      metalness: 0.65,
      emissive: '#7f1d1d',
      emissiveIntensity: 0.25
    });
    const netMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      wireframe: true,
      transparent: true,
      opacity: 0.52
    });

    this.goalNets = {};
    this.goalBeacons = {};

    for (const [side, sgn] of [
      ['left', -1],
      ['right', 1]
    ]) {
      const group = new THREE.Group();
      const gx = sgn * RINK.GOAL_X;
      const depth = sgn * RINK.GOAL_DEPTH;
      const hz = RINK.GOAL_HALF_Z;
      const h = RINK.GOAL_HEIGHT;

      // Left & Right vertical iron goalposts
      const postGeo = new THREE.CylinderGeometry(0.065, 0.065, h, 14);
      for (const zOff of [-hz, hz]) {
        const post = new THREE.Mesh(postGeo, pipeMat);
        post.position.set(gx, h / 2, zOff);
        post.castShadow = true;
        group.add(post);
      }

      // Crossbar
      const barGeo = new THREE.CylinderGeometry(0.065, 0.065, hz * 2 + 0.1, 14);
      barGeo.rotateX(Math.PI / 2);
      const crossbar = new THREE.Mesh(barGeo, pipeMat);
      crossbar.position.set(gx, h, 0);
      crossbar.castShadow = true;
      group.add(crossbar);

      // Back base skirt
      const backBar = new THREE.Mesh(barGeo, pipeMat);
      backBar.position.set(gx + depth, 0.06, 0);
      group.add(backBar);

      // Netting cage box (open in front)
      const netBoxGeo = new THREE.BoxGeometry(Math.abs(depth), h, hz * 2, 6, 6, 10);
      const netMesh = new THREE.Mesh(netBoxGeo, netMat.clone());
      netMesh.position.set(gx + depth * 0.5, h * 0.5, 0);
      group.add(netMesh);
      this.goalNets[side] = netMesh;

      // Goal-line Red Strobe Beacon Tower behind the glass
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.08, 2.5, 10),
        new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.8 })
      );
      pole.position.set(sgn * (RINK.HALF_W - 0.5), 1.25, 0);
      group.add(pole);

      const beaconMat = new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: '#ef4444',
        emissiveIntensity: 0.25,
        roughness: 0.2
      });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), beaconMat);
      beacon.position.set(sgn * (RINK.HALF_W - 0.5), 2.6, 0);
      group.add(beacon);
      this.goalBeacons[side] = beaconMat;

      // Iconic Gatorade-style Green Water Bottle resting on top of the net!
      const bottleGroup = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.36, 12),
        new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.3 })
      );
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.11, 0.1, 12),
        new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.3 })
      );
      cap.position.y = 0.22;
      bottleGroup.add(body, cap);
      bottleGroup.position.set(gx + sgn * 0.35, h + 0.22, 0.35);
      this.scene.add(bottleGroup);
      this.bottles[side] = {
        mesh: bottleGroup,
        flying: false,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3()
      };

      this.scene.add(group);
    }
  }

  _buildStadiumAndJumbotron() {
    // Tiered dark cyber-stadium bowl surrounding the rink
    const tierMat = new THREE.MeshStandardMaterial({
      color: '#0b1120',
      roughness: 0.85,
      metalness: 0.2
    });

    for (let t = 0; t < 4; t++) {
      const rx = RINK.HALF_W + 4.5 + t * 3.4;
      const rz = RINK.HALF_Z + 4.5 + t * 3.4;
      const outer = makeRoundedRinkShape(rx + 2.8, rz + 2.8, RINK.CORNER_R + 3 + t);
      const hole = makeRoundedRinkShape(rx, rz, RINK.CORNER_R + 2 + t);
      outer.holes.push(hole);
      const geo = new THREE.ExtrudeGeometry(outer, { depth: 1.5, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const tier = new THREE.Mesh(geo, tierMat);
      tier.position.y = 1.4 + t * 1.55;
      this.scene.add(tier);
    }

    // Instanced Animated 3D Crowd Fans with glowing LED wristbands!
    const fanCount = 650;
    const fanGeo = new THREE.BoxGeometry(0.42, 0.72, 0.42);
    const fanMat = new THREE.MeshStandardMaterial({ roughness: 0.5 });
    this.crowdInst = new THREE.InstancedMesh(fanGeo, fanMat, fanCount);
    this.fanData = [];
    const dummy = new THREE.Object3D();
    const palette = ['#22d3ee', '#f43f5e', '#fbbf24', '#10b981', '#a855f7', '#e2e8f0'];

    for (let i = 0; i < fanCount; i++) {
      const t = i % 4;
      const angle = (i / fanCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
      const rx = RINK.HALF_W + 5.8 + t * 3.4;
      const rz = RINK.HALF_Z + 5.8 + t * 3.4;
      // Superellipse placement around stadium bowl
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const x = Math.sign(ca) * Math.pow(Math.abs(ca), 0.65) * rx;
      const z = Math.sign(sa) * Math.pow(Math.abs(sa), 0.65) * rz;
      const baseY = 3.15 + t * 1.55;
      dummy.position.set(x, baseY, z);
      dummy.lookAt(0, 1, 0);
      dummy.updateMatrix();
      this.crowdInst.setMatrixAt(i, dummy.matrix);
      this.crowdInst.setColorAt(i, new THREE.Color(palette[i % palette.length]));
      this.fanData.push({ x, baseY, z, phase: Math.random() * Math.PI * 2 });
    }
    this.crowdInst.instanceMatrix.needsUpdate = true;
    if (this.crowdInst.instanceColor) this.crowdInst.instanceColor.needsUpdate = true;
    this.scene.add(this.crowdInst);

    // Center-Hung 3D Jumbotron Scoreboard
    this.jumboCanvas = document.createElement('canvas');
    this.jumboCanvas.width = 512;
    this.jumboCanvas.height = 256;
    this.jumboTex = new THREE.CanvasTexture(this.jumboCanvas);
    this.jumboTex.colorSpace = THREE.SRGBColorSpace;

    const jumboGroup = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 3.8, 5.2),
      new THREE.MeshStandardMaterial({
        map: this.jumboTex,
        emissiveMap: this.jumboTex,
        emissive: '#ffffff',
        emissiveIntensity: 0.85,
        roughness: 0.25
      })
    );
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(5.2, 0.16, 12, 48),
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#22d3ee',
        emissiveIntensity: 1.5
      })
    );
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.y = -2.1;
    jumboGroup.add(core, haloRing);
    jumboGroup.position.set(0, 17.5, 0);
    this.jumboHaloMat = haloRing.material;
    this.scene.add(jumboGroup);
    this.jumboGroup = jumboGroup;
    this.updateJumbotron('DET', 0, 'MUT', 0, '1ST', '01:00', '#10b981', '#84cc16');
  }

  updateJumbotron(homeAbbr, homeScore, awayAbbr, awayScore, periodStr, clockStr, homeHex, awayHex) {
    const ctx = this.jumboCanvas.getContext('2d');
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 244);

    ctx.fillStyle = homeHex;
    ctx.fillRect(18, 22, 165, 145);
    ctx.fillStyle = awayHex;
    ctx.fillRect(329, 22, 165, 145);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(homeAbbr, 100, 62);
    ctx.fillText(awayAbbr, 411, 62);

    ctx.font = '900 74px "Segoe UI", sans-serif';
    ctx.fillText(String(homeScore), 100, 142);
    ctx.fillText(String(awayScore), 411, 142);

    ctx.fillStyle = '#fbbf24';
    ctx.font = '900 30px "Segoe UI", sans-serif';
    ctx.fillText(periodStr, 256, 72);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 42px monospace';
    ctx.fillText(clockStr, 256, 132);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '800 22px "Segoe UI", sans-serif';
    ctx.fillText('NEXUS ICE LEAGUE 2026', 256, 214);

    this.jumboTex.needsUpdate = true;
  }

  pulseNetRipple(side) {
    const net = this.goalNets[side];
    if (net) net.userData.ripple = 1.0;
  }

  update(dt, elapsedSec) {
    if (this._iceDirty) {
      this.iceTex.needsUpdate = true;
      this.roughTex.needsUpdate = true;
      this._iceDirty = false;
    }

    if (this.ledFlashTimer > 0) {
      this.ledFlashTimer -= dt;
      if (this.ledFlashTimer <= 0) {
        this.ledBannerText = 'NEXUS ICE ARENA 2026 • SKILL-STICK • ONE-TIMERS • OVERDRIVE';
        this.ledColor = '#22d3ee';
      }
    }
    this._updateLedCanvas(elapsedSec);

    if (this.glassFlash > 0) {
      this.glassFlash = Math.max(0, this.glassFlash - dt * 3.5);
      this.glassMat.opacity = 0.18 + this.glassFlash * 0.36;
    }

    // Goal strobe & beacon pulse
    if (this.goalStrobeTimer > 0) {
      this.goalStrobeTimer -= dt;
      const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 26);
      this.strobeLight.intensity = 95 * pulse;
      if (this.goalStrobeSide && this.goalBeacons[this.goalStrobeSide]) {
        this.goalBeacons[this.goalStrobeSide].emissiveIntensity = 3.8 * pulse;
      }
      // Make crowd jump wildly during goal celebration!
      const dummy = new THREE.Object3D();
      for (let i = 0; i < this.fanData.length; i += 2) {
        const f = this.fanData[i];
        const jump = Math.abs(Math.sin(elapsedSec * 12 + f.phase)) * 0.55;
        dummy.position.set(f.x, f.baseY + jump, f.z);
        dummy.updateMatrix();
        this.crowdInst.setMatrixAt(i, dummy.matrix);
      }
      this.crowdInst.instanceMatrix.needsUpdate = true;
    } else {
      this.strobeLight.intensity = 0;
      this.goalBeacons.left.emissiveIntensity = 0.25;
      this.goalBeacons.right.emissiveIntensity = 0.25;
    }

    // Net ripple decay
    for (const side of ['left', 'right']) {
      const net = this.goalNets[side];
      if (net?.userData.ripple > 0) {
        net.userData.ripple = Math.max(0, net.userData.ripple - dt * 2.5);
        const s = 1 + Math.sin(elapsedSec * 38) * 0.09 * net.userData.ripple;
        net.scale.set(s, 1, s);
      }
      // Flying water bottle physics!
      const b = this.bottles[side];
      if (b?.flying) {
        b.vel.y -= 18 * dt;
        b.mesh.position.addScaledVector(b.vel, dt);
        b.mesh.rotation.x += b.spin.x * dt;
        b.mesh.rotation.y += b.spin.y * dt;
        b.mesh.rotation.z += b.spin.z * dt;
        if (b.mesh.position.y < 0.14) {
          b.mesh.position.y = 0.14;
          b.vel.y *= -0.42;
          b.vel.x *= 0.72;
          b.vel.z *= 0.72;
          b.spin.multiplyScalar(0.7);
        }
      }
    }
  }

  render() {
    this.composer.render();
  }
}
