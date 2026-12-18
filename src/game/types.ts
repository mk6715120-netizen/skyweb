export enum GamePhase {
  TITLE = 'title',
  PLAYING = 'playing',
  PAUSED = 'paused',
  FINISHED = 'finished',
}

export enum GameMode {
  FREE_SWING = 'free',
  TIME_TRIAL = 'trial',
}

export enum TimeOfDay {
  GOLDEN = 'golden',
  DAY = 'day',
  NIGHT = 'night',
}

export enum HeroState {
  GROUND = 'ground',
  AIR = 'air',
  SWING = 'swing',
  ZIP = 'zip',
  WALL = 'wall',
}

export interface BuildingAABB {
  id: number;
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  height: number;
  style: number; // 0..3 facade family
  isLandmark?: boolean;
}

export interface SkyRingData {
  id: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  radius: number;
  collected: boolean;
  respawnTimer: number;
}

export interface ReticleState {
  visible: boolean;
  locked: boolean;
  x: number; // screen px
  y: number; // screen px
  distance: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  timeOfDay: TimeOfDay;
  heroState: HeroState;
  score: number;
  bestFreeScore: number;
  bestTrialScore: number;
  combo: number;
  comboTimer: number; // 0..1
  speedMph: number;
  maxSpeedMph: number;
  altitudeM: number;
  ringsCollected: number;
  timeRemaining: number;
  zipCharges: number; // 0..2
  zipRechargeProgress: number; // 0..1
  callouts: string | null;
  calloutId: number;
  muted: boolean;
  cameraAssist: boolean;
  reticle: ReticleState;
}

export interface InputState {
  moveX: number; // -1..1 (strafe / steer)
  moveY: number; // -1..1 (+1 forward)
  lookDeltaX: number; // accumulated radians
  lookDeltaY: number; // accumulated radians
  swingHeld: boolean;
  swingJustPressed: boolean;
  swingJustReleased: boolean;
  jumpJustPressed: boolean;
  zipJustPressed: boolean;
}

export interface AnchorPoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  dist: number;
  score: number;
  buildingId: number;
}

export interface BestScores {
  free: number;
  trial: number;
}

export const CITY_CONFIG = {
  GRID_SIZE: 16, // 16x16 blocks = huge metropolis (~1,280m x 1,280m playable island)
  BLOCK_SIZE: 54,
  ROAD_WIDTH: 26,
  SIDEWALK_HEIGHT: 0.35,
  SIDEWALK_MARGIN: 4.5,
  ISLAND_PADDING: 32,
  WATER_LEVEL: -2.5,
  RING_COUNT: 34,
  TRIAL_DURATION: 90,
} as const;

export const CELL_PITCH = CITY_CONFIG.BLOCK_SIZE + CITY_CONFIG.ROAD_WIDTH; // 80m
export const CITY_HALF_EXTENT = (CITY_CONFIG.GRID_SIZE * CELL_PITCH) / 2; // 640m -> 1,280m wide!
