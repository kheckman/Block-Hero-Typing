// Original block textures, painted procedurally at startup (no external assets).
// 16×16 pixel tiles in a 4×2 atlas, sampled with nearest filtering for a crisp voxel look.
import * as THREE from 'three';

export const enum Tile { GrassTop, GrassSide, Dirt, Stone, LogSide, LogTop, Leaves, Sand, Plank, Brick, Door, Farmland, BenchTop, BenchSide, ElderBark, ElderLeaves }
const COLS = 4, ROWS = 4, PX = 16;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
}

type Painter = (x: number, y: number, r: () => number) => string;
const pick = (pal: string[], r: () => number) => pal[Math.floor(r() * pal.length)];

const GREENS = ['#5e9e45', '#67a84b', '#71b153', '#58953f', '#7bb95b'];
const DIRTS = ['#7a5536', '#83603d', '#6f4c30', '#8c6a45', '#74513a'];
const STONES = ['#8b9095', '#83888d', '#94999e', '#7c8186', '#9ea3a7'];

const PAINTERS: Record<Tile, Painter> = {
  [Tile.GrassTop]: (_x, _y, r) => pick(GREENS, r),
  [Tile.GrassSide]: (x, y, r) => {
    const edge = 3 + ((x * 7 + 3) % 3 === 0 ? 1 : 0) + (x % 5 === 0 ? 1 : 0);
    return y < edge ? pick(GREENS, r) : pick(DIRTS, r);
  },
  [Tile.Dirt]: (_x, _y, r) => (r() < 0.06 ? '#5c4029' : pick(DIRTS, r)),
  [Tile.Stone]: (x, y, r) => {
    const crack = ((x * 3 + y * 5) % 11 === 0 && r() < 0.7) || ((x + y * 2) % 13 === 0 && r() < 0.5);
    return crack ? '#6c7176' : pick(STONES, r);
  },
  [Tile.LogSide]: (x, _y, r) => {
    const groove = x % 4 === 0 || (x % 4 === 2 && r() < 0.3);
    return groove ? '#4e341f' : pick(['#6b4a2b', '#74512f', '#654527'], r);
  },
  [Tile.LogTop]: (x, y, r) => {
    const d = Math.hypot(x - 7.5, y - 7.5);
    if (d > 7) return '#5d3f24';
    return Math.floor(d) % 2 === 0 ? pick(['#b8925f', '#c09a66'], r) : pick(['#a7804f', '#9e7848'], r);
  },
  [Tile.Leaves]: (_x, _y, r) => (r() < 0.12 ? '#2f5c29' : pick(['#3f7f37', '#468a3c', '#4f9443', '#3a7533'], r)),
  [Tile.Sand]: (_x, _y, r) => (r() < 0.05 ? '#c4b071' : pick(['#dccb8e', '#e2d296', '#d6c487'], r)),
  [Tile.Plank]: (x, y, r) => {
    if (y % 4 === 3) return '#5e4127';
    if ((x + (Math.floor(y / 4) % 2) * 7) % 16 === 0) return '#6b4a2b';
    return pick(['#a77d4c', '#b0864f', '#9c7445'], r);
  },
  [Tile.Brick]: (x, y, r) => {
    const row = Math.floor(y / 4), off = row % 2 ? 4 : 0;
    if (y % 4 === 0 || (x + off) % 8 === 0) return '#5d6166';
    return pick(['#9aa0a5', '#a3a9ae', '#91979c'], r);
  },
  [Tile.BenchTop]: (x, y, r) => {
    if (x === 0 || y === 0 || x === 15 || y === 15 || x === 5 || x === 10 || y === 5 || y === 10) return '#4e341f';
    return pick(['#b08a58', '#a8824f'], r);
  },
  [Tile.BenchSide]: (x, y, r) => {
    if (y < 3) return pick(['#b08a58', '#a8824f'], r);
    if ((x === 3 || x === 12) && y > 6) return '#4e341f'; // legs
    if (y >= 6 && y <= 8 && x > 4 && x < 11) return '#8b9095'; // hanging saw
    return y < 6 ? '#6b4a2b' : '#2a1d12';
  },
  [Tile.ElderBark]: (x, _y, r) => {
    const groove = x % 3 === 0 || (x % 5 === 2 && r() < 0.4);
    return groove ? '#1f1712' : pick(['#3b2c22', '#433226', '#35281f'], r);
  },
  [Tile.ElderLeaves]: (_x, _y, r) => (r() < 0.14 ? '#122b1c' : pick(['#1f4a32', '#245238', '#1b4029', '#2a5a3c'], r)),
  [Tile.Farmland]: (x, _y, r) => (x % 4 === 0 ? '#3e2a1a' : pick(['#5a3d26', '#634329', '#523822'], r)),
  [Tile.Door]: (x, y, r) => {
    if (x < 2 || x > 13 || y < 2 || y > 13) return '#4a321d';
    if (x === 11 && (y === 7 || y === 8)) return '#d8c27a';
    return x % 4 === 1 ? '#7a5534' : pick(['#8f653d', '#966b41'], r);
  },
};

export function createAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = COLS * PX; c.height = ROWS * PX;
  const g = c.getContext('2d')!;
  for (let t = 0; t <= Tile.ElderLeaves; t++) {
    const r = rng(1000 + t * 77);
    const ox = (t % COLS) * PX, oy = Math.floor(t / COLS) * PX;
    for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
      g.fillStyle = PAINTERS[t as Tile](x, y, r);
      g.fillRect(ox + x, oy + y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** UV rect [u0, v0, u1, v1] for a tile, inset half a pixel to avoid bleeding. */
export function tileUV(t: Tile): [number, number, number, number] {
  const col = t % COLS, row = Math.floor(t / COLS);
  const iu = 0.5 / (COLS * PX), iv = 0.5 / (ROWS * PX);
  return [col / COLS + iu, 1 - (row + 1) / ROWS + iv, (col + 1) / COLS - iu, 1 - row / ROWS - iv];
}
