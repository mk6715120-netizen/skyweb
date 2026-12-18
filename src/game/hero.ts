import * as THREE from 'three';
import { HeroState } from './types';

export interface HeroVisuals {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  rightWrist: THREE.Object3D;
  leftWrist: THREE.Object3D;
  contactShadow: THREE.Mesh;
  updatePose: (
    dt: number,
    elapsed: number,
    state: HeroState,
    vx: number,
    vy: number,
    vz: number,
    yaw: number,
    anchor: THREE.Vector3 | null,
    flipSpin: number,
    wallNormal: THREE.Vector3,
    groundY: number,
    swingArmSide: 'right' | 'left',
  ) => void;
  updateWebLines: (
    elapsed: number,
    activeSwing: boolean,
    swingShootProgress: number,
    anchorPos: THREE.Vector3 | null,
    swingArmSide: 'right' | 'left',
    activeZip: boolean,
    zipTarget: THREE.Vector3 | null,
  ) => void;
  spawnBurst: (pos: THREE.Vector3, colorHex: string, count: number, speed: number) => void;
  spawnWindStreaks: (pos: THREE.Vector3, vel: THREE.Vector3, speedRatio: number, dt: number) => void;
  updateParticles: (dt: number) => void;
  dispose: () => void;
}

interface Particle {
  active: boolean;
  life: number;
  maxLife: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  color: THREE.Color;
}

const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _mat = new THREE.Matrix4();

export function createHeroVisuals(
  scene: THREE.Scene,
  softGlowTex: THREE.CanvasTexture,
): HeroVisuals {
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // --- Materials (Varied PBR roughness & metalness across adjacent suit panels) ---
  const redSuitMat = track(
    new THREE.MeshStandardMaterial({
      color: '#d92626',
      roughness: 0.36,
      metalness: 0.16,
    }),
  );
  const blueSuitMat = track(
    new THREE.MeshStandardMaterial({
      color: '#1b3d7a',
      roughness: 0.72,
      metalness: 0.06,
    }),
  );
  const blackTrimMat = track(
    new THREE.MeshStandardMaterial({
      color: '#14171f',
      roughness: 0.45,
      metalness: 0.25,
    }),
  );
  const shooterMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: '#8896a8',
      roughness: 0.2,
      metalness: 0.9,
    }),
  );
  const eyeLensMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: '#e2f1ff',
      emissiveIntensity: 0.35,
      roughness: 0.1,
      metalness: 0.12,
    }),
  );

  // --- Composite Articulated Hero Group (16+ distinct parts) ---
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  bodyTilt.position.y = 0.95; // center-of-mass pivot
  root.add(bodyTilt);

  // Primary Silhouette: Upper Crimson Chest + Lower Midnight-Blue Waist + Belt
  const chest = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.24, 0.3, 6, 12)), redSuitMat);
  chest.position.set(0, 0.22, 0);
  chest.scale.set(1.12, 1.0, 0.78);
  chest.castShadow = true;
  bodyTilt.add(chest);

  const emblem = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 0.18, 0.06)), blackTrimMat);
  emblem.position.set(0, 0.26, -0.18);
  bodyTilt.add(emblem);

  const backEmblem = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.2, 0.05)), blackTrimMat);
  backEmblem.position.set(0, 0.26, 0.17);
  bodyTilt.add(backEmblem);

  const waist = new THREE.Mesh(track(new THREE.CylinderGeometry(0.19, 0.17, 0.34, 10)), blueSuitMat);
  waist.position.set(0, -0.05, 0);
  waist.scale.set(1.05, 1, 0.8);
  waist.castShadow = true;
  bodyTilt.add(waist);

  const belt = new THREE.Mesh(track(new THREE.CylinderGeometry(0.195, 0.195, 0.07, 10)), redSuitMat);
  belt.position.set(0, -0.16, 0);
  belt.scale.set(1.06, 1, 0.82);
  bodyTilt.add(belt);

  // Head + Expressive Angled White Eye Lenses
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.56, 0);
  bodyTilt.add(headPivot);

  const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.195, 14, 12)), redSuitMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.castShadow = true;
  headPivot.add(head);

  // Left/Right eye lens frames + glossy white lenses facing -Z (forward)
  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(track(new THREE.BoxGeometry(0.11, 0.072, 0.05)), blackTrimMat);
    rim.position.set(side * 0.068, 0.025, -0.165);
    rim.rotation.set(-0.08, side * -0.28, side * 0.34);
    headPivot.add(rim);

    const lens = new THREE.Mesh(track(new THREE.BoxGeometry(0.088, 0.05, 0.056)), eyeLensMat);
    lens.position.set(side * 0.068, 0.025, -0.169);
    lens.rotation.set(-0.08, side * -0.28, side * 0.34);
    headPivot.add(lens);
  }

  // Helper to build articulated arm (upper arm, forearm, wrist shooter, glove)
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.3, 0.38, 0);
    bodyTilt.add(shoulder);

    const upper = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.08, 0.24, 5, 8)), blueSuitMat);
    upper.position.set(0, -0.16, 0);
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.34, 0);
    shoulder.add(elbow);

    const fore = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.072, 0.24, 5, 8)), redSuitMat);
    fore.position.set(0, -0.16, 0);
    fore.castShadow = true;
    elbow.add(fore);

    const shooter = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.078, 0.074, 0.06, 8)),
      shooterMetalMat,
    );
    shooter.position.set(0, -0.27, 0);
    elbow.add(shooter);

    const wrist = new THREE.Object3D();
    wrist.position.set(0, -0.34, -0.02);
    elbow.add(wrist);

    const hand = new THREE.Mesh(track(new THREE.SphereGeometry(0.068, 8, 8)), redSuitMat);
    hand.position.set(0, -0.34, 0);
    elbow.add(hand);

    return { shoulder, elbow, wrist };
  };

  const rightArm = buildArm(1);
  const leftArm = buildArm(-1);

  // Helper to build articulated leg (thigh, calf, crimson boot)
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.125, -0.2, 0);
    bodyTilt.add(hip);

    const thigh = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.095, 0.28, 5, 8)), blueSuitMat);
    thigh.position.set(0, -0.2, 0);
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.4, 0);
    hip.add(knee);

    const calf = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.082, 0.3, 5, 8)), redSuitMat);
    calf.position.set(0, -0.2, 0);
    calf.castShadow = true;
    knee.add(calf);

    const foot = new THREE.Mesh(track(new THREE.BoxGeometry(0.11, 0.08, 0.22)), redSuitMat);
    foot.position.set(0, -0.39, -0.05);
    knee.add(foot);

    return { hip, knee };
  };

  const rightLeg = buildLeg(1);
  const leftLeg = buildLeg(-1);

  scene.add(root);

  // Grounding contact shadow disc
  const shadowGeo = track(new THREE.PlaneGeometry(2.6, 2.6));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: softGlowTex,
      color: '#050810',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    }),
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  scene.add(contactShadow);

  // --- Dynamic Web Lines (Swing Strand + Secondary Zip Strand) ---
  // Use thin glossy white ribbon-cylinders along dynamic segments for crisp mobile/desktop visibility!
  const WEB_SEGS = 14;
  const webMat = track(
    new THREE.MeshBasicMaterial({
      color: '#f8fafc',
      transparent: true,
      opacity: 0.94,
    }),
  );

  const createWebRibbon = () => {
    const segGeo = track(new THREE.CylinderGeometry(0.055, 0.042, 1, 5));
    const mesh = new THREE.InstancedMesh(segGeo, webMat, WEB_SEGS);
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  };

  const swingWebMesh = createWebRibbon();
  const zipWebLeftMesh = createWebRibbon();
  const zipWebRightMesh = createWebRibbon();

  // Anchor impact flash node
  const anchorOrbGeo = track(new THREE.SphereGeometry(0.52, 8, 8));
  const anchorOrbMat = track(
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 }),
  );
  const anchorOrb = new THREE.Mesh(anchorOrbGeo, anchorOrbMat);
  anchorOrb.visible = false;
  scene.add(anchorOrb);

  const updateStrand = (
    mesh: THREE.InstancedMesh,
    start: THREE.Vector3,
    end: THREE.Vector3,
    progress: number,
    elapsed: number,
    waveAmp: number,
  ) => {
    mesh.visible = true;
    _tmpVec.subVectors(end, start);
    const totalLen = _tmpVec.length();
    if (totalLen < 0.05) {
      mesh.visible = false;
      return;
    }

    const drawEndT = Math.min(1, progress);
    for (let i = 0; i < WEB_SEGS; i++) {
      const t0 = (i / WEB_SEGS) * drawEndT;
      const t1 = ((i + 1) / WEB_SEGS) * drawEndT;
      const wave0 = Math.sin(t0 * Math.PI * 3.0 - elapsed * 28.0) * Math.sin(t0 * Math.PI) * waveAmp;
      const wave1 = Math.sin(t1 * Math.PI * 3.0 - elapsed * 28.0) * Math.sin(t1 * Math.PI) * waveAmp;

      const x0 = THREE.MathUtils.lerp(start.x, end.x, t0) + wave0;
      const y0 = THREE.MathUtils.lerp(start.y, end.y, t0) + wave0 * 0.4;
      const z0 = THREE.MathUtils.lerp(start.z, end.z, t0);

      const x1 = THREE.MathUtils.lerp(start.x, end.x, t1) + wave1;
      const y1 = THREE.MathUtils.lerp(start.y, end.y, t1) + wave1 * 0.4;
      const z1 = THREE.MathUtils.lerp(start.z, end.z, t1);

      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dy, dz);

      _dummy.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
      _tmpVec2.set(dx, dy, dz).normalize();
      _tmpQuat.setFromUnitVectors(_up, _tmpVec2);
      _dummy.quaternion.copy(_tmpQuat);
      _dummy.scale.set(1, Math.max(0.05, segLen * 1.04), 1);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  // --- Pooled Particle System (Ring Bursts, Dust Puffs, Speed Wind Streaks) ---
  const MAX_PARTICLES = 180;
  const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    active: false,
    life: 0,
    maxLife: 1,
    px: 0,
    py: 0,
    pz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    scale: 0.2,
    color: new THREE.Color('#ffffff'),
  }));
  let particleCursor = 0;

  const pGeo = track(new THREE.OctahedronGeometry(0.28, 0));
  const pMat = track(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.9,
    }),
  );
  const particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
  particleMesh.frustumCulled = false;
  for (let i = 0; i < MAX_PARTICLES; i++) {
    _mat.makeScale(0, 0, 0);
    particleMesh.setMatrixAt(i, _mat);
    particleMesh.setColorAt(i, new THREE.Color('#ffffff'));
  }
  particleMesh.instanceMatrix.needsUpdate = true;
  if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
  scene.add(particleMesh);

  const spawnBurst = (pos: THREE.Vector3, colorHex: string, count: number, speed: number) => {
    for (let i = 0; i < count; i++) {
      const p = particles[particleCursor];
      particleCursor = (particleCursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.life = 0;
      p.maxLife = 0.35 + Math.random() * 0.4;
      p.px = pos.x + (Math.random() - 0.5) * 0.8;
      p.py = pos.y + (Math.random() - 0.5) * 0.8;
      p.pz = pos.z + (Math.random() - 0.5) * 0.8;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const sp = speed * (0.45 + Math.random() * 0.7);
      p.vx = Math.sin(phi) * Math.cos(theta) * sp;
      p.vy = Math.sin(phi) * Math.sin(theta) * sp + 1.5;
      p.vz = Math.cos(phi) * sp;
      p.scale = 0.45 + Math.random() * 0.75;
      p.color.set(colorHex);
    }
  };

  let windTimer = 0;
  const spawnWindStreaks = (
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    speedRatio: number,
    dt: number,
  ) => {
    if (speedRatio < 0.42) return;
    windTimer -= dt;
    if (windTimer > 0) return;
    windTimer = 0.045 - speedRatio * 0.025;
    const p = particles[particleCursor];
    particleCursor = (particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.life = 0;
    p.maxLife = 0.22;
    p.px = pos.x + (Math.random() - 0.5) * 6.5;
    p.py = pos.y + (Math.random() - 0.5) * 4.5;
    p.pz = pos.z + (Math.random() - 0.5) * 6.5;
    p.vx = -vel.x * 0.3;
    p.vy = -vel.y * 0.2;
    p.vz = -vel.z * 0.3;
    p.scale = 0.25 + speedRatio * 0.28;
    p.color.set('#e0f2fe');
  };

  const updateParticles = (dt: number) => {
    let anyChange = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[i];
      if (!p.active) continue;
      anyChange = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _mat.makeScale(0, 0, 0);
        particleMesh.setMatrixAt(i, _mat);
        continue;
      }
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.pz += p.vz * dt;
      p.vy -= 8 * dt;
      const t = 1 - p.life / p.maxLife;
      _dummy.position.set(p.px, p.py, p.pz);
      _dummy.rotation.set(p.life * 6, p.life * 4, 0);
      _dummy.scale.setScalar(p.scale * t);
      _dummy.updateMatrix();
      particleMesh.setMatrixAt(i, _dummy.matrix);
      particleMesh.setColorAt(i, p.color);
    }
    if (anyChange) {
      particleMesh.instanceMatrix.needsUpdate = true;
      if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
    }
  };

  // --- Procedural Pose Rig ---
  const damp = THREE.MathUtils.damp;
  let currentRoll = 0;
  let currentPitch = 0;

  const updatePose = (
    dt: number,
    elapsed: number,
    state: HeroState,
    vx: number,
    vy: number,
    vz: number,
    yaw: number,
    _anchor: THREE.Vector3 | null,
    flipSpin: number,
    wallNormal: THREE.Vector3,
    groundY: number,
    swingArmSide: 'right' | 'left',
  ) => {
    const hSpeed = Math.hypot(vx, vz);
    let targetYaw = yaw;
    if (hSpeed > 2.2) {
      targetYaw = Math.atan2(-vx, -vz);
    }
    if (state === HeroState.WALL) {
      targetYaw = Math.atan2(-wallNormal.x, -wallNormal.z);
    }

    // Smooth yaw angle wrap
    let deltaYaw = targetYaw - root.rotation.y;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    root.rotation.y += deltaYaw * Math.min(1, dt * 11);

    // Contact shadow right below player on ground/roof surface
    const heightAbove = Math.max(0, root.position.y - groundY);
    contactShadow.position.set(root.position.x, groundY + 0.06, root.position.z);
    const sFactor = Math.max(0.25, 1.15 - heightAbove * 0.015);
    contactShadow.scale.setScalar(sFactor);
    shadowMat.opacity = Math.max(0, 0.45 - heightAbove * 0.012);

    // Limb & body pose targets per state
    let tPitch = 0;
    let tRoll = 0;
    let rShX = -0.2;
    let rShZ = -0.18;
    let rElX = -0.25;
    let lShX = -0.2;
    let lShZ = 0.18;
    let lElX = -0.25;
    let rHipX = 0;
    let rKneeX = 0.1;
    let lHipX = 0;
    let lKneeX = 0.1;

    if (state === HeroState.SWING) {
      // Iconic heroic pendulum swing pose: shooting arm reaches straight up-forward!
      tPitch = THREE.MathUtils.clamp(-vy * 0.025 + 0.36, -0.75, 0.95);
      tRoll = THREE.MathUtils.clamp(deltaYaw * 0.9, -0.55, 0.55);

      if (swingArmSide === 'right') {
        rShX = -2.45;
        rShZ = -0.12;
        rElX = -0.15;
        lShX = 0.72;
        lShZ = 0.42;
        lElX = -0.7;
      } else {
        lShX = -2.45;
        lShZ = 0.12;
        lElX = -0.15;
        rShX = 0.72;
        rShZ = -0.42;
        rElX = -0.7;
      }
      // Dynamic tucked/extended swing legs
      rHipX = -0.95;
      rKneeX = 1.15;
      lHipX = 0.48;
      lKneeX = 0.42;
    } else if (state === HeroState.ZIP) {
      // Both arms stretched straight ahead blasting dual webs
      tPitch = 0.95;
      rShX = -2.65;
      rShZ = -0.18;
      lShX = -2.65;
      lShZ = 0.18;
      rElX = -0.05;
      lElX = -0.05;
      rHipX = 0.45;
      rKneeX = 0.75;
      lHipX = 0.35;
      lKneeX = 0.95;
    } else if (state === HeroState.WALL) {
      // Leaning forward striding vertically up glass skyscraper
      const stride = Math.sin(elapsed * 16);
      tPitch = 0.55;
      rShX = stride * 0.9 - 0.5;
      lShX = -stride * 0.9 - 0.5;
      rElX = -0.9;
      lElX = -0.9;
      rHipX = -stride * 0.85 - 0.25;
      lHipX = stride * 0.85 - 0.25;
      rKneeX = Math.max(0.2, stride * 0.9);
      lKneeX = Math.max(0.2, -stride * 0.9);
    } else if (state === HeroState.AIR) {
      if (flipSpin > 0.01) {
        // Somersault vault release spin!
        tPitch = flipSpin * Math.PI * 2;
        rShX = -0.7;
        lShX = -0.7;
        rShZ = -0.45;
        lShZ = 0.45;
        rElX = -1.2;
        lElX = -1.2;
        rHipX = -1.35;
        lHipX = -1.35;
        rKneeX = 1.6;
        lKneeX = 1.6;
      } else if (vy < -12) {
        // Head-first aerodynamic freefall dive!
        tPitch = THREE.MathUtils.clamp(-vy * 0.035 + 0.95, 0.85, 2.25);
        rShX = 0.85;
        rShZ = -0.45;
        lShX = 0.85;
        lShZ = 0.45;
        rElX = -0.35;
        lElX = -0.35;
        rHipX = 0.35;
        rKneeX = 0.55;
        lHipX = -0.15;
        lKneeX = 0.35;
      } else {
        // Dynamic floating glide / crouch near apex
        tPitch = 0.35;
        rShX = -0.85;
        rShZ = -0.68;
        lShX = -0.65;
        lShZ = 0.68;
        rElX = -0.5;
        lElX = -0.55;
        rHipX = -0.85;
        rKneeX = 1.25;
        lHipX = 0.25;
        lKneeX = 0.6;
      }
    } else {
      // GROUND idle crouch or dynamic sprint
      if (hSpeed > 1.8) {
        const stride = Math.sin(elapsed * (9 + hSpeed * 0.25));
        tPitch = 0.35;
        rShX = stride * 0.95;
        lShX = -stride * 0.95;
        rElX = -0.85;
        lElX = -0.85;
        rHipX = -stride * 0.85;
        lHipX = stride * 0.85;
        rKneeX = Math.max(0.15, stride * 0.85);
        lKneeX = Math.max(0.15, -stride * 0.85);
      } else {
        // Heroic Spider-perch ready crouch
        const breath = Math.sin(elapsed * 2.5) * 0.04;
        tPitch = 0.34 + breath;
        rShX = -0.55;
        rShZ = -0.28;
        lShX = -0.38;
        lShZ = 0.32;
        rElX = -0.65;
        lElX = -0.55;
        rHipX = -0.78;
        rKneeX = 1.12;
        lHipX = -0.45;
        lKneeX = 0.78;
      }
    }

    if (state === HeroState.AIR && flipSpin > 0.01) {
      currentPitch = tPitch;
    } else {
      currentPitch = damp(currentPitch, tPitch, 11, dt);
    }
    currentRoll = damp(currentRoll, tRoll, 9, dt);
    bodyTilt.rotation.x = currentPitch;
    bodyTilt.rotation.z = currentRoll;

    rightArm.shoulder.rotation.x = damp(rightArm.shoulder.rotation.x, rShX, 14, dt);
    rightArm.shoulder.rotation.z = damp(rightArm.shoulder.rotation.z, rShZ, 14, dt);
    rightArm.elbow.rotation.x = damp(rightArm.elbow.rotation.x, rElX, 14, dt);

    leftArm.shoulder.rotation.x = damp(leftArm.shoulder.rotation.x, lShX, 14, dt);
    leftArm.shoulder.rotation.z = damp(leftArm.shoulder.rotation.z, lShZ, 14, dt);
    leftArm.elbow.rotation.x = damp(leftArm.elbow.rotation.x, lElX, 14, dt);

    rightLeg.hip.rotation.x = damp(rightLeg.hip.rotation.x, rHipX, 12, dt);
    rightLeg.knee.rotation.x = damp(rightLeg.knee.rotation.x, rKneeX, 12, dt);
    leftLeg.hip.rotation.x = damp(leftLeg.hip.rotation.x, lHipX, 12, dt);
    leftLeg.knee.rotation.x = damp(leftLeg.knee.rotation.x, lKneeX, 12, dt);
  };

  const _wRight = new THREE.Vector3();
  const _wLeft = new THREE.Vector3();

  const updateWebLines = (
    elapsed: number,
    activeSwing: boolean,
    swingShootProgress: number,
    anchorPos: THREE.Vector3 | null,
    swingArmSide: 'right' | 'left',
    activeZip: boolean,
    zipTarget: THREE.Vector3 | null,
  ) => {
    rightArm.wrist.getWorldPosition(_wRight);
    leftArm.wrist.getWorldPosition(_wLeft);

    if (activeSwing && anchorPos) {
      const origin = swingArmSide === 'right' ? _wRight : _wLeft;
      const wave = Math.max(0, 1 - swingShootProgress * 0.5) * 0.35;
      updateStrand(swingWebMesh, origin, anchorPos, swingShootProgress, elapsed, wave);
      anchorOrb.visible = true;
      anchorOrb.position.copy(anchorPos);
    } else {
      swingWebMesh.visible = false;
      if (!activeZip) anchorOrb.visible = false;
    }

    if (activeZip && zipTarget) {
      updateStrand(zipWebLeftMesh, _wLeft, zipTarget, 1, elapsed, 0.2);
      updateStrand(zipWebRightMesh, _wRight, zipTarget, 1, elapsed, 0.2);
      anchorOrb.visible = true;
      anchorOrb.position.copy(zipTarget);
    } else {
      zipWebLeftMesh.visible = false;
      zipWebRightMesh.visible = false;
    }
  };

  const dispose = () => {
    scene.remove(root);
    scene.remove(contactShadow);
    scene.remove(swingWebMesh);
    scene.remove(zipWebLeftMesh);
    scene.remove(zipWebRightMesh);
    scene.remove(anchorOrb);
    scene.remove(particleMesh);
    disposables.forEach((d) => d.dispose());
  };

  return {
    root,
    bodyTilt,
    rightWrist: rightArm.wrist,
    leftWrist: leftArm.wrist,
    contactShadow,
    updatePose,
    updateWebLines,
    spawnBurst,
    spawnWindStreaks,
    updateParticles,
    dispose,
  };
}
