// Sunroot farming (original crop): plots in a ring between the campfire and the wall.
// Each typed word does the most useful job: harvest > water > till+plant.
import * as THREE from 'three';
import { Block, type VoxelWorld } from '../world/voxel';

export const GROW_MS = 40_000; // active time per stage while watered
export const RIPE = 3;

export interface Plot { x: number; z: number; stage: number; watered: boolean; growMs: number }
export type FarmTask = { plot: Plot | { x: number; z: number }; action: 'harvest' | 'water' | 'plant' };

const iconTex = new Map<string, THREE.CanvasTexture>();
function iconTexture(emoji: string): THREE.CanvasTexture {
  let t = iconTex.get(emoji);
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(20,24,32,.85)'; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
    g.font = '40px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(emoji, 32, 35);
    t = new THREE.CanvasTexture(c); iconTex.set(emoji, t);
  }
  return t;
}

export class Farm {
  readonly plots: Plot[] = [];
  readonly cells: { x: number; z: number }[] = [];
  private meshes = new Map<string, THREE.Group>();
  private emptyIcons: THREE.Sprite[] = [];
  private visible = true;

  /** Dig both rows (once you have seeds). Returns true if anything changed. */
  dig(): boolean {
    let changed = false;
    for (const c of this.cells) {
      const h = this.world.heightAt(c.x, c.z);
      if (this.world.get(c.x, h + 1, c.z) === Block.Air && this.world.get(c.x, h, c.z) !== Block.Farmland) { this.world.edit(c.x, h, c.z, Block.Farmland); changed = true; }
    }
    return changed;
  }

  /** 🌱 over the next few empty plots (only while you have seeds to plant). */
  showEmpty(on: boolean, n = 3): void {
    if (!this.emptyIcons.length) for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture('🌱'), depthTest: false }));
      s.scale.set(0.55, 0.55, 1); s.renderOrder = 5; s.visible = false;
      this.scene.add(s); this.emptyIcons.push(s);
    }
    const taken = new Set(this.plots.map((p) => this.key(p.x, p.z)));
    const dug = (c: { x: number; z: number }) => this.world.get(c.x, this.world.heightAt(c.x, c.z), c.z) === Block.Farmland;
    const free = on && this.visible ? this.cells.filter((c) => !taken.has(this.key(c.x, c.z)) && dug(c)).slice(0, n) : [];
    this.emptyIcons.forEach((s, i) => {
      const c = free[i];
      s.visible = !!c;
      if (c) { s.position.set(c.x + 0.5, this.world.heightAt(c.x, c.z) + 1.9, c.z + 0.5); s.userData.baseY = s.position.y; }
    });
  }

  constructor(private scene: THREE.Scene, private world: VoxelWorld, cx: number, cz: number, saved?: Plot[]) {
    // Two straight rows of 4 beside the fire (no walking around the ring). Dug when farming starts (see dig()).
    for (const dz of [-3, -2]) for (let dx = -3; dx <= 0; dx++) this.cells.push({ x: cx + dx, z: cz + dz });
    for (const p of saved ?? []) { this.plots.push({ ...p }); this.sync(p); }
  }

  private key(x: number, z: number) { return `${x},${z}`; }
  plotAt(x: number, z: number) { return this.plots.find((p) => p.x === x && p.z === z) ?? null; }

  /** Cells usable for planting: flat ground with air above. */
  private usable(x: number, z: number): boolean {
    const h = this.world.heightAt(x, z);
    const g = this.world.get(x, h, z);
    return (g === Block.Grass || g === Block.Dirt || g === Block.Farmland || g === Block.Sand) && this.world.get(x, h + 1, z) === Block.Air;
  }

  /** Next plot for one specific job. */
  nextFor(action: FarmTask['action'], seeds: number, from?: { x: number; z: number }): FarmTask | null {
    // Closest job first (not the order plants changed), so you don't zig-zag across the farm.
    const near = <T extends { x: number; z: number }>(l: T[]) => (from ? [...l].sort((a, b) => (a.x - from.x) ** 2 + (a.z - from.z) ** 2 - ((b.x - from.x) ** 2 + (b.z - from.z) ** 2)) : l);
    if (action === 'harvest') { const p = near(this.plots.filter((q) => q.stage >= RIPE))[0]; return p ? { plot: p, action } : null; }
    if (action === 'water') { const p = near(this.plots.filter((q) => q.stage < RIPE && !q.watered))[0]; return p ? { plot: p, action } : null; }
    if (seeds <= 0) return null;
    const free = near(this.cells.filter((c) => !this.plotAt(c.x, c.z) && this.usable(c.x, c.z)))[0];
    return free ? { plot: free, action } : null;
  }

  next(seeds: number): FarmTask | null {
    const ripe = this.plots.find((p) => p.stage >= RIPE);
    if (ripe) return { plot: ripe, action: 'harvest' };
    const dry = this.plots.find((p) => p.stage < RIPE && !p.watered);
    if (dry) return { plot: dry, action: 'water' };
    if (seeds > 0) {
      const free = this.cells.find((c) => !this.plotAt(c.x, c.z) && this.usable(c.x, c.z));
      if (free) return { plot: free, action: 'plant' };
    }
    return null;
  }

  /** Apply a finished task. Returns harvested sunroot and seeds. */
  apply(t: FarmTask): { sunroot: number; seeds: number; tilled: boolean } {
    const out = { sunroot: 0, seeds: 0, tilled: false };
    if (t.action === 'plant') {
      const h = this.world.heightAt(t.plot.x, t.plot.z);
      if (this.world.get(t.plot.x, h, t.plot.z) !== Block.Farmland) { this.world.edit(t.plot.x, h, t.plot.z, Block.Farmland); out.tilled = true; }
      const p: Plot = { x: t.plot.x, z: t.plot.z, stage: 0, watered: false, growMs: 0 };
      this.plots.push(p);
      out.seeds = -1;
      this.sync(p);
    } else if (t.action === 'water') {
      const p = t.plot as Plot;
      p.watered = true;
      this.sync(p);
    } else {
      const p = t.plot as Plot;
      out.sunroot = 2 + (Math.random() < 0.4 ? 1 : 0);
      out.seeds = 1; // exactly one to replant (the rows stay full, no extra seeds)
      this.plots.splice(this.plots.indexOf(p), 1);
      this.sync(p, true);
    }
    return out;
  }

  /** Grow watered crops by active play time. */
  grow(dtMs: number, holdRipe = false): void {
    for (const p of this.plots) {
      if (!p.watered || p.stage >= RIPE) continue;
      p.growMs += dtMs;
      if (p.growMs >= GROW_MS) {
        if (holdRipe && p.stage === RIPE - 1) { p.growMs = GROW_MS; continue; } // waits until the harvest lesson can start
        p.stage++; p.growMs = 0; p.watered = false; this.sync(p);
      }
    }
  }

  get ripeCount() { return this.plots.filter((p) => p.stage >= RIPE).length; }

  setVisible(v: boolean): void { this.visible = v; for (const g of this.meshes.values()) g.visible = v; if (!v) this.showEmpty(false); }

  /** Bob the floating 💧 / 🧺 icons over crops that need something. */
  animate(t: number): void {
    for (const g of this.meshes.values()) { const n = g.getObjectByName('need'); if (n?.visible) n.position.y = 1.3 + Math.sin(t / 300 + g.position.x) * 0.12; }
    for (const s of this.emptyIcons) if (s.visible) s.position.y = (s.userData.baseY ?? s.position.y) + Math.sin(t / 300 + s.position.x) * 0.12;
  }

  private sync(p: Plot, remove = false): void {
    const k = this.key(p.x, p.z);
    let g = this.meshes.get(k);
    if (remove) { if (g) { this.scene.remove(g); this.meshes.delete(k); } return; }
    if (!g) {
      g = new THREE.Group();
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x5fae4a });
      for (let i = 0; i < 3; i++) {
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.04), leafMat);
        leaf.position.y = 0.25; leaf.rotation.y = (i * Math.PI) / 3; leaf.rotation.z = (i - 1) * 0.35;
        leaf.castShadow = true;
        g.add(leaf);
      }
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.34), new THREE.MeshLambertMaterial({ color: 0xf0a43a }));
      bulb.name = 'bulb'; bulb.position.y = 0.1;
      g.add(bulb);
      const need = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture('💧'), depthTest: false }));
      need.name = 'need'; need.scale.set(0.55, 0.55, 1); need.position.y = 1.3; need.renderOrder = 5;
      g.add(need);
      g.position.set(p.x + 0.5, this.world.heightAt(p.x, p.z) + 1, p.z + 0.5);
      this.scene.add(g);
      this.meshes.set(k, g);
    }
    const s = 0.35 + Math.min(p.stage, RIPE) * 0.28;
    g.children.forEach((c) => { if (c.name !== 'bulb' && c.name !== 'need') c.scale.set(1, s, 1); });
    const need = g.getObjectByName('need') as THREE.Sprite;
    const ripe = p.stage >= RIPE, thirsty = !ripe && !p.watered;
    need.visible = ripe || thirsty;
    if (need.visible) need.material.map = iconTexture(ripe ? '🧺' : '💧');
    g.getObjectByName('bulb')!.visible = p.stage >= RIPE;
    const leaf = (g.children[0] as THREE.Mesh).material as THREE.MeshLambertMaterial;
    leaf.color.setHex(p.watered || p.stage >= RIPE ? 0x5fae4a : 0xa3a34a); // yellowish = thirsty
  }
}

// ---------- Tree seeds: replant felled trees ----------
export const SAPLING_MS = 50_000; // per stage, 2 stages
export interface Sapling { x: number; z: number; stage: number; growMs: number }

export class Nursery {
  readonly saplings: Sapling[] = [];
  private meshes = new Map<string, THREE.Group>();
  constructor(private scene: THREE.Scene, private world: VoxelWorld, saved?: Sapling[]) {
    for (const s of saved ?? []) { this.saplings.push({ ...s }); this.sync(s); }
  }
  has(x: number, z: number) { return this.saplings.some((s) => s.x === x && s.z === z); }
  setVisible(v: boolean): void { for (const g of this.meshes.values()) g.visible = v; }

  plant(x: number, z: number): void {
    const s = { x, z, stage: 0, growMs: 0 };
    this.saplings.push(s);
    this.sync(s);
  }

  /** Returns saplings that just became full trees (caller regrows them in the world). */
  grow(dtMs: number): Sapling[] {
    const done: Sapling[] = [];
    for (const s of [...this.saplings]) {
      s.growMs += dtMs;
      if (s.growMs < SAPLING_MS) continue;
      s.growMs = 0; s.stage++;
      if (s.stage >= 2) { done.push(s); this.saplings.splice(this.saplings.indexOf(s), 1); this.sync(s, true); }
      else this.sync(s);
    }
    return done;
  }

  private sync(s: Sapling, remove = false): void {
    const k = `${s.x},${s.z}`;
    let g = this.meshes.get(k);
    if (remove) { if (g) { this.scene.remove(g); this.meshes.delete(k); } return; }
    if (!g) {
      g = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 0.12), new THREE.MeshLambertMaterial({ color: 0x6b4a2b }));
      stem.position.y = 0.3;
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.4, 0.45), new THREE.MeshLambertMaterial({ color: 0x4b8f3f }));
      top.position.y = 0.75;
      stem.castShadow = top.castShadow = true;
      g.add(stem, top);
      g.position.set(s.x + 0.5, this.world.heightAt(s.x, s.z) + 1, s.z + 0.5);
      this.scene.add(g);
      this.meshes.set(k, g);
    }
    g.scale.setScalar(0.6 + s.stage * 0.6);
  }
}
