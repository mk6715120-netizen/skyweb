import * as THREE from 'three';
import {
  BuildingAABB,
  CELL_PITCH,
  CITY_CONFIG,
  CITY_HALF_EXTENT,
  SkyRingData,
  TimeOfDay,
} from './types';
import { CityTextureBundle } from './textures';

interface CarAgent {
  axis: 'x' | 'z';
  lanePos: number; // fixed cross coordinate
  pos: number; // moving coordinate
  dir: 1 | -1;
  speed: number;
  colorIndex: number;
}

export interface CityWorld {
  group: THREE.Group;
  buildings: BuildingAABB[];
  queryBuildingsNear: (x: number, z: number, radius: number, out: BuildingAABB[]) => void;
  facadeMaterials: THREE.MeshStandardMaterial[];
  skyRings: SkyRingData[];
  ringMeshes: THREE.Mesh[];
  waterMesh: THREE.Mesh;
  skyMesh: THREE.Mesh;
  update: (dt: number, elapsed: number) => void;
  setTimeOfDay: (mode: TimeOfDay) => void;
  respawnRing: (ring: SkyRingData) => void;
  dispose: () => void;
}

function makeSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Reusable scratch objects to keep update() zero-GC
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export function createCityWorld(textures: CityTextureBundle): CityWorld {
  const group = new THREE.Group();
  const rand = makeSeededRandom(20261218);

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // --- 1. Sky Dome Shader (Golden Hour / Day / Night) ---
  const skyUniforms = {
    uTopColor: { value: new THREE.Color('#274775') },
    uMidColor: { value: new THREE.Color('#b6786b') },
    uHorizonColor: { value: new THREE.Color('#f7b57c') },
    uSunColor: { value: new THREE.Color('#ffe8be') },
    uSunDir: { value: new THREE.Vector3(-0.62, 0.24, -0.75).normalize() },
  };
  const skyGeo = track(new THREE.SphereGeometry(2400, 32, 20));
  const skyMat = track(
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
          col = mix(col, uTopColor, smoothstep(0.18, 0.85, h));
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 12.0) * 0.45;
          float disc = smoothstep(0.9975, 0.9992, sunDot) * 1.4;
          col += uSunColor * (halo + disc);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -10;
  group.add(skyMesh);

  // --- 2. Surrounding Harbor Water + Distant Shoreline Horizon Ring ---
  const waterGeo = track(new THREE.PlaneGeometry(4600, 4600, 1, 1));
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = track(
    new THREE.MeshStandardMaterial({
      color: '#1b4965',
      roughness: 0.14,
      metalness: 0.68,
    }),
  );
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = CITY_CONFIG.WATER_LEVEL;
  group.add(waterMesh);

  // Island foundation slab (seawall)
  const islandSize = CITY_HALF_EXTENT * 2 + CITY_CONFIG.ISLAND_PADDING * 2;
  const seawallGeo = track(new THREE.BoxGeometry(islandSize, 4.0, islandSize));
  const seawallMat = track(
    new THREE.MeshStandardMaterial({ color: '#4c525c', roughness: 0.88, metalness: 0.05 }),
  );
  const seawall = new THREE.Mesh(seawallGeo, seawallMat);
  seawall.position.y = -2.02;
  seawall.receiveShadow = true;
  group.add(seawall);

  // Road grid surface sitting cleanly flush at y = 0
  const gridSpan = CITY_CONFIG.GRID_SIZE * CELL_PITCH;
  const roadGeo = track(new THREE.PlaneGeometry(gridSpan, gridSpan));
  roadGeo.rotateX(-Math.PI / 2);
  const roadMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.roadTile,
      roughness: 0.82,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const roadPlane = new THREE.Mesh(roadGeo, roadMat);
  roadPlane.position.y = 0.0;
  roadPlane.receiveShadow = true;
  group.add(roadPlane);

  // --- 3. Facade PBR Materials (4 Architectural Families) ---
  const facadeMaterials = textures.facades.map((set, idx) =>
    track(
      new THREE.MeshStandardMaterial({
        map: set.map,
        roughnessMap: set.roughnessMap,
        emissiveMap: set.emissiveMap,
        emissive: new THREE.Color('#ffdfb0'),
        emissiveIntensity: idx === 0 || idx === 3 ? 0.32 : 0.25,
        roughness: idx === 0 || idx === 3 ? 0.55 : 0.92,
        metalness: idx === 0 || idx === 3 ? 0.58 : 0.1,
      }),
    ),
  );
  const roofMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.rooftopTile,
      roughness: 0.88,
      metalness: 0.08,
    }),
  );
  const sidewalkMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.sidewalkTile,
      roughness: 0.86,
      metalness: 0.04,
    }),
  );
  const grassMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.parkGrass,
      roughness: 0.92,
      metalness: 0.0,
    }),
  );
  const accentMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: '#5b6675',
      roughness: 0.28,
      metalness: 0.85,
    }),
  );
  const waterTowerWoodMat = track(
    new THREE.MeshStandardMaterial({
      color: '#7c5c43',
      roughness: 0.86,
      metalness: 0.02,
    }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({
      color: '#ff4242',
      emissive: '#ff2a2a',
      emissiveIntensity: 1.5,
      roughness: 0.3,
    }),
  );

  // --- 4. Generate 16x16 Metropolis Layout + Spatial Grid ---
  const buildings: BuildingAABB[] = [];
  const gridCells = new Map<string, BuildingAABB[]>();
  const GRID_BUCKET = 80;
  const insertBuilding = (b: BuildingAABB) => {
    buildings.push(b);
    const minGX = Math.floor((b.x - b.halfW) / GRID_BUCKET);
    const maxGX = Math.floor((b.x + b.halfW) / GRID_BUCKET);
    const minGZ = Math.floor((b.z - b.halfD) / GRID_BUCKET);
    const maxGZ = Math.floor((b.z + b.halfD) / GRID_BUCKET);
    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gz = minGZ; gz <= maxGZ; gz++) {
        const key = `${gx},${gz}`;
        let bucket = gridCells.get(key);
        if (!bucket) {
          bucket = [];
          gridCells.set(key, bucket);
        }
        bucket.push(b);
      }
    }
  };

  const queryVisited = new Set<number>();
  const queryBuildingsNear = (x: number, z: number, radius: number, out: BuildingAABB[]) => {
    out.length = 0;
    queryVisited.clear();
    const minGX = Math.floor((x - radius) / GRID_BUCKET);
    const maxGX = Math.floor((x + radius) / GRID_BUCKET);
    const minGZ = Math.floor((z - radius) / GRID_BUCKET);
    const maxGZ = Math.floor((z + radius) / GRID_BUCKET);
    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gz = minGZ; gz <= maxGZ; gz++) {
        const bucket = gridCells.get(`${gx},${gz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (!queryVisited.has(b.id)) {
            queryVisited.add(b.id);
            out.push(b);
          }
        }
      }
    }
  };

  // Lists for instancing
  const buildingMatrices: THREE.Matrix4[][] = [[], [], [], []];
  const buildingColors: THREE.Color[][] = [[], [], [], []];
  const roofCapMatrices: THREE.Matrix4[] = [];
  const sidewalkMatrices: THREE.Matrix4[] = [];
  const waterTowerMatrices: THREE.Matrix4[] = [];
  const acUnitMatrices: THREE.Matrix4[] = [];
  const spireMatrices: THREE.Matrix4[] = [];
  const beaconMatrices: THREE.Matrix4[] = [];
  const treeTrunkMatrices: THREE.Matrix4[] = [];
  const treeCanopyMatrices: THREE.Matrix4[] = [];
  const treeCanopyColors: THREE.Color[] = [];
  const poleMatrices: THREE.Matrix4[] = [];
  const lampHeadMatrices: THREE.Matrix4[] = [];

  const tintsByStyle = [
    ['#d5e6f2', '#c3dae8', '#ddeaf2', '#b3cedf'],
    ['#e8dfd1', '#dfd3c3', '#f0e9dd', '#d4c6b4'],
    ['#d9b7a6', '#cca593', '#e0c6b8', '#bfa08f'],
    ['#adb8c7', '#9aa8ba', '#bcc7d6', '#8d9bb0'],
  ];

  let nextId = 1;
  const halfG = CITY_CONFIG.GRID_SIZE / 2;

  for (let bx = 0; bx < CITY_CONFIG.GRID_SIZE; bx++) {
    for (let bz = 0; bz < CITY_CONFIG.GRID_SIZE; bz++) {
      const cx = (bx - halfG + 0.5) * CELL_PITCH;
      const cz = (bz - halfG + 0.5) * CELL_PITCH;

      // Central Park Reserve: 2x3 open lush green block near center-north
      const isPark = bx >= 7 && bx <= 8 && bz >= 4 && bz <= 6;
      // Landmark Midtown Spire block right at (7, 8) & Financial Obelisk at (10, 11)
      const isMainSpire = bx === 7 && bz === 8;
      const isObelisk = bx === 10 && bz === 11;

      if (isPark) {
        // Park lawn slab raised slightly over road
        const parkSlab = new THREE.Mesh(
          track(new THREE.BoxGeometry(CITY_CONFIG.BLOCK_SIZE, 0.4, CITY_CONFIG.BLOCK_SIZE)),
          grassMat,
        );
        parkSlab.position.set(cx, 0.2, cz);
        parkSlab.receiveShadow = true;
        group.add(parkSlab);

        // Central pond in middle park block
        if (bz === 5) {
          const pond = new THREE.Mesh(
            track(new THREE.CircleGeometry(bx === 7 ? 16 : 14, 24)),
            waterMat,
          );
          pond.rotation.x = -Math.PI / 2;
          pond.position.set(cx + (bx === 7 ? 6 : -6), 0.44, cz);
          group.add(pond);
        }

        // Instanced park trees around perimeter and paths
        for (let t = 0; t < 18; t++) {
          const tx = cx + (rand() - 0.5) * (CITY_CONFIG.BLOCK_SIZE - 8);
          const tz = cz + (rand() - 0.5) * (CITY_CONFIG.BLOCK_SIZE - 8);
          if (bz === 5 && Math.hypot(tx - cx, tz - cz) < 16) continue;
          const s = 0.85 + rand() * 0.45;
          _dummy.position.set(tx, 0.4 + 2.4 * s, tz);
          _dummy.rotation.set(0, rand() * Math.PI * 2, 0);
          _dummy.scale.set(s, s, s);
          _dummy.updateMatrix();
          treeTrunkMatrices.push(_dummy.matrix.clone());

          _dummy.position.set(tx, 0.4 + 6.2 * s, tz);
          _dummy.scale.set(s * (0.9 + rand() * 0.25), s * (0.85 + rand() * 0.35), s);
          _dummy.updateMatrix();
          treeCanopyMatrices.push(_dummy.matrix.clone());
          treeCanopyColors.push(
            new THREE.Color(rand() > 0.3 ? '#3f7c42' : rand() > 0.5 ? '#558b45' : '#6c9242'),
          );
        }
        continue;
      }

      // Sidewalk block platform
      _dummy.position.set(cx, CITY_CONFIG.SIDEWALK_HEIGHT * 0.5, cz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(CITY_CONFIG.BLOCK_SIZE, CITY_CONFIG.SIDEWALK_HEIGHT, CITY_CONFIG.BLOCK_SIZE);
      _dummy.updateMatrix();
      sidewalkMatrices.push(_dummy.matrix.clone());

      // Streetlights at two opposite block corners
      const cornerOff = CITY_CONFIG.BLOCK_SIZE * 0.5 - 1.2;
      for (const sx of [-1, 1]) {
        const px = cx + sx * cornerOff;
        const pz = cz - sx * cornerOff;
        _dummy.position.set(px, 3.8, pz);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        poleMatrices.push(_dummy.matrix.clone());

        _dummy.position.set(px, 7.6, pz);
        _dummy.updateMatrix();
        lampHeadMatrices.push(_dummy.matrix.clone());
      }

      // District height profile
      const distFromMidtown = Math.hypot(bx - 7.5, bz - 8.5);
      const distFromEdge = Math.min(bx, bz, CITY_CONFIG.GRID_SIZE - 1 - bx, CITY_CONFIG.GRID_SIZE - 1 - bz);

      if (isMainSpire) {
        // Iconic Stepped Art-Deco Midtown Spire (245m tall!)
        const tiers = [
          { w: 38, d: 38, h: 120, y: 0 },
          { w: 26, d: 26, h: 55, y: 120 },
          { w: 16, d: 16, h: 32, y: 175 },
          { w: 8, d: 8, h: 18, y: 207 },
        ];
        const mat = facadeMaterials[1];
        for (const t of tiers) {
          const geo = track(new THREE.BoxGeometry(t.w, t.h, t.d));
          const m = new THREE.Mesh(geo, [mat, mat, roofMat, roofMat, mat, mat]);
          m.position.set(cx, t.y + t.h * 0.5, cz);
          m.castShadow = true;
          m.receiveShadow = true;
          group.add(m);
        }
        const spire = new THREE.Mesh(
          track(new THREE.CylinderGeometry(0.3, 2.2, 42, 8)),
          accentMetalMat,
        );
        spire.position.set(cx, 246, cz);
        group.add(spire);
        _dummy.position.set(cx, 267, cz);
        _dummy.scale.set(1.8, 1.8, 1.8);
        _dummy.updateMatrix();
        beaconMatrices.push(_dummy.matrix.clone());

        insertBuilding({
          id: nextId++,
          x: cx,
          z: cz,
          halfW: 19,
          halfD: 19,
          height: 225,
          style: 1,
          isLandmark: true,
        });
        continue;
      }

      if (isObelisk) {
        // Sleek tapered glass skyscraper landmark
        const h = 215;
        const baseMesh = new THREE.Mesh(
          track(new THREE.BoxGeometry(36, 170, 36)),
          [
            facadeMaterials[0],
            facadeMaterials[0],
            roofMat,
            roofMat,
            facadeMaterials[0],
            facadeMaterials[0],
          ],
        );
        baseMesh.position.set(cx, 85, cz);
        baseMesh.castShadow = true;
        baseMesh.receiveShadow = true;
        group.add(baseMesh);

        const crown = new THREE.Mesh(
          track(new THREE.CylinderGeometry(11, 20, 45, 4)),
          facadeMaterials[0],
        );
        crown.rotation.y = Math.PI * 0.25;
        crown.position.set(cx, 192.5, cz);
        group.add(crown);

        const needle = new THREE.Mesh(
          track(new THREE.CylinderGeometry(0.25, 1.1, 48, 8)),
          accentMetalMat,
        );
        needle.position.set(cx, h + 24, cz);
        group.add(needle);
        _dummy.position.set(cx, h + 48, cz);
        _dummy.scale.set(1.6, 1.6, 1.6);
        _dummy.updateMatrix();
        beaconMatrices.push(_dummy.matrix.clone());

        insertBuilding({
          id: nextId++,
          x: cx,
          z: cz,
          halfW: 18,
          halfD: 18,
          height: h,
          style: 0,
          isLandmark: true,
        });
        continue;
      }

      // Split block into either 1 monumental tower or 2 companion buildings
      const singleTower = rand() < (distFromMidtown < 4.5 ? 0.65 : 0.32);

      const buildOne = (ox: number, oz: number, w: number, d: number) => {
        let style = 0;
        let minH = 38;
        let maxH = 85;
        if (distFromMidtown < 3.6) {
          style = rand() < 0.55 ? 0 : rand() < 0.7 ? 3 : 1;
          minH = 105;
          maxH = 195;
        } else if (bz >= 10 && bx >= 8) {
          // Financial glass canyon
          style = rand() < 0.6 ? 3 : 0;
          minH = 95;
          maxH = 175;
        } else if (distFromEdge <= 1) {
          // Waterfront lower loft district
          style = rand() < 0.55 ? 2 : 1;
          minH = 26;
          maxH = 62;
        } else {
          style = Math.floor(rand() * 4);
          minH = 44;
          maxH = 112;
        }

        const height = minH + rand() * (maxH - minH);
        const px = cx + ox;
        const pz = cz + oz;

        _dummy.position.set(px, CITY_CONFIG.SIDEWALK_HEIGHT + height * 0.5, pz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(w, height, d);
        _dummy.updateMatrix();
        buildingMatrices[style].push(_dummy.matrix.clone());

        const palette = tintsByStyle[style];
        buildingColors[style].push(new THREE.Color(palette[Math.floor(rand() * palette.length)]));

        // Roof cap slab to hide stretched side window UVs on tops
        _dummy.position.set(px, CITY_CONFIG.SIDEWALK_HEIGHT + height + 0.35, pz);
        _dummy.scale.set(w + 0.5, 0.7, d + 0.5);
        _dummy.updateMatrix();
        roofCapMatrices.push(_dummy.matrix.clone());

        const topY = CITY_CONFIG.SIDEWALK_HEIGHT + height + 0.7;

        // Rooftop architectural setbacks & mechanical details
        if (height > 110 && rand() > 0.35) {
          const sw = w * (0.55 + rand() * 0.16);
          const sd = d * (0.55 + rand() * 0.16);
          const sh = 14 + rand() * 24;
          _dummy.position.set(px, topY + sh * 0.5, pz);
          _dummy.scale.set(sw, sh, sd);
          _dummy.updateMatrix();
          buildingMatrices[style].push(_dummy.matrix.clone());
          buildingColors[style].push(new THREE.Color(palette[Math.floor(rand() * palette.length)]));

          _dummy.position.set(px, topY + sh + 0.35, pz);
          _dummy.scale.set(sw + 0.4, 0.7, sd + 0.4);
          _dummy.updateMatrix();
          roofCapMatrices.push(_dummy.matrix.clone());

          if (rand() > 0.42) {
            const spH = 14 + rand() * 22;
            _dummy.position.set(px, topY + sh + spH * 0.5, pz);
            _dummy.scale.set(0.65, spH, 0.65);
            _dummy.updateMatrix();
            spireMatrices.push(_dummy.matrix.clone());

            _dummy.position.set(px, topY + sh + spH, pz);
            _dummy.scale.set(1.1, 1.1, 1.1);
            _dummy.updateMatrix();
            beaconMatrices.push(_dummy.matrix.clone());
          }
        } else if (style === 2 || (style === 1 && rand() > 0.4)) {
          // Classic rooftop water tower
          _dummy.position.set(px + (rand() - 0.5) * w * 0.35, topY + 4.5, pz + (rand() - 0.5) * d * 0.35);
          _dummy.scale.set(1, 1, 1);
          _dummy.updateMatrix();
          waterTowerMatrices.push(_dummy.matrix.clone());
        } else {
          // Rooftop AC penthouse unit
          _dummy.position.set(px + (rand() - 0.5) * w * 0.3, topY + 2.1, pz + (rand() - 0.5) * d * 0.3);
          _dummy.scale.set(5 + rand() * 4, 3.8 + rand() * 1.5, 4 + rand() * 4);
          _dummy.updateMatrix();
          acUnitMatrices.push(_dummy.matrix.clone());
        }

        insertBuilding({
          id: nextId++,
          x: px,
          z: pz,
          halfW: w * 0.5,
          halfD: d * 0.5,
          height: CITY_CONFIG.SIDEWALK_HEIGHT + height,
          style,
        });
      };

      const pad = 4.2;
      const avail = CITY_CONFIG.BLOCK_SIZE - pad * 2;
      if (singleTower) {
        const w = avail * (0.76 + rand() * 0.22);
        const d = avail * (0.76 + rand() * 0.22);
        buildOne(0, 0, w, d);
      } else {
        const horizontalSplit = rand() > 0.5;
        const gap = 5.5;
        if (horizontalSplit) {
          const w1 = avail * (0.4 + rand() * 0.14);
          const w2 = avail - w1 - gap;
          buildOne(-avail * 0.5 + w1 * 0.5, 0, w1, avail * (0.78 + rand() * 0.2));
          buildOne(avail * 0.5 - w2 * 0.5, 0, w2, avail * (0.78 + rand() * 0.2));
        } else {
          const d1 = avail * (0.4 + rand() * 0.14);
          const d2 = avail - d1 - gap;
          buildOne(0, -avail * 0.5 + d1 * 0.5, avail * (0.78 + rand() * 0.2), d1);
          buildOne(0, avail * 0.5 - d2 * 0.5, avail * (0.78 + rand() * 0.2), d2);
        }
      }
    }
  }

  // Helper to instantiate static batches safely
  const makeInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    colors?: THREE.Color[],
    castShadow = false,
    receiveShadow = false,
  ): THREE.InstancedMesh | null => {
    if (matrices.length === 0) return null;
    const im = new THREE.InstancedMesh(track(geo), mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      im.setMatrixAt(i, matrices[i]);
      if (colors && colors[i]) {
        im.setColorAt(i, colors[i]);
      }
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = castShadow;
    im.receiveShadow = receiveShadow;
    im.computeBoundingSphere();
    group.add(im);
    return im;
  };

  for (let s = 0; s < 4; s++) {
    makeInstanced(
      new THREE.BoxGeometry(1, 1, 1),
      facadeMaterials[s],
      buildingMatrices[s],
      buildingColors[s],
      true,
      true,
    );
  }
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), roofMat, roofCapMatrices, undefined, false, true);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), sidewalkMat, sidewalkMatrices, undefined, false, true);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), accentMetalMat, acUnitMatrices);
  makeInstanced(new THREE.CylinderGeometry(0.4, 1.0, 1, 6), accentMetalMat, spireMatrices);
  makeInstanced(new THREE.SphereGeometry(0.65, 8, 8), beaconMat, beaconMatrices);

  // Rooftop water towers (composite cylinder + cone roof in matched materials)
  makeInstanced(new THREE.CylinderGeometry(2.6, 2.7, 5.2, 10), waterTowerWoodMat, waterTowerMatrices);
  const wtRoofMatrices = waterTowerMatrices.map((m) => {
    const out = m.clone();
    out.elements[13] += 3.8;
    return out;
  });
  makeInstanced(new THREE.ConeGeometry(2.9, 2.5, 10), accentMetalMat, wtRoofMatrices);

  // Park trees
  makeInstanced(
    new THREE.CylinderGeometry(0.42, 0.58, 4.8, 6),
    waterTowerWoodMat,
    treeTrunkMatrices,
  );
  makeInstanced(
    new THREE.DodecahedronGeometry(3.6, 1),
    track(new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.0 })),
    treeCanopyMatrices,
    treeCanopyColors,
  );

  // Streetlights
  makeInstanced(new THREE.CylinderGeometry(0.14, 0.22, 7.6, 6), accentMetalMat, poleMatrices);
  const lampHeadMat = track(
    new THREE.MeshStandardMaterial({
      color: '#fff4d6',
      emissive: '#ffd285',
      emissiveIntensity: 0.55,
      roughness: 0.2,
    }),
  );
  makeInstanced(new THREE.BoxGeometry(0.9, 0.35, 0.9), lampHeadMat, lampHeadMatrices);

  // --- 5. Distant Horizon Skyline Silhouettes (Natural Coastline Fade-Off) ---
  const farMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 64; i++) {
    const angle = (i / 64) * Math.PI * 2 + (rand() - 0.5) * 0.06;
    const dist = CITY_HALF_EXTENT + 320 + rand() * 340;
    const h = 38 + rand() * 115;
    _dummy.position.set(Math.cos(angle) * dist, h * 0.5 - 2, Math.sin(angle) * dist);
    _dummy.rotation.set(0, rand() * Math.PI, 0);
    _dummy.scale.set(28 + rand() * 44, h, 28 + rand() * 44);
    _dummy.updateMatrix();
    farMatrices.push(_dummy.matrix.clone());
  }
  const farMat = track(
    new THREE.MeshStandardMaterial({
      color: '#46546a',
      roughness: 0.9,
      metalness: 0.1,
    }),
  );
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), farMat, farMatrices);

  // --- 6. Animated Avenue Traffic (Yellow Cabs & City Cars) ---
  const CAR_COUNT = 88;
  const cars: CarAgent[] = [];
  const carPalette = ['#f2be22', '#e8edf2', '#3a4756', '#c7433a', '#4a7ba7', '#d8dee6'];
  const carBodyGeo = track(new THREE.BoxGeometry(2.1, 1.35, 4.4));
  const carBodyMat = track(new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.45 }));
  const carInstanced = new THREE.InstancedMesh(carBodyGeo, carBodyMat, CAR_COUNT);
  carInstanced.frustumCulled = false;

  for (let i = 0; i < CAR_COUNT; i++) {
    const axis: 'x' | 'z' = i % 2 === 0 ? 'x' : 'z';
    const roadIdx = Math.floor(rand() * (CITY_CONFIG.GRID_SIZE - 1)) - halfG + 1;
    const dir: 1 | -1 = rand() > 0.5 ? 1 : -1;
    const laneOffset = dir === 1 ? 5.2 : -5.2;
    const car: CarAgent = {
      axis,
      lanePos: roadIdx * CELL_PITCH + laneOffset,
      pos: (rand() * 2 - 1) * (CITY_HALF_EXTENT - 24),
      dir,
      speed: 14 + rand() * 14,
      colorIndex: rand() < 0.42 ? 0 : Math.floor(rand() * carPalette.length),
    };
    cars.push(car);
    _color.set(carPalette[car.colorIndex]);
    carInstanced.setColorAt(i, _color);
  }
  if (carInstanced.instanceColor) carInstanced.instanceColor.needsUpdate = true;
  group.add(carInstanced);

  // --- 7. Golden Sky Rings (Aerial Swing Flow Checkpoints) ---
  const skyRings: SkyRingData[] = [];
  const ringMeshes: THREE.Mesh[] = [];
  const ringGeo = track(new THREE.TorusGeometry(6.8, 0.55, 10, 32));
  const ringMat = track(
    new THREE.MeshStandardMaterial({
      color: '#ffd166',
      emissive: '#ffaa00',
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.75,
    }),
  );

  const pickRingSpot = (r: SkyRingData) => {
    const axisX = rand() > 0.5;
    const roadIdx = Math.floor(rand() * (CITY_CONFIG.GRID_SIZE - 4)) - halfG + 2;
    const lane = roadIdx * CELL_PITCH;
    const along = (rand() * 2 - 1) * (CITY_HALF_EXTENT - 140);
    r.x = axisX ? along : lane;
    r.z = axisX ? lane : along;
    r.y = 26 + rand() * 72;
    r.rotY = axisX ? Math.PI * 0.5 : 0;
    r.collected = false;
    r.respawnTimer = 0;
  };

  for (let i = 0; i < CITY_CONFIG.RING_COUNT; i++) {
    const r: SkyRingData = {
      id: i,
      x: 0,
      y: 45,
      z: 0,
      rotY: 0,
      radius: 7.5,
      collected: false,
      respawnTimer: 0,
    };
    // Place first few rings right along the player's exciting opening avenue sightline!
    if (i < 5) {
      r.x = 0;
      r.z = -90 - i * 85;
      r.y = 38 + Math.sin(i * 1.1) * 18;
      r.rotY = 0;
    } else {
      pickRingSpot(r);
    }
    skyRings.push(r);
    const mesh = new THREE.Mesh(ringGeo, ringMat);
    mesh.position.set(r.x, r.y, r.z);
    mesh.rotation.y = r.rotY;
    group.add(mesh);
    ringMeshes.push(mesh);
  }

  const respawnRing = (ring: SkyRingData) => {
    pickRingSpot(ring);
    const mesh = ringMeshes[ring.id];
    if (mesh) {
      mesh.position.set(ring.x, ring.y, ring.z);
      mesh.rotation.y = ring.rotY;
      mesh.visible = true;
    }
  };

  const setTimeOfDay = (mode: TimeOfDay) => {
    if (mode === TimeOfDay.GOLDEN) {
      skyUniforms.uTopColor.value.set('#284b7a');
      skyUniforms.uMidColor.value.set('#b8756a');
      skyUniforms.uHorizonColor.value.set('#f5b378');
      skyUniforms.uSunColor.value.set('#ffe7ba');
      skyUniforms.uSunDir.value.set(-0.62, 0.24, -0.75).normalize();
      waterMat.color.set('#1f4e6b');
      farMat.color.set('#556178');
      lampHeadMat.emissiveIntensity = 0.55;
      facadeMaterials.forEach((m, idx) => {
        m.emissiveIntensity = idx === 0 || idx === 3 ? 0.34 : 0.24;
      });
    } else if (mode === TimeOfDay.DAY) {
      skyUniforms.uTopColor.value.set('#2a72b8');
      skyUniforms.uMidColor.value.set('#7eb4df');
      skyUniforms.uHorizonColor.value.set('#d7ebf7');
      skyUniforms.uSunColor.value.set('#fff9e6');
      skyUniforms.uSunDir.value.set(0.45, 0.72, -0.5).normalize();
      waterMat.color.set('#1e6b8c');
      farMat.color.set('#89a4ba');
      lampHeadMat.emissiveIntensity = 0.1;
      facadeMaterials.forEach((m) => {
        m.emissiveIntensity = 0.08;
      });
    } else {
      skyUniforms.uTopColor.value.set('#081024');
      skyUniforms.uMidColor.value.set('#132240');
      skyUniforms.uHorizonColor.value.set('#2a3f66');
      skyUniforms.uSunColor.value.set('#cddbf7');
      skyUniforms.uSunDir.value.set(-0.4, 0.36, -0.82).normalize();
      waterMat.color.set('#0b1f33');
      farMat.color.set('#1c2a42');
      lampHeadMat.emissiveIntensity = 1.65;
      facadeMaterials.forEach((m, idx) => {
        m.emissiveIntensity = idx === 0 || idx === 3 ? 1.15 : 0.92;
      });
    }
  };

  const update = (dt: number, elapsed: number) => {
    // Move avenue cars smoothly
    const bound = CITY_HALF_EXTENT - 22;
    for (let i = 0; i < CAR_COUNT; i++) {
      const c = cars[i];
      c.pos += c.dir * c.speed * dt;
      if (c.pos > bound) c.pos = -bound;
      else if (c.pos < -bound) c.pos = bound;

      if (c.axis === 'x') {
        _dummy.position.set(c.pos, 0.72, c.lanePos);
        _dummy.rotation.set(0, c.dir === 1 ? Math.PI * 0.5 : -Math.PI * 0.5, 0);
      } else {
        _dummy.position.set(c.lanePos, 0.72, c.pos);
        _dummy.rotation.set(0, c.dir === 1 ? 0 : Math.PI, 0);
      }
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      carInstanced.setMatrixAt(i, _dummy.matrix);
    }
    carInstanced.instanceMatrix.needsUpdate = true;

    // Gentle hover bob + spin shimmer for sky rings
    for (let i = 0; i < skyRings.length; i++) {
      const r = skyRings[i];
      const mesh = ringMeshes[i];
      if (r.collected) {
        r.respawnTimer -= dt;
        mesh.visible = false;
        if (r.respawnTimer <= 0) {
          respawnRing(r);
        }
        continue;
      }
      mesh.position.y = r.y + Math.sin(elapsed * 2.2 + i * 0.7) * 0.85;
      const pulse = 1 + Math.sin(elapsed * 3.1 + i) * 0.04;
      mesh.scale.setScalar(pulse);
    }
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return {
    group,
    buildings,
    queryBuildingsNear,
    facadeMaterials,
    skyRings,
    ringMeshes,
    waterMesh,
    skyMesh,
    update,
    setTimeOfDay,
    respawnRing,
    dispose,
  };
}
