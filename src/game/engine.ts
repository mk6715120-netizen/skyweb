import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BestScores,
  CITY_CONFIG,
  GameMode,
  GamePhase,
  HudSnapshot,
  InputState,
  TimeOfDay,
} from './types';
import { createCityTextures, CityTextureBundle } from './textures';
import { createCityWorld, CityWorld } from './city';
import { createHeroVisuals, HeroVisuals } from './hero';
import { SwingSimulation } from './physics';
import { GameAudio } from './audio';

const STORAGE_KEY = 'skyweb_best_scores_v1';

function loadBestScores(): BestScores {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { free: 0, trial: 0 };
    const parsed = JSON.parse(raw) as Partial<BestScores>;
    return {
      free: typeof parsed.free === 'number' ? parsed.free : 0,
      trial: typeof parsed.trial === 'number' ? parsed.trial : 0,
    };
  } catch {
    return { free: 0, trial: 0 };
  }
}

function saveBestScores(scores: BestScores): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
  } catch {
    // Ignore storage quota errors
  }
}

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

// Reusable scratch math objects (zero GC per frame)
const _camDesired = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _reticleProj = new THREE.Vector3();

export class SkywebEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;

  private textures: CityTextureBundle;
  private city: CityWorld;
  private hero: HeroVisuals;
  private audio: GameAudio;
  private sim: SwingSimulation;

  private phase: GamePhase = GamePhase.TITLE;
  private mode: GameMode = GameMode.FREE_SWING;
  private timeOfDay: TimeOfDay = TimeOfDay.GOLDEN;
  private bestScores: BestScores = loadBestScores();
  private timeRemaining: number = CITY_CONFIG.TRIAL_DURATION;

  private calloutText: string | null = null;
  private calloutId = 0;
  private calloutTimer = 0;

  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private elapsed = 0;
  private hudEmitAccum = 0;

  // Input state
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSwingHeld = false;
  private touchSwingJustPressed = false;
  private touchSwingJustReleased = false;
  private touchJumpJustPressed = false;
  private touchZipJustPressed = false;
  private pendingLookX = 0;
  private pendingLookY = 0;
  private mouseSwingHeld = false;
  private mouseSwingJustPressed = false;
  private mouseSwingJustReleased = false;
  private keySwingJustPressed = false;
  private keySwingJustReleased = false;
  private keyJumpJustPressed = false;
  private keyZipJustPressed = false;

  // Camera drag tracking
  private dragPointerId: number | null = null;
  private lastDragX = 0;
  private lastDragY = 0;
  private dragDistance = 0;

  private currentFov = 68;
  private camPos = new THREE.Vector3(0, 74, 48);
  private camTarget = new THREE.Vector3(0, 62, 0);

  constructor(container: HTMLElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    // Scene & Fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#e6a979');
    this.scene.fog = new THREE.FogExp2('#d99e77', 0.00092);

    // Studio RoomEnvironment reflection map on every device for crisp glass & steel speculars
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Camera
    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(this.currentFov, aspect, 0.5, 3200);

    // Balanced 3-Point Warm/Cool Outdoor Rig
    this.keyLight = new THREE.DirectionalLight('#ffd8a8', 2.45);
    this.keyLight.position.set(-180, 140, -210);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 20;
    this.keyLight.shadow.camera.far = 550;
    const d = 110;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.04;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.hemiLight = new THREE.HemisphereLight('#9ac4ed', '#6e5849', 1.15);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight('#8ec5fc', 0.78);
    this.rimLight.position.set(140, 80, 160);
    this.scene.add(this.rimLight);

    // Procedural Textures, Massive City, Hero, Audio, Physics
    this.textures = createCityTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.city = createCityWorld(this.textures);
    this.scene.add(this.city.group);

    this.hero = createHeroVisuals(this.scene, this.textures.softGlow);
    this.audio = new GameAudio();

    this.sim = new SwingSimulation(this.city, this.hero, this.audio, {
      onCallout: (text) => {
        this.calloutText = text;
        this.calloutId++;
        this.calloutTimer = 1.15;
      },
      onRingCollected: () => {
        this.persistBest();
      },
      onScoreAdded: () => {
        this.persistBest();
      },
    });

    this.applyLightingMode(this.timeOfDay);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.emitHud();
    this.lastTimestamp = performance.now();
    this.tick(this.lastTimestamp);
  }

  private persistBest(): void {
    let changed = false;
    if (this.mode === GameMode.FREE_SWING && this.sim.score > this.bestScores.free) {
      this.bestScores.free = this.sim.score;
      changed = true;
    } else if (this.mode === GameMode.TIME_TRIAL && this.sim.score > this.bestScores.trial) {
      this.bestScores.trial = this.sim.score;
      changed = true;
    }
    if (changed) saveBestScores(this.bestScores);
  }

  private applyLightingMode(mode: TimeOfDay): void {
    this.timeOfDay = mode;
    this.city.setTimeOfDay(mode);

    if (mode === TimeOfDay.GOLDEN) {
      this.scene.background = new THREE.Color('#df9f74');
      this.scene.fog = new THREE.FogExp2('#d99e77', 0.0009);
      this.keyLight.color.set('#ffd299');
      this.keyLight.intensity = 2.55;
      this.keyLight.position.set(-180, 120, -220);
      this.hemiLight.color.set('#96bce3');
      this.hemiLight.groundColor.set('#6e5344');
      this.hemiLight.intensity = 1.15;
      this.rimLight.color.set('#90c2f7');
      this.rimLight.intensity = 0.8;
      this.renderer.toneMappingExposure = 1.08;
    } else if (mode === TimeOfDay.DAY) {
      this.scene.background = new THREE.Color('#a4d2f2');
      this.scene.fog = new THREE.FogExp2('#bdddf2', 0.00072);
      this.keyLight.color.set('#fff5df');
      this.keyLight.intensity = 2.7;
      this.keyLight.position.set(140, 240, -160);
      this.hemiLight.color.set('#bfe2ff');
      this.hemiLight.groundColor.set('#6e7780');
      this.hemiLight.intensity = 1.25;
      this.rimLight.color.set('#e0f2fe');
      this.rimLight.intensity = 0.55;
      this.renderer.toneMappingExposure = 1.02;
    } else {
      this.scene.background = new THREE.Color('#13213d');
      this.scene.fog = new THREE.FogExp2('#152442', 0.00105);
      this.keyLight.color.set('#a9c7f5');
      this.keyLight.intensity = 1.25;
      this.keyLight.position.set(-120, 160, -200);
      this.hemiLight.color.set('#3f5d96');
      this.hemiLight.groundColor.set('#1e1d2b');
      this.hemiLight.intensity = 0.88;
      this.rimLight.color.set('#f5a673');
      this.rimLight.intensity = 0.6;
      this.renderer.toneMappingExposure = 1.15;
    }
  }

  // --- Public Controls Called by React UI ---
  public startGame(mode?: GameMode): void {
    this.audio.unlock();
    if (mode) this.mode = mode;
    this.timeRemaining = CITY_CONFIG.TRIAL_DURATION;
    this.phase = GamePhase.PLAYING;
    this.sim.startRun();
    this.camPos.set(0, 68, 34);
    this.camTarget.set(0, 62, 0);
    this.emitHud();
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === GamePhase.PLAYING) {
      this.phase = GamePhase.PAUSED;
      this.audio.updateWind(0, false);
      this.clearInputs();
    } else if (this.phase === GamePhase.PAUSED) {
      this.phase = GamePhase.PLAYING;
      this.lastTimestamp = performance.now();
    }
    this.emitHud();
  }

  public goToTitle(): void {
    this.phase = GamePhase.TITLE;
    this.audio.updateWind(0, false);
    this.clearInputs();
    this.sim.reset(true);
    this.emitHud();
  }

  public cycleTimeOfDay(): void {
    const order = [TimeOfDay.GOLDEN, TimeOfDay.DAY, TimeOfDay.NIGHT];
    const next = order[(order.indexOf(this.timeOfDay) + 1) % order.length];
    this.applyLightingMode(next);
    this.emitHud();
  }

  public setTimeOfDay(mode: TimeOfDay): void {
    this.applyLightingMode(mode);
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.toggleMute();
    this.emitHud();
  }

  public toggleCameraAssist(): void {
    this.sim.cameraAssist = !this.sim.cameraAssist;
    this.emitHud();
  }

  // Mobile Touch Input Bridges
  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
  }

  public setTouchSwing(held: boolean): void {
    this.audio.unlock();
    if (held && !this.touchSwingHeld) this.touchSwingJustPressed = true;
    if (!held && this.touchSwingHeld) this.touchSwingJustReleased = true;
    this.touchSwingHeld = held;
  }

  public triggerTouchJump(): void {
    this.audio.unlock();
    this.touchJumpJustPressed = true;
  }

  public triggerTouchZip(): void {
    this.audio.unlock();
    this.touchZipJustPressed = true;
  }

  public addLookDelta(dxPx: number, dyPx: number): void {
    this.pendingLookX += dxPx * 0.0052;
    this.pendingLookY += dyPx * 0.004;
  }

  private clearInputs(): void {
    this.keys.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchSwingHeld = false;
    this.mouseSwingHeld = false;
    this.dragPointerId = null;
  }

  // --- Event Listeners ---
  private handleResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    this.audio.unlock();

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.phase === GamePhase.PLAYING || this.phase === GamePhase.PAUSED) {
        this.togglePause();
      }
      return;
    }
    if (e.code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (this.phase === GamePhase.TITLE && (e.code === 'Enter' || e.code === 'Space')) {
      this.startGame();
      return;
    }

    if (!e.repeat) {
      if (e.code === 'Space') {
        this.keySwingJustPressed = true;
      }
      if (e.code === 'KeyF') {
        this.keyJumpJustPressed = true;
      }
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE') {
        this.keyZipJustPressed = true;
      }
    }
    this.keys.add(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space' && this.keys.has('Space')) {
      this.keySwingJustReleased = true;
    }
    this.keys.delete(e.code);
  };

  private handleBlur = () => {
    this.clearInputs();
  };

  private handlePointerDown = (e: PointerEvent) => {
    if (this.phase !== GamePhase.PLAYING) return;
    this.audio.unlock();
    if (e.button === 2) {
      this.keyZipJustPressed = true;
      return;
    }
    this.dragPointerId = e.pointerId;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
    this.dragDistance = 0;

    // On mouse (non-touch), left-click press can also swing immediately!
    if (e.pointerType === 'mouse' && e.button === 0) {
      this.mouseSwingHeld = true;
      this.mouseSwingJustPressed = true;
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (this.phase !== GamePhase.PLAYING) return;
    if (this.dragPointerId !== e.pointerId) return;
    const dx = e.clientX - this.lastDragX;
    const dy = e.clientY - this.lastDragY;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
    this.dragDistance += Math.hypot(dx, dy);
    this.pendingLookX += dx * (e.pointerType === 'touch' ? 0.0058 : 0.0038);
    this.pendingLookY += dy * (e.pointerType === 'touch' ? 0.0044 : 0.0032);
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (this.dragPointerId === e.pointerId) {
      this.dragPointerId = null;
    }
    if (e.pointerType === 'mouse' && this.mouseSwingHeld) {
      this.mouseSwingHeld = false;
      this.mouseSwingJustReleased = true;
    }
    void this.dragDistance;
  };

  private handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    dom.addEventListener('contextmenu', this.handleContextMenu);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
  }

  private collectInput(): InputState {
    let moveX = this.touchMoveX;
    let moveY = this.touchMoveY;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY -= 1;
    moveX = THREE.MathUtils.clamp(moveX, -1, 1);
    moveY = THREE.MathUtils.clamp(moveY, -1, 1);

    const input: InputState = {
      moveX,
      moveY,
      lookDeltaX: this.pendingLookX,
      lookDeltaY: this.pendingLookY,
      swingHeld: this.keys.has('Space') || this.touchSwingHeld || this.mouseSwingHeld,
      swingJustPressed:
        this.keySwingJustPressed || this.touchSwingJustPressed || this.mouseSwingJustPressed,
      swingJustReleased:
        this.keySwingJustReleased || this.touchSwingJustReleased || this.mouseSwingJustReleased,
      jumpJustPressed: this.keyJumpJustPressed || this.touchJumpJustPressed,
      zipJustPressed: this.keyZipJustPressed || this.touchZipJustPressed,
    };

    // Consume edge triggers & accumulated look deltas
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.keySwingJustPressed = false;
    this.keySwingJustReleased = false;
    this.touchSwingJustPressed = false;
    this.touchSwingJustReleased = false;
    this.mouseSwingJustPressed = false;
    this.mouseSwingJustReleased = false;
    this.keyJumpJustPressed = false;
    this.touchJumpJustPressed = false;
    this.keyZipJustPressed = false;
    this.touchZipJustPressed = false;

    return input;
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (now: number) => {
    if (this.disposed) return;
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.phase !== GamePhase.PAUSED) {
      this.elapsed += dt;
      this.city.update(dt, this.elapsed);

      if (this.phase === GamePhase.TITLE) {
        // Breathtaking sweeping live-city aerial orbit on Title Screen!
        this.updateTitleCamera();
      } else if (this.phase === GamePhase.PLAYING) {
        const input = this.collectInput();
        this.sim.step(dt, this.elapsed, input);

        // Time trial countdown
        if (this.mode === GameMode.TIME_TRIAL) {
          this.timeRemaining = Math.max(0, this.timeRemaining - dt);
          if (this.timeRemaining <= 0) {
            this.phase = GamePhase.FINISHED;
            this.audio.updateWind(0, false);
            this.persistBest();
            this.emitHud();
          }
        }

        if (this.calloutTimer > 0) {
          this.calloutTimer -= dt;
          if (this.calloutTimer <= 0) this.calloutText = null;
        }

        this.updateGameplayCamera(dt);
      } else {
        this.updateGameplayCamera(dt);
      }
    }

    // Keep shadow map frustum centered near player for razor-sharp shadows anywhere in the huge city
    if (!this.isSoftwareGl) {
      this.keyLight.target.position.set(this.sim.pos.x, 0, this.sim.pos.z);
      this.keyLight.position.set(
        this.sim.pos.x - 110,
        140,
        this.sim.pos.z - 140,
      );
    }

    this.renderer.render(this.scene, this.camera);

    // Throttled HUD updates to React (~22Hz keeps React zero-overhead while gauges stay buttery!)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.045) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private updateTitleCamera(): void {
    // Showcase the hero soaring majestically down the wide central avenue skyline
    const t = this.elapsed * 0.28;
    const hx = Math.sin(t * 0.65) * 4.5;
    const hy = 96 + Math.sin(t * 1.1) * 5;
    const hz = 12 - Math.cos(t * 0.45) * 18;
    this.hero.root.position.set(hx, hy, hz);
    this.hero.updatePose(
      0.016,
      this.elapsed,
      this.sim.state,
      Math.cos(t * 0.65) * 3,
      Math.cos(t * 1.1) * 2,
      -20,
      0,
      null,
      0,
      this.sim.wallNormal,
      0,
      'right',
    );

    // Stay centered inside the open 26m boulevard looking ahead across the golden canyon & Central Park
    this.camera.position.set(
      hx * 0.65 + Math.sin(t * 0.4) * 4.2,
      hy + 6.5 + Math.sin(t * 0.8) * 1.8,
      hz + 17.5,
    );
    this.camera.lookAt(hx * 0.3, hy + 1.5, hz - 52);
    if (Math.abs(this.camera.fov - 64) > 0.1) {
      this.camera.fov = 64;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateGameplayCamera(dt: number): void {
    const speed = this.sim.vel.length();
    const speedRatio = THREE.MathUtils.clamp(speed / 65, 0, 1);

    // Dynamic FOV widens thrillingly at high swing speed!
    const targetFov = 66 + speedRatio * 18 + this.sim.fovBoost;
    this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, 7, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const camDist = 11.5 + speedRatio * 4.2;
    const cosP = Math.cos(this.sim.camPitch);
    const sinP = Math.sin(this.sim.camPitch);

    _camDesired.set(
      this.sim.pos.x + Math.sin(this.sim.camYaw) * cosP * camDist,
      Math.max(2.6, this.sim.pos.y + 3.2 + sinP * camDist),
      this.sim.pos.z + Math.cos(this.sim.camYaw) * cosP * camDist,
    );

    // Gentle camera chase damping
    const lag = 1 - Math.exp(-10.5 * dt);
    this.camPos.lerp(_camDesired, lag);

    // Keep look target ahead of hero along velocity / camera direction
    _camLook.set(
      this.sim.pos.x - Math.sin(this.sim.camYaw) * 14 + this.sim.vel.x * 0.14,
      this.sim.pos.y + 2.1 + this.sim.vel.y * 0.05,
      this.sim.pos.z - Math.cos(this.sim.camYaw) * 14 + this.sim.vel.z * 0.14,
    );
    this.camTarget.lerp(_camLook, 1 - Math.exp(-14 * dt));

    // Decaying micro screen shake
    const s = this.sim.shake * this.sim.shake * 1.1;
    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * s,
      this.camPos.y + (Math.random() - 0.5) * s,
      this.camPos.z + (Math.random() - 0.5) * s,
    );
    this.camera.lookAt(this.camTarget);
  }

  private emitHud(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    let reticle = { visible: false, locked: false, x: w * 0.5, y: h * 0.4, distance: 0 };
    if (this.phase === GamePhase.PLAYING && this.sim.previewAnchor) {
      const a = this.sim.previewAnchor;
      _reticleProj.set(a.x, a.y, a.z).project(this.camera);
      if (_reticleProj.z > -1 && _reticleProj.z < 1) {
        const sx = (_reticleProj.x * 0.5 + 0.5) * w;
        const sy = (-_reticleProj.y * 0.5 + 0.5) * h;
        if (sx >= 24 && sx <= w - 24 && sy >= 24 && sy <= h - 24) {
          reticle = {
            visible: true,
            locked: a.buildingId !== -1,
            x: sx,
            y: sy,
            distance: Math.round(a.dist),
          };
        }
      }
    }

    this.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      timeOfDay: this.timeOfDay,
      heroState: this.sim.state,
      score: this.sim.score,
      bestFreeScore: this.bestScores.free,
      bestTrialScore: this.bestScores.trial,
      combo: this.sim.combo,
      comboTimer: this.sim.comboTimer / 5.5,
      speedMph: Math.round(this.sim.vel.length() * 2.237),
      maxSpeedMph: this.sim.maxSpeedMph,
      altitudeM: Math.max(0, Math.round(this.sim.pos.y)),
      ringsCollected: this.sim.ringsCollected,
      timeRemaining: Math.ceil(this.timeRemaining),
      zipCharges: this.sim.zipCharges,
      zipRechargeProgress: this.sim.zipRecharge,
      callouts: this.calloutText,
      calloutId: this.calloutId,
      muted: this.audio.isMuted(),
      cameraAssist: this.sim.cameraAssist,
      reticle,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    dom.removeEventListener('contextmenu', this.handleContextMenu);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);

    this.hero.dispose();
    this.city.dispose();
    this.textures.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (dom.parentNode) dom.parentNode.removeChild(dom);
  }
}
