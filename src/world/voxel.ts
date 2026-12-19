// Small fixed-size voxel world with culled faces and per-vertex ambient occlusion.
// Prototype scale: one region, rebuilt whole on edit. Chunking comes in Phase 2.

import * as THREE from 'three';

export const enum Block { Air = 0, Grass, Dirt, Stone, Log, Leaves, Sand, Plank, Brick, Door, Farmland, Bench, ElderLog, ElderLeaves, ElderWall }

/** Player-built wall blocks: not ground, block creatures. Door lets the player through. */
export const isBuilt = (b: Block) => b === Block.Plank || b === Block.Brick || b === Block.Door || b === Block.ElderWall;
/** Trunks and leaves of any tree type (not ground, not walkable). */
export const isTreePart = (b: Block) => b === Block.Log || b === Block.Leaves || b === Block.ElderLog || b === Block.ElderLeaves;

import { Tile, tileUV } from './textures';

// Texture tile per block per face kind.
const TILES: Record<number, { top: Tile; side: Tile; bottom: Tile }> = {
  [Block.Grass]: { top: Tile.GrassTop, side: Tile.GrassSide, bottom: Tile.Dirt },
  [Block.Dirt]: { top: Tile.Dirt, side: Tile.Dirt, bottom: Tile.Dirt },
  [Block.Stone]: { top: Tile.Stone, side: Tile.Stone, bottom: Tile.Stone },
  [Block.Log]: { top: Tile.LogTop, side: Tile.LogSide, bottom: Tile.LogTop },
  [Block.Leaves]: { top: Tile.Leaves, side: Tile.Leaves, bottom: Tile.Leaves },
  [Block.Sand]: { top: Tile.Sand, side: Tile.Sand, bottom: Tile.Sand },
  [Block.Plank]: { top: Tile.Plank, side: Tile.Plank, bottom: Tile.Plank },
  [Block.Brick]: { top: Tile.Brick, side: Tile.Brick, bottom: Tile.Brick },
  [Block.Door]: { top: Tile.Plank, side: Tile.Door, bottom: Tile.Plank },
  [Block.Farmland]: { top: Tile.Farmland, side: Tile.Dirt, bottom: Tile.Dirt },
  [Block.Bench]: { top: Tile.BenchTop, side: Tile.BenchSide, bottom: Tile.Plank },
  [Block.ElderLog]: { top: Tile.LogTop, side: Tile.ElderBark, bottom: Tile.LogTop },
  [Block.ElderLeaves]: { top: Tile.ElderLeaves, side: Tile.ElderLeaves, bottom: Tile.ElderLeaves },
  [Block.ElderWall]: { top: Tile.LogTop, side: Tile.ElderBark, bottom: Tile.LogTop },
};

// [normal, 4 corners (CCW from outside)]
const FACES: { n: [number, number, number]; c: [number, number, number][]; key: 'top' | 'side' | 'bottom' }[] = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], key: 'side' },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], key: 'side' },
  { n: [0, 1, 0], c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], key: 'top' },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], key: 'bottom' },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], key: 'side' },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], key: 'side' },
];
const AO_LEVELS = [0.45, 0.65, 0.83, 1.0];

export function hash3(x: number, y: number, z: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144269) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(ix, 0, iz, seed), b = hash3(ix + 1, 0, iz, seed);
  const c = hash3(ix, 0, iz + 1, seed), d = hash3(ix + 1, 0, iz + 1, seed);
  const u = s(fx), v = s(fz);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** No trees or rocks this close to the map center (camp, farm and wall live here). */
export const CLEARING_R = 8;
/** Camp ground is perfectly flat within this Chebyshev radius (wall ring is 4). */
export const FLAT_R = 5;

/** Per-area world shape. */
export interface GenParams {
  treeChance: number; treeH: [number, number]; treeGap: number;
  rockChance: number; bushChance: number;
  log: Block; leaves: Block;
  hills: number; // terrain height range
}
export const MEADOW_GEN: GenParams = { treeChance: 0.018, treeH: [5, 6], treeGap: 4, rockChance: 0.012, bushChance: 0, log: Block.Log, leaves: Block.Leaves, hills: 8 };

export interface Tree { x: number; z: number; base: number; height: number }

export class VoxelWorld {
  readonly sx: number; readonly sy: number; readonly sz: number;
  private data: Uint8Array;
  readonly trees: Tree[] = [];
  readonly rocks: Tree[] = [];
  readonly bushes: Tree[] = [];
  gen: GenParams = MEADOW_GEN;
  readonly edits = new Map<number, Block>();

  constructor(sx = 64, sy = 32, sz = 64) {
    this.sx = sx; this.sy = sy; this.sz = sz;
    this.data = new Uint8Array(sx * sy * sz);
  }

  get(x: number, y: number, z: number): Block {
    if (x < 0 || y < 0 || z < 0 || x >= this.sx || y >= this.sy || z >= this.sz) return Block.Air;
    return this.data[x + this.sx * (z + this.sz * y)];
  }

  set(x: number, y: number, z: number, b: Block): void {
    if (x < 0 || y < 0 || z < 0 || x >= this.sx || y >= this.sy || z >= this.sz) return;
    this.data[x + this.sx * (z + this.sz * y)] = b;
  }

  /** Player-made change: recorded so it can be saved and replayed on load. */
  edit(x: number, y: number, z: number, b: Block): void {
    this.set(x, y, z, b);
    this.edits.set(x + this.sx * (z + this.sz * y), b);
  }

  applyEdits(list: [number, Block][]): void {
    for (const [i, b] of list) { this.data[i] = b; this.edits.set(i, b); }
  }

  heightAt(x: number, z: number): number {
    for (let y = this.sy - 1; y >= 0; y--) {
      const b = this.get(x, y, z);
      if (b !== Block.Air && !isTreePart(b) && b !== Block.Bench && !isBuilt(b)) return y;
    }
    return 0;
  }

  generate(seed = 1, gen: GenParams = MEADOW_GEN): void {
    this.gen = gen;
    this.data.fill(0);
    this.trees.length = 0;
    this.rocks.length = 0;
    this.bushes.length = 0;
    this.edits.clear();
    const cx = Math.floor(this.sx / 2), cz = Math.floor(this.sz / 2);
    const rawH = (x: number, z: number) => Math.floor(6 + (valueNoise(x / 16, z / 16, seed) * 0.7 + valueNoise(x / 6, z / 6, seed + 7) * 0.3) * gen.hills);
    const campH = Math.max(9, rawH(cx, cz)); // above the beach line
    for (let x = 0; x < this.sx; x++) {
      for (let z = 0; z < this.sz; z++) {
        // Center clearing (camp / arrival spot): flat out to FLAT_R, then at most 1 block per ring.
        const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
        let h = rawH(x, z);
        if (d <= FLAT_R) h = campH;
        else if (d <= FLAT_R + 4) h = Math.max(campH - (d - FLAT_R), Math.min(campH + (d - FLAT_R), h));
        for (let y = 0; y <= h; y++) {
          let b = Block.Stone;
          if (y === h) b = h <= 7 ? Block.Sand : Block.Grass;
          else if (y > h - 3) b = Block.Dirt;
          this.set(x, y, z, b);
        }
      }
    }
    for (let x = 3; x < this.sx - 3; x++) {
      for (let z = 3; z < this.sz - 3; z++) {
        if (hash3(x, 1, z, seed) > gen.treeChance) continue;
        if (Math.hypot(x - this.sx / 2, z - this.sz / 2) < CLEARING_R) continue; // open clearing
        const base = this.heightAt(x, z);
        if (this.get(x, base, z) !== Block.Grass) continue;
        if (this.trees.some((t) => Math.abs(t.x - x) < gen.treeGap && Math.abs(t.z - z) < gen.treeGap)) continue;
        const height = gen.treeH[0] + Math.floor(hash3(x, 2, z, seed) * (gen.treeH[1] - gen.treeH[0] + 1));
        this.plantTree(x, base + 1, z, height);
        this.trees.push({ x, z, base: base + 1, height });
      }
    }
    this.placeRocks(seed);
    this.placeBushes(seed);
  }

  /** Berry bushes: single leaf blocks on the ground (forest). */
  private placeBushes(seed: number): void {
    if (!this.gen.bushChance) return;
    for (let x = 2; x < this.sx - 2; x++) for (let z = 2; z < this.sz - 2; z++) {
      if (hash3(x, 9, z, seed) > this.gen.bushChance) continue;
      if (Math.hypot(x - this.sx / 2, z - this.sz / 2) < CLEARING_R - 2) continue;
      const base = this.heightAt(x, z);
      if (this.get(x, base, z) !== Block.Grass || this.get(x, base + 1, z) !== Block.Air) continue;
      if ([...this.trees, ...this.rocks, ...this.bushes].some((t) => Math.abs(t.x - x) < 2 && Math.abs(t.z - z) < 2)) continue;
      this.set(x, base + 1, z, Block.Leaves);
      this.bushes.push({ x, z, base: base + 1, height: 1 });
    }
  }

  private placeRocks(seed: number): void {
    for (let x = 2; x < this.sx - 2; x++) for (let z = 2; z < this.sz - 2; z++) {
      if (hash3(x, 5, z, seed) > this.gen.rockChance) continue;
      if (Math.hypot(x - this.sx / 2, z - this.sz / 2) < CLEARING_R) continue;
      const base = this.heightAt(x, z);
      if (this.get(x, base, z) !== Block.Grass || this.get(x, base + 1, z) !== Block.Air) continue;
      if ([...this.trees, ...this.rocks].some((t) => Math.abs(t.x - x) < 3 && Math.abs(t.z - z) < 3)) continue;
      const height = 1 + Math.floor(hash3(x, 6, z, seed) * 2);
      for (let i = 1; i <= height; i++) this.set(x, base + i, z, Block.Stone);
      this.rocks.push({ x, z, base: base + 1, height });
    }
  }

  /** Slide everything d rows toward z = 0 (the far rows become empty). The journey streams new land in this way. */
  shiftZ(d: number): void {
    const layer = this.sx * this.sz, row = this.sx;
    for (let y = 0; y < this.sy; y++) {
      const o = y * layer;
      this.data.copyWithin(o, o + d * row, o + layer);
      this.data.fill(0, o + layer - d * row, o + layer);
    }
    this.trees.length = 0; this.rocks.length = 0; this.bushes.length = 0;
  }

  /** Regrow a felled tree in its original spot (trunk + canopy). */
  regrow(t: Tree): void { this.plantTree(t.x, t.base, t.z, t.height); }

  private plantTree(x: number, y: number, z: number, h: number): void {
    const top = y + h - 1;
    for (let dy = -2; dy <= 1; dy++) {
      const r = dy >= 0 ? 1 : 2;
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && hash3(x + dx, top + dy, z + dz, 3) < 0.5) continue;
        if (this.get(x + dx, top + dy, z + dz) === Block.Air) this.set(x + dx, top + dy, z + dz, this.gen.leaves);
      }
    }
    for (let i = 0; i < h; i++) this.set(x, y + i, z, this.gen.log);
  }

  private solid(x: number, y: number, z: number): number {
    return this.get(x, y, z) === Block.Air ? 0 : 1;
  }

  buildGeometry(): THREE.BufferGeometry {
    const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let y = 0; y < this.sy; y++) for (let z = 0; z < this.sz; z++) for (let x = 0; x < this.sx; x++) {
      const b = this.get(x, y, z);
      if (b === Block.Air) continue;
      const tiles = TILES[b];
      const tint = 0.95 + hash3(x, y, z, 11) * 0.1;
      for (const f of FACES) {
        const ox = x + f.n[0], oy = y + f.n[1], oz = z + f.n[2];
        if (this.solid(ox, oy, oz)) continue;
        const axis = f.n[0] !== 0 ? 0 : f.n[1] !== 0 ? 1 : 2;
        const [ta, tb] = [0, 1, 2].filter((a) => a !== axis);
        const ao: number[] = [];
        const [u0, v0, u1, v1] = tileUV(tiles[f.key]);
        const start = pos.length / 3;
        for (const c of f.c) {
          const o = [ox, oy, oz];
          const da = [0, 0, 0], db = [0, 0, 0];
          da[ta] = c[ta] ? 1 : -1;
          db[tb] = c[tb] ? 1 : -1;
          const s1 = this.solid(o[0] + da[0], o[1] + da[1], o[2] + da[2]);
          const s2 = this.solid(o[0] + db[0], o[1] + db[1], o[2] + db[2]);
          const cr = this.solid(o[0] + da[0] + db[0], o[1] + da[1] + db[1], o[2] + da[2] + db[2]);
          const level = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
          ao.push(level);
          pos.push(x + c[0], y + c[1], z + c[2]);
          nor.push(f.n[0], f.n[1], f.n[2]);
          const shade = AO_LEVELS[level] * tint;
          col.push(shade, shade, shade);
          // Side faces: u runs horizontally, v = height, so grass edges stay on top.
          const cu = axis === 0 ? c[2] : c[0];
          const cv = axis === 1 ? c[2] : c[1];
          uv.push(u0 + (u1 - u0) * cu, v0 + (v1 - v0) * cv);
        }
        if (ao[0] + ao[2] < ao[1] + ao[3]) idx.push(start + 1, start + 2, start + 3, start + 1, start + 3, start);
        else idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }
}
