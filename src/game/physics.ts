import * as THREE from 'three';
import {
  AnchorPoint,
  BuildingAABB,
  CITY_CONFIG,
  CITY_HALF_EXTENT,
  HeroState,
  InputState,
} from './types';
import { CityWorld } from './city';
import { GameAudio } from './audio';
import { HeroVisuals } from './hero';

export interface SimulationEvents {
  onCallout: (text: string) => void;
  onRingCollected: (points: number, combo: number) => void;
  onScoreAdded: (points: number) => void;
}

const _nearbyBuildings: BuildingAABB[] = [];
const _toAnchor = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _tmp = new THREE.Vector3();

const GRAVITY = 34; // heroic, weighty arc gravity
const AIR_DRAG = 0.008;
const MAX_SPEED = 78; // ~174 mph top dive-sling speed!
const HERO_RADIUS = 0.85;
const HERO_HEIGHT = 1.9;
const MIN_ROPE_LEN = 12;
const MAX_ROPE_LEN = 115;

export class SwingSimulation {
  public pos = new THREE.Vector3(0, 62, 0);
  public vel = new THREE.Vector3(0, 0, -14);
  public state: HeroState = HeroState.AIR;

  public camYaw = 0; // radians, 0 faces -Z
  public camPitch = 0.16; // slightly looking down/forward
  public cameraAssist = true;

  public anchor: THREE.Vector3 | null = null;
  public previewAnchor: AnchorPoint | null = null;
  public ropeLen = 40;
  public swingShootProgress = 0;
  public swingArmSide: 'right' | 'left' = 'right';
  public swingTime = 0;

  public zipTarget: THREE.Vector3 | null = null;
  public zipTimer = 0;
  public zipCharges = 2;
  public zipRecharge = 0;

  public wallNormal = new THREE.Vector3(0, 0, 1);
  public wallBuilding: BuildingAABB | null = null;
  public wallCooldown = 0;

  public flipSpin = 0; // 0..1 somersault progress
  public coyoteTimer = 0;
  public groundY = 0;
  public shake = 0;
  public hitstop = 0;
  public fovBoost = 0;

  public score = 0;
  public combo = 1;
  public comboTimer = 0; // seconds remaining
  public ringsCollected = 0;
  public maxSpeedMph = 0;
  public skimCooldown = 0;
  private swingReleaseBonusReady = false;
  private lastSwingSide: 'right' | 'left' = 'left';

  constructor(
    private city: CityWorld,
    private hero: HeroVisuals,
    private audio: GameAudio,
    private events: SimulationEvents,
  ) {
    this.reset(true);
  }

  public reset(startOnSpire = false): void {
    this.pos.set(0, startOnSpire ? 118 : 68, startOnSpire ? 28 : 10);
    this.vel.set(0, startOnSpire ? 0 : -4, startOnSpire ? 0 : -24);
    this.state = startOnSpire ? HeroState.GROUND : HeroState.AIR;
    this.camYaw = 0;
    this.camPitch = 0.14;
    this.anchor = null;
    this.previewAnchor = null;
    this.zipTarget = null;
    this.zipTimer = 0;
    this.zipCharges = 2;
    this.zipRecharge = 0;
    this.wallBuilding = null;
    this.wallCooldown = 0;
    this.flipSpin = 0;
    this.coyoteTimer = 0;
    this.groundY = startOnSpire ? 118 : 0;
    this.shake = 0;
    this.hitstop = 0;
    this.fovBoost = 0;
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.ringsCollected = 0;
    this.maxSpeedMph = 0;
    this.skimCooldown = 0;
    this.swingTime = 0;

    // Place hero right in front of the opening canyon vista with sky rings ahead!
    if (startOnSpire) {
      // Find a clean elevated starting perch at (0, z) facing -Z avenue
      this.pos.set(0, 74, 24);
      this.groundY = 0;
      this.vel.set(0, 0, -22);
      this.state = HeroState.AIR;
    }

    this.hero.root.position.copy(this.pos);
    this.hero.updateWebLines(0, false, 0, null, 'right', false, null);
  }

  public startRun(): void {
    // Exciting rooftop launch straight down Midtown Avenue toward the first golden ring!
    this.reset(false);
    this.pos.set(0, 62, 18);
    this.vel.set(0, 4, -26);
    this.camYaw = 0;
    this.camPitch = 0.12;
    this.state = HeroState.AIR;
    this.flipSpin = 0.02;
    this.audio.playReleaseBoost(0.7);
    this.events.onCallout('HOLD SWING!');
  }

  private bumpCombo(points: number, callout?: string): void {
    this.score += Math.round(points * this.combo);
    this.combo = Math.min(12, this.combo + 1);
    this.comboTimer = 5.5;
    this.events.onScoreAdded(this.score);
    if (callout) this.events.onCallout(callout);
  }

  private addPoints(points: number): void {
    this.score += Math.round(points * this.combo);
    this.comboTimer = Math.max(this.comboTimer, 3.2);
    this.events.onScoreAdded(this.score);
  }

  public findBestAnchor(forZip = false): AnchorPoint | null {
    const fx = -Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);
    const searchDist = forZip ? 145 : 122;

    this.city.queryBuildingsNear(this.pos.x, this.pos.z, searchDist, _nearbyBuildings);

    let best: AnchorPoint | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < _nearbyBuildings.length; i++) {
      const b = _nearbyBuildings[i];
      // Must be reasonably tall enough to swing from
      if (!forZip && b.height < Math.max(20, this.pos.y + 8)) continue;

      // Closest point on the building's XZ rectangle perimeter
      const clampedX = Math.max(b.x - b.halfW, Math.min(b.x + b.halfW, this.pos.x));
      const clampedZ = Math.max(b.z - b.halfD, Math.min(b.z + b.halfD, this.pos.z));

      let ax = clampedX;
      let az = clampedZ;
      let nx = 0;
      let nz = 0;

      // Bias anchor slightly forward along the face for longer dramatic pendulum arcs!
      const leadX = this.pos.x + fx * (forZip ? 42 : 34);
      const leadZ = this.pos.z + fz * (forZip ? 42 : 34);

      ax = Math.max(b.x - b.halfW, Math.min(b.x + b.halfW, leadX));
      az = Math.max(b.z - b.halfD, Math.min(b.z + b.halfD, leadZ));

      // Snap to nearest exterior face
      const dLeft = Math.abs(ax - (b.x - b.halfW));
      const dRight = Math.abs(ax - (b.x + b.halfW));
      const dFront = Math.abs(az - (b.z - b.halfD));
      const dBack = Math.abs(az - (b.z + b.halfD));
      const minEdge = Math.min(dLeft, dRight, dFront, dBack);
      if (minEdge === dLeft) {
        ax = b.x - b.halfW;
        nx = -1;
      } else if (minEdge === dRight) {
        ax = b.x + b.halfW;
        nx = 1;
      } else if (minEdge === dFront) {
        az = b.z - b.halfD;
        nz = -1;
      } else {
        az = b.z + b.halfD;
        nz = 1;
      }

      // Target height above hero (or rooftop ledge if zipping)
      const ay = forZip
        ? Math.min(b.height + 0.5, Math.max(this.pos.y + 8, b.height * 0.92))
        : Math.min(b.height - 2.0, Math.max(this.pos.y + 22, this.pos.y + 38));

      if (!forZip && ay < this.pos.y + 10) continue;

      const dx = ax - this.pos.x;
      const dy = ay - this.pos.y;
      const dz = az - this.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      const maxD = forZip ? 148 : MAX_ROPE_LEN;
      if (dist < 11 || dist > maxD) continue;

      const inv = 1 / dist;
      const dot = dx * inv * fx + dz * inv * fz;
      // Prefer forward cone in front of camera
      if (dot < (forZip ? 0.35 : 0.08)) continue;

      const idealDist = forZip ? 62 : 52;
      const distScore = 1 - Math.abs(dist - idealDist) / maxD;
      const heightScore = forZip ? 0.2 : THREE.MathUtils.clamp((ay - this.pos.y) / 60, 0, 1);
      // Slight bias so alternating left/right building facades feel cinematic!
      const sideSign = -fx * dz + fz * dx;
      const sidePref =
        (this.lastSwingSide === 'right' && sideSign < 0) ||
        (this.lastSwingSide === 'left' && sideSign > 0)
          ? 0.14
          : 0;

      const score = dot * 1.45 + distScore * 0.8 + heightScore * 0.55 + sidePref;
      if (score > bestScore) {
        bestScore = score;
        best = {
          x: ax,
          y: ay,
          z: az,
          nx,
          ny: 0,
          nz,
          dist,
          score,
          buildingId: b.id,
        };
      }
    }

    // Fallback: high skyline tether over Central Park or harbor if no building is in cone
    if (!best && !forZip) {
      const fxLen = 46;
      best = {
        x: this.pos.x + fx * fxLen + (this.lastSwingSide === 'right' ? -14 : 14),
        y: Math.max(58, this.pos.y + 34),
        z: this.pos.z + fz * fxLen,
        nx: 0,
        ny: -1,
        nz: 0,
        dist: Math.hypot(fxLen, 34, 14),
        score: 0.1,
        buildingId: -1,
      };
    }

    return best;
  }

  public step(dt: number, elapsed: number, input: InputState): void {
    // Brief simulation hitstop for heavy tactile impacts (still decays shake)
    this.shake = Math.max(0, this.shake - dt * 2.8);
    this.fovBoost = THREE.MathUtils.damp(this.fovBoost, 0, 6, dt);

    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return;
    }

    // Update look angles from manual touch/mouse drag
    this.camYaw -= input.lookDeltaX;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch - input.lookDeltaY, -0.58, 0.72);

    // Recharge zip charges
    if (this.zipCharges < 2) {
      this.zipRecharge += dt * 0.42; // ~2.4s per charge
      if (this.zipRecharge >= 1) {
        this.zipRecharge = 0;
        this.zipCharges++;
      }
    } else {
      this.zipRecharge = 0;
    }

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    if (this.wallCooldown > 0) this.wallCooldown -= dt;
    if (this.skimCooldown > 0) this.skimCooldown -= dt;
    if (this.coyoteTimer > 0) this.coyoteTimer -= dt;

    // Derive camera basis vectors on XZ plane
    _forward.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    _right.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));

    // Gentle auto-steer yaw on mobile/desktop when moving sideways without dragging camera
    if (Math.abs(input.moveX) > 0.08 && Math.abs(input.lookDeltaX) < 0.002) {
      const turnRate = this.state === HeroState.SWING ? 1.55 : 1.9;
      this.camYaw -= input.moveX * turnRate * dt;
    }

    // Smart camera follow velocity when Camera Assist is enabled
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (
      this.cameraAssist &&
      hSpeed > 10 &&
      Math.abs(input.lookDeltaX) < 0.001 &&
      Math.abs(input.moveX) < 0.1
    ) {
      const velYaw = Math.atan2(-this.vel.x, -this.vel.z);
      let diff = velYaw - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const followRate = this.state === HeroState.SWING ? 2.6 : 1.4;
      this.camYaw += diff * Math.min(1, dt * followRate);
    }

    // Update anchor preview reticle before actions
    this.previewAnchor = this.findBestAnchor(false);

    // --- 1. Handle Edge-Triggered Web Zip ---
    if (input.zipJustPressed && this.zipCharges > 0 && this.state !== HeroState.ZIP) {
      const target = this.findBestAnchor(true);
      if (target) {
        this.zipCharges--;
        this.anchor = null;
        this.state = HeroState.ZIP;
        this.zipTarget = new THREE.Vector3(target.x, target.y, target.z);
        this.zipTimer = 0.34;
        this.wallBuilding = null;
        this.flipSpin = 0;

        _tmp.subVectors(this.zipTarget, this.pos).normalize();
        const boostSpeed = Math.max(46, Math.min(64, this.vel.length() + 24));
        this.vel.copy(_tmp).multiplyScalar(boostSpeed);
        this.vel.y = Math.max(this.vel.y, 18);

        this.fovBoost = 10;
        this.shake = Math.max(this.shake, 0.25);
        this.hitstop = 0.028;
        this.audio.playZip();
        this.hero.spawnBurst(this.pos, '#e2f1ff', 10, 12);
        this.addPoints(120);
      }
    }

    // --- 2. Handle Swing Start ---
    if (input.swingJustPressed && this.state !== HeroState.ZIP) {
      const found = this.previewAnchor ?? this.findBestAnchor(false);
      if (found) {
        this.anchor = new THREE.Vector3(found.x, found.y, found.z);
        const sideSign = -_forward.x * (found.z - this.pos.z) + _forward.z * (found.x - this.pos.x);
        this.swingArmSide = sideSign >= 0 ? 'right' : 'left';
        this.lastSwingSide = this.swingArmSide;

        // Initial rope length slightly shorter than distance gives immediate crisp lift!
        const actualDist = this.pos.distanceTo(this.anchor);
        this.ropeLen = THREE.MathUtils.clamp(actualDist * 0.94, MIN_ROPE_LEN, MAX_ROPE_LEN);

        // Give instant forward-momentum catch if starting slow from ground/low height
        if (this.vel.length() < 22) {
          this.vel.addScaledVector(_forward, 14);
          this.vel.y = Math.max(this.vel.y, 6);
        }
        if (this.pos.y < 10) {
          this.vel.y = Math.max(this.vel.y, 10);
        }

        this.state = HeroState.SWING;
        this.swingShootProgress = 0.05;
        this.swingTime = 0;
        this.swingReleaseBonusReady = true;
        this.wallBuilding = null;
        this.flipSpin = 0;
        this.shake = Math.max(this.shake, 0.16);
        this.audio.playThwip();
        this.hero.spawnBurst(this.anchor, '#f8fafc', 7, 9);
      }
    }

    // --- 3. Handle Swing Release (Momentum Preservation + Release Vault Boost) ---
    if (this.state === HeroState.SWING && (input.swingJustReleased || !input.swingHeld)) {
      this.releaseSwing(input.jumpJustPressed);
    }

    // --- 4. Handle Jump / Vault / Wall-Kick ---
    if (input.jumpJustPressed) {
      if (this.state === HeroState.SWING) {
        this.releaseSwing(true);
      } else if (this.state === HeroState.WALL) {
        this.state = HeroState.AIR;
        this.wallCooldown = 0.35;
        this.vel.x = this.wallNormal.x * 26 + _forward.x * 16;
        this.vel.z = this.wallNormal.z * 26 + _forward.z * 16;
        this.vel.y = 26;
        this.flipSpin = 0.02;
        this.audio.playReleaseBoost(0.65);
        this.hero.spawnBurst(this.pos, '#f1f5f9', 8, 9);
        this.bumpCombo(150, 'WALL KICK!');
      } else if (this.state === HeroState.GROUND || this.coyoteTimer > 0) {
        this.state = HeroState.AIR;
        this.coyoteTimer = 0;
        this.vel.y = 25;
        this.vel.addScaledVector(_forward, 10);
        this.flipSpin = 0.02;
        this.audio.playReleaseBoost(0.45);
      } else if (this.state === HeroState.AIR && this.vel.y < 14) {
        // Quick aerial trick flip & mini upward boost
        this.vel.y = Math.max(this.vel.y + 10, 12);
        this.vel.addScaledVector(_forward, 6);
        this.flipSpin = 0.02;
        this.audio.playReleaseBoost(0.35);
      }
    }

    // --- 5. State-Specific Physics Integration ---
    if (this.state === HeroState.SWING && this.anchor) {
      this.swingTime += dt;
      this.swingShootProgress = Math.min(1, this.swingShootProgress + dt * 11);

      // Gravity
      this.vel.y -= GRAVITY * dt;

      // Subtle aerodynamic forward pump during arc (rewards holding forward!)
      const pump = Math.max(0.25, input.moveY * 0.8 + 0.45);
      const flatSpeed = Math.hypot(this.vel.x, this.vel.z);
      if (flatSpeed > 1 && this.vel.y < 14) {
        this.vel.x += (this.vel.x / flatSpeed) * (13.5 * pump) * dt;
        this.vel.z += (this.vel.z / flatSpeed) * (13.5 * pump) * dt;
      } else {
        this.vel.addScaledVector(_forward, 14 * dt);
      }

      // Smooth carving sideways around avenues
      if (Math.abs(input.moveX) > 0.04) {
        this.vel.addScaledVector(_right, input.moveX * 22 * dt);
      }

      // Integrate velocity
      this.pos.addScaledVector(this.vel, dt);

      // Exact Pendulum Sphere Constraint
      _toAnchor.subVectors(this.pos, this.anchor);
      const dist = _toAnchor.length();
      if (dist > this.ropeLen && dist > 0.001) {
        const inv = 1 / dist;
        const rx = _toAnchor.x * inv;
        const ry = _toAnchor.y * inv;
        const rz = _toAnchor.z * inv;

        // Snap radially back onto pendulum sphere
        this.pos.x = this.anchor.x + rx * this.ropeLen;
        this.pos.y = this.anchor.y + ry * this.ropeLen;
        this.pos.z = this.anchor.z + rz * this.ropeLen;

        // Remove outward radial velocity -> converts fall into thrilling tangential arc!
        const vDotR = this.vel.x * rx + this.vel.y * ry + this.vel.z * rz;
        if (vDotR > 0) {
          this.vel.x -= vDotR * rx;
          this.vel.y -= vDotR * ry;
          this.vel.z -= vDotR * rz;
        }
      }

      // Street-skim auto-clearance arc (prevents dragging on asphalt and boosts speed!)
      if (this.pos.y < 4.5 && this.vel.y < 0) {
        const skimPower = Math.min(1, Math.abs(this.vel.y) / 22);
        this.pos.y = 4.5;
        this.vel.y = Math.max(2.5, Math.abs(this.vel.y) * 0.25);
        this.vel.multiplyScalar(1 + skimPower * 0.14);
        this.ropeLen = Math.max(MIN_ROPE_LEN, this.ropeLen - dt * 18);
        if (this.skimCooldown <= 0 && this.vel.length() > 24) {
          this.skimCooldown = 2.0;
          this.bumpCombo(220, 'STREET SKIM!');
          this.audio.playReleaseBoost(0.9);
          this.hero.spawnBurst(this.pos, '#fde68a', 10, 8);
          this.fovBoost = Math.max(this.fovBoost, 6);
        }
      }

      // Gentle upward arc if climbing high while still holding long past bottom of pendulum
      if (this.swingTime > 1.85 && this.vel.y > 4 && this.pos.y > this.anchor.y - 8) {
        this.releaseSwing(true);
      }
    } else if (this.state === HeroState.ZIP && this.zipTarget) {
      this.zipTimer -= dt;
      this.pos.addScaledVector(this.vel, dt);
      const dist = this.pos.distanceTo(this.zipTarget);
      if (this.zipTimer <= 0 || dist < 5.5) {
        // Vault smoothly out of zip!
        this.state = HeroState.AIR;
        this.zipTarget = null;
        this.vel.y = Math.max(this.vel.y, 17);
        this.flipSpin = 0.02;
        this.audio.playReleaseBoost(0.6);
      }
    } else if (this.state === HeroState.WALL) {
      // Dynamic Wall-Run upward/forward along skyscraper facade
      this.pos.y += Math.max(12, Math.abs(input.moveY) * 24) * dt;
      // Slide sideways along wall tangent with moveX
      const tx = -this.wallNormal.z;
      const tz = this.wallNormal.x;
      this.pos.x += tx * input.moveX * 14 * dt;
      this.pos.z += tz * input.moveX * 14 * dt;

      if (this.wallBuilding) {
        // Vault cleanly over rooftop edge when reaching the top!
        if (this.pos.y >= this.wallBuilding.height + 0.2) {
          this.pos.y = this.wallBuilding.height + 0.8;
          this.vel.set(-this.wallNormal.x * 16, 18, -this.wallNormal.z * 16);
          this.state = HeroState.AIR;
          this.wallBuilding = null;
          this.flipSpin = 0.02;
          this.audio.playReleaseBoost(0.55);
          this.bumpCombo(180, 'ROOFTOP VAULT!');
        } else if (input.moveY < -0.2) {
          // Push off backward
          this.state = HeroState.AIR;
          this.vel.set(this.wallNormal.x * 18, 12, this.wallNormal.z * 18);
          this.wallBuilding = null;
        }
      }
    } else if (this.state === HeroState.GROUND) {
      // Ground / Rooftop sprint
      const targetSpeed = 24;
      const moveLen = Math.hypot(input.moveX, input.moveY);
      if (moveLen > 0.08) {
        const nx = (_forward.x * input.moveY + _right.x * input.moveX) / Math.max(1, moveLen);
        const nz = (_forward.z * input.moveY + _right.z * input.moveX) / Math.max(1, moveLen);
        this.vel.x = THREE.MathUtils.damp(this.vel.x, nx * targetSpeed, 10, dt);
        this.vel.z = THREE.MathUtils.damp(this.vel.z, nz * targetSpeed, 10, dt);
      } else {
        this.vel.x = THREE.MathUtils.damp(this.vel.x, 0, 8, dt);
        this.vel.z = THREE.MathUtils.damp(this.vel.z, 0, 8, dt);
      }
      this.vel.y = 0;
      this.pos.addScaledVector(this.vel, dt);
    } else {
      // AIR freefall + dive steering
      this.vel.y -= GRAVITY * dt;
      // Air steering control
      this.vel.addScaledVector(_forward, input.moveY * 14 * dt);
      this.vel.addScaledVector(_right, input.moveX * 16 * dt);
      // Slight aerodynamic drag
      this.vel.multiplyScalar(Math.max(0.95, 1 - AIR_DRAG * dt * 60));
      this.pos.addScaledVector(this.vel, dt);
    }

    // Clamp max velocity
    const sp = this.vel.length();
    if (sp > MAX_SPEED) {
      this.vel.multiplyScalar(MAX_SPEED / sp);
    }

    // Somersault spin progression
    if (this.flipSpin > 0) {
      this.flipSpin += dt * 1.9;
      if (this.flipSpin >= 1) this.flipSpin = 0;
    }

    // --- 6. Collision Detection (Ground, Rooftops, Building Walls, Harbor Bounds) ---
    this.resolveCollisions();

    // --- 7. Golden Sky Ring Collection ---
    this.checkSkyRings();

    // --- 8. Speed Telemetry, Audio Wind, Particles & Hero Rig ---
    const currentSp = this.vel.length();
    const speedMph = Math.round(currentSp * 2.237);
    if (speedMph > this.maxSpeedMph) this.maxSpeedMph = speedMph;
    const speedRatio = THREE.MathUtils.clamp(currentSp / MAX_SPEED, 0, 1);

    this.audio.updateWind(speedRatio, this.state === HeroState.SWING);
    this.hero.spawnWindStreaks(this.pos, this.vel, speedRatio, dt);
    this.hero.updateParticles(dt);

    this.hero.root.position.copy(this.pos);
    this.hero.updatePose(
      dt,
      elapsed,
      this.state,
      this.vel.x,
      this.vel.y,
      this.vel.z,
      this.camYaw,
      this.anchor,
      this.flipSpin,
      this.wallNormal,
      this.groundY,
      this.swingArmSide,
    );
    this.hero.updateWebLines(
      elapsed,
      this.state === HeroState.SWING,
      this.swingShootProgress,
      this.anchor,
      this.swingArmSide,
      this.state === HeroState.ZIP,
      this.zipTarget,
    );
  }

  private releaseSwing(isVaultBoost: boolean): void {
    this.anchor = null;
    this.state = HeroState.AIR;

    const speed = this.vel.length();
    const upwardRatio = speed > 1 ? this.vel.y / speed : 0;

    if (isVaultBoost || (this.swingReleaseBonusReady && upwardRatio > 0.18 && speed > 22)) {
      this.vel.addScaledVector(_forward, isVaultBoost ? 10 : 7);
      this.vel.y = Math.max(this.vel.y + (isVaultBoost ? 11 : 6.5), isVaultBoost ? 18 : 11);
      this.flipSpin = 0.02;
      this.fovBoost = Math.max(this.fovBoost, 8);
      this.audio.playReleaseBoost(Math.min(1, speed / 45));
      if (speed > 36) {
        this.bumpCombo(140, isVaultBoost ? 'WEB LAUNCH!' : 'HIGH ARC!');
      } else {
        this.addPoints(80);
      }
    } else if (speed > 18) {
      this.audio.playReleaseBoost(0.35);
    }
    this.swingReleaseBonusReady = false;
  }

  private resolveCollisions(): void {
    this.city.queryBuildingsNear(this.pos.x, this.pos.z, 34, _nearbyBuildings);

    let supportY = 0;

    for (let i = 0; i < _nearbyBuildings.length; i++) {
      const b = _nearbyBuildings[i];
      const dx = this.pos.x - b.x;
      const dz = this.pos.z - b.z;
      const insideX = Math.abs(dx) < b.halfW + HERO_RADIUS;
      const insideZ = Math.abs(dz) < b.halfD + HERO_RADIUS;

      if (!insideX || !insideZ) continue;

      // Landing on top of a building rooftop
      if (this.pos.y >= b.height - 2.6 && this.vel.y <= 4) {
        if (b.height > supportY) supportY = b.height;
        continue;
      }

      // Side wall penetration resolution
      if (this.pos.y < b.height - 0.6) {
        const penX = b.halfW + HERO_RADIUS - Math.abs(dx);
        const penZ = b.halfD + HERO_RADIUS - Math.abs(dz);
        let nx = 0;
        let nz = 0;

        if (penX < penZ) {
          nx = dx >= 0 ? 1 : -1;
          this.pos.x = b.x + nx * (b.halfW + HERO_RADIUS);
          this.vel.x = Math.max(0, this.vel.x * nx) * nx;
        } else {
          nz = dz >= 0 ? 1 : -1;
          this.pos.z = b.z + nz * (b.halfD + HERO_RADIUS);
          this.vel.z = Math.max(0, this.vel.z * nz) * nz;
        }

        // Smooth automatic wall-run when hitting building face mid-flight!
        if (
          this.state !== HeroState.SWING &&
          this.state !== HeroState.ZIP &&
          this.wallCooldown <= 0 &&
          this.pos.y > 4 &&
          this.vel.y > -28
        ) {
          this.state = HeroState.WALL;
          this.wallNormal.set(nx, 0, nz);
          this.wallBuilding = b;
          this.flipSpin = 0;
          this.shake = Math.max(this.shake, 0.12);
          this.audio.playImpact(0.4);
        }
      }
    }

    this.groundY = supportY;

    // Street / Rooftop landing
    if (this.pos.y <= supportY + 0.05) {
      if (this.state !== HeroState.GROUND && this.vel.y < -12) {
        this.audio.playImpact(Math.min(1, Math.abs(this.vel.y) / 36));
        this.shake = Math.max(this.shake, Math.min(0.32, Math.abs(this.vel.y) / 70));
        this.hero.spawnBurst(this.pos, '#cbd5e1', 7, 7);
      }
      this.pos.y = supportY;
      this.vel.y = 0;
      if (this.state !== HeroState.SWING && this.state !== HeroState.ZIP) {
        this.state = HeroState.GROUND;
        this.coyoteTimer = 0.18;
        this.flipSpin = 0;
      }
    } else if (this.state === HeroState.GROUND && this.pos.y > supportY + 1.2) {
      // Ran off rooftop ledge!
      this.state = HeroState.AIR;
      this.coyoteTimer = 0.18;
    }

    // Soft Harbor Perimeter Recovery (auto-zip back toward city skyline!)
    const maxBound = CITY_HALF_EXTENT + 55;
    if (Math.abs(this.pos.x) > maxBound || Math.abs(this.pos.z) > maxBound) {
      const toCenter = _tmp.set(-this.pos.x, 0, -this.pos.z).normalize();
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, -maxBound, maxBound);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, -maxBound, maxBound);
      this.vel.x = toCenter.x * 38;
      this.vel.z = toCenter.z * 38;
      this.vel.y = Math.max(this.vel.y, 24);
      this.camYaw = Math.atan2(-toCenter.x, -toCenter.z);
      this.anchor = null;
      this.state = HeroState.AIR;
      this.flipSpin = 0.02;
      this.audio.playZip();
      this.events.onCallout('TURNED BACK!');
    }

    // Prevent camera from dipping below city street height during extreme low swing
    if (this.pos.y < HERO_HEIGHT * 0.25 - 0.5) {
      this.pos.y = 0;
    }
  }

  private checkSkyRings(): void {
    const px = this.pos.x;
    const py = this.pos.y + 0.9;
    const pz = this.pos.z;

    for (let i = 0; i < this.city.skyRings.length; i++) {
      const r = this.city.skyRings[i];
      if (r.collected) continue;
      const d = Math.hypot(px - r.x, py - r.y, pz - r.z);
      if (d <= r.radius + 1.8) {
        r.collected = true;
        r.respawnTimer = 18;
        this.ringsCollected++;
        this.zipCharges = Math.min(2, this.zipCharges + 1);
        // Exciting speed kick through every ring!
        const sp = Math.max(this.vel.length() * 1.12, 34);
        if (this.vel.length() > 1) {
          this.vel.normalize().multiplyScalar(Math.min(MAX_SPEED, sp));
        } else {
          this.vel.set(-Math.sin(this.camYaw) * 34, 8, -Math.cos(this.camYaw) * 34);
        }
        this.fovBoost = Math.max(this.fovBoost, 11);
        this.shake = Math.max(this.shake, 0.22);
        this.hitstop = 0.032;
        this.hero.spawnBurst(_tmp.set(r.x, r.y, r.z), '#ffd166', 18, 16);
        this.audio.playRingCollect(this.combo);
        const pts = 500;
        this.bumpCombo(pts, this.combo >= 4 ? `RING ×${this.combo}!` : 'RING +500');
        this.events.onRingCollected(pts, this.combo);
      }
    }
  }
}
