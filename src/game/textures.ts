import * as THREE from 'three';

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export interface CityTextureBundle {
  facades: FacadeTextureSet[];
  roadTile: THREE.CanvasTexture;
  sidewalkTile: THREE.CanvasTexture;
  parkGrass: THREE.CanvasTexture;
  rooftopTile: THREE.CanvasTexture;
  softGlow: THREE.CanvasTexture;
  dispose: () => void;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function makeSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function generateFacadeSet(
  style: number,
  anisotropy: number,
): FacadeTextureSet {
  const size = 512;
  const [albedoC, aCtx] = createCanvas(size, size);
  const [roughC, rCtx] = createCanvas(size, size);
  const [emissiveC, eCtx] = createCanvas(size, size);
  const rand = makeSeededRandom(9001 + style * 773);

  const configs = [
    // 0: Sleek teal-blue glass curtain wall
    {
      frame: '#33485e',
      frameAlt: '#243547',
      frameRough: 110,
      glassBase: ['#4c7a99', '#5a8eb0', '#3d6685', '#6b9ab5'],
      glassRough: 22,
      cols: 8,
      rows: 16,
      padX: 6,
      padY: 5,
      spandrel: '#2b3e52',
    },
    // 1: Warm limestone & bronze Art-Deco
    {
      frame: '#b7a995',
      frameAlt: '#9e907d',
      frameRough: 215,
      glassBase: ['#4f6573', '#617a87', '#3f5361', '#7d939c'],
      glassRough: 34,
      cols: 6,
      rows: 12,
      padX: 11,
      padY: 9,
      spandrel: '#8b7d6a',
    },
    // 2: Terracotta brick & loft steel windows
    {
      frame: '#945b48',
      frameAlt: '#7e4a39',
      frameRough: 230,
      glassBase: ['#44545c', '#576870', '#37444a', '#6d7a7f'],
      glassRough: 38,
      cols: 6,
      rows: 10,
      padX: 13,
      padY: 11,
      spandrel: '#6a3c2f',
    },
    // 3: Charcoal steel & mirror glass financial tower
    {
      frame: '#262d38',
      frameAlt: '#1d222b',
      frameRough: 120,
      glassBase: ['#3c4e64', '#4e6782', '#2d3b4d', '#68829e'],
      glassRough: 18,
      cols: 10,
      rows: 16,
      padX: 4,
      padY: 6,
      spandrel: '#1a1f28',
    },
  ];

  const cfg = configs[style % configs.length];

  // Fill base masonry/mullions
  aCtx.fillStyle = cfg.frame;
  aCtx.fillRect(0, 0, size, size);

  const roughGray = `rgb(${cfg.frameRough},${cfg.frameRough},${cfg.frameRough})`;
  rCtx.fillStyle = roughGray;
  rCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const cellW = size / cfg.cols;
  const cellH = size / cfg.rows;

  // Subtle horizontal floor band variation
  for (let r = 0; r < cfg.rows; r++) {
    const y = r * cellH;
    if (r % 2 === 0) {
      aCtx.fillStyle = cfg.frameAlt;
      aCtx.globalAlpha = 0.25;
      aCtx.fillRect(0, y, size, cellH);
      aCtx.globalAlpha = 1;
    }

    // Spandrel ledge band
    aCtx.fillStyle = cfg.spandrel;
    aCtx.fillRect(0, y + cellH - 4, size, 4);

    // Slight grit noise for masonry styles
    if (style === 1 || style === 2) {
      for (let g = 0; g < 16; g++) {
        const gx = rand() * size;
        const gy = y + rand() * cellH;
        aCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
        aCtx.fillRect(gx, gy, 4 + rand() * 8, 2 + rand() * 3);
      }
    }

    // Windows across floor
    const floorLitBias = rand() * 0.45;
    for (let c = 0; c < cfg.cols; c++) {
      const wx = c * cellW + cfg.padX;
      const wy = y + cfg.padY;
      const ww = cellW - cfg.padX * 2;
      const wh = cellH - cfg.padY * 2;

      // Sky-reflection vertical gradient inside glass pane
      const glassHex = cfg.glassBase[Math.floor(rand() * cfg.glassBase.length)];
      const grad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
      grad.addColorStop(0, glassHex);
      grad.addColorStop(1, '#263440');
      aCtx.fillStyle = grad;
      aCtx.fillRect(wx, wy, ww, wh);

      // Subtle diagonal reflection glint on modern glass
      if (rand() > 0.45) {
        aCtx.fillStyle = 'rgba(255,240,210,0.14)';
        aCtx.fillRect(wx, wy, ww * 0.45, wh * 0.55);
      }

      // Mullion divider
      aCtx.fillStyle = cfg.spandrel;
      aCtx.globalAlpha = 0.45;
      aCtx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      aCtx.globalAlpha = 1;

      // Glossy glass roughness
      const gR = cfg.glassRough;
      rCtx.fillStyle = `rgb(${gR},${gR},${gR})`;
      rCtx.fillRect(wx, wy, ww, wh);

      // Emissive warm interior lights (controlled intensity by scene lighting mode)
      const litRoll = rand();
      if (litRoll < floorLitBias + 0.18) {
        const warmth = rand();
        const color =
          warmth < 0.65
            ? `rgb(255,${205 + Math.floor(rand() * 35)},${130 + Math.floor(rand() * 45)})`
            : warmth < 0.88
              ? `rgb(255,${178 + Math.floor(rand() * 30)},${105 + Math.floor(rand() * 30)})`
              : `rgb(185,220,255)`;
        eCtx.fillStyle = color;
        eCtx.globalAlpha = 0.45 + rand() * 0.55;
        eCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        eCtx.globalAlpha = 1;

        // Subtle blind shadow across upper third
        if (rand() > 0.55) {
          eCtx.fillStyle = '#000000';
          eCtx.globalAlpha = 0.45;
          eCtx.fillRect(wx + 1, wy + 1, ww - 2, wh * 0.35);
          eCtx.globalAlpha = 1;
        }
      }
    }
  }

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, anisotropy, 1, 2),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, anisotropy, 1, 2),
    emissiveMap: configureTexture(new THREE.CanvasTexture(emissiveC), true, anisotropy, 1, 2),
  };
}

function generateRoadTileTexture(anisotropy: number): THREE.CanvasTexture {
  // Single cell tile (80m x 80m): road margins around the center block
  const size = 512;
  const [canvas, ctx] = createCanvas(size, size);
  const rand = makeSeededRandom(314159);

  // Dark weathered asphalt base
  ctx.fillStyle = '#2d323a';
  ctx.fillRect(0, 0, size, size);

  // Asphalt aggregate speckle
  for (let i = 0; i < 4500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 35 + Math.floor(rand() * 28);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Proportion of road vs block in 80m pitch (26m road = 13m on each edge = 16.25% each side)
  const edgeRoad = (13 / 80) * size; // ~83px

  // Double yellow centerlines along tile edges
  ctx.fillStyle = '#e2b23b';
  const yOff = 4;
  ctx.fillRect(0, yOff, size, 3);
  ctx.fillRect(0, size - yOff - 3, size, 3);
  ctx.fillRect(yOff, 0, 3, size);
  ctx.fillRect(size - yOff - 3, 0, 3, size);

  // Dashed white lane dividers
  ctx.fillStyle = 'rgba(235, 240, 245, 0.72)';
  const laneOff = edgeRoad * 0.54;
  for (let i = edgeRoad + 8; i < size - edgeRoad - 8; i += 28) {
    ctx.fillRect(i, laneOff, 14, 2.5);
    ctx.fillRect(i, size - laneOff - 2.5, 14, 2.5);
    ctx.fillRect(laneOff, i, 2.5, 14);
    ctx.fillRect(size - laneOff - 2.5, i, 2.5, 14);
  }

  // Crosswalk stripes near intersections
  ctx.fillStyle = 'rgba(238, 242, 246, 0.8)';
  const cwStart = edgeRoad - 18;
  for (let s = 14; s < edgeRoad - 10; s += 11) {
    // Top & bottom crosswalks across vertical road
    ctx.fillRect(s, edgeRoad + 4, 6, 18);
    ctx.fillRect(size - s - 6, edgeRoad + 4, 6, 18);
    ctx.fillRect(s, size - edgeRoad - 22, 6, 18);
    ctx.fillRect(size - s - 6, size - edgeRoad - 22, 6, 18);
    // Left & right crosswalks across horizontal road
    ctx.fillRect(edgeRoad + 4, s, 18, 6);
    ctx.fillRect(edgeRoad + 4, size - s - 6, 18, 6);
    ctx.fillRect(size - edgeRoad - 22, s, 18, 6);
    ctx.fillRect(size - edgeRoad - 22, size - s - 6, 18, 6);
  }
  void cwStart;

  // Inner block base under sidewalk slabs
  ctx.fillStyle = '#535861';
  ctx.fillRect(edgeRoad, edgeRoad, size - edgeRoad * 2, size - edgeRoad * 2);

  return configureTexture(new THREE.CanvasTexture(canvas), true, anisotropy, 16, 16);
}

function generateSidewalkTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rand = makeSeededRandom(5511);

  ctx.fillStyle = '#9aa0a8';
  ctx.fillRect(0, 0, size, size);

  const step = 64;
  ctx.strokeStyle = 'rgba(55, 62, 72, 0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  for (let i = 0; i < 800; i++) {
    const shade = 140 + Math.floor(rand() * 35);
    ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 4})`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  return configureTexture(new THREE.CanvasTexture(canvas), true, anisotropy, 2, 2);
}

function generateParkGrassTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rand = makeSeededRandom(8842);

  ctx.fillStyle = '#4e7d47';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2000; i++) {
    const g = 105 + Math.floor(rand() * 48);
    ctx.fillStyle = `rgb(${Math.floor(g * 0.62)},${g},${Math.floor(g * 0.52)})`;
    ctx.fillRect(rand() * size, rand() * size, 3, 3);
  }

  return configureTexture(new THREE.CanvasTexture(canvas), true, anisotropy, 4, 4);
}

function generateRooftopTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rand = makeSeededRandom(4420);

  ctx.fillStyle = '#5c616a';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(40,44,50,0.45)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, size - 6, size - 6);

  for (let i = 0; i < 900; i++) {
    const v = 78 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctx.fillRect(rand() * size, rand() * size, 3, 3);
  }

  // Painted gravel/tar seams
  ctx.strokeStyle = 'rgba(30,33,38,0.25)';
  ctx.lineWidth = 2;
  for (let x = 64; x < size; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  return configureTexture(new THREE.CanvasTexture(canvas), true, anisotropy, 1, 1);
}

function generateSoftGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size, size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCityTextures(maxAnisotropy: number): CityTextureBundle {
  const aniso = Math.min(8, Math.max(1, maxAnisotropy));
  const facades = [0, 1, 2, 3].map((style) => generateFacadeSet(style, aniso));
  const roadTile = generateRoadTileTexture(aniso);
  const sidewalkTile = generateSidewalkTexture(aniso);
  const parkGrass = generateParkGrassTexture(aniso);
  const rooftopTile = generateRooftopTexture(aniso);
  const softGlow = generateSoftGlowTexture();

  return {
    facades,
    roadTile,
    sidewalkTile,
    parkGrass,
    rooftopTile,
    softGlow,
    dispose: () => {
      facades.forEach((f) => {
        f.map.dispose();
        f.roughnessMap.dispose();
        f.emissiveMap.dispose();
      });
      roadTile.dispose();
      sidewalkTile.dispose();
      parkGrass.dispose();
      rooftopTile.dispose();
      softGlow.dispose();
    },
  };
}
