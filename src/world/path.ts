// Grid pathfinding on the voxel surface: A* over (x, z) cells, 8 directions, no corner cutting,
// max 1-block climb or 2-block drop, no water, no trunks/rocks/blocked cells.
import { Block, type VoxelWorld } from './voxel';
import { WATER_Y } from './decor';

export interface Cell { x: number; z: number }

export class PathGrid {
  /** Extra blocked cells (e.g. the campfire). */
  readonly blocked = new Set<number>();
  constructor(private world: VoxelWorld) {}

  key(x: number, z: number): number { return x * 4096 + z; }

  /** Feet height (y of the air block the player stands in), or null if not standable. */
  stand(x: number, z: number): number | null {
    const w = this.world;
    if (x < 0 || z < 0 || x >= w.sx || z >= w.sz || this.blocked.has(this.key(x, z))) return null;
    const h = w.heightAt(x, z);
    if (h + 1 < WATER_Y) return null;
    const feet = w.get(x, h + 1, z), head = w.get(x, h + 2, z);
    const open = (b: Block) => b === Block.Air || b === Block.Door;
    if (!open(feet) || (!open(head) && head !== Block.Leaves && head !== Block.ElderLeaves)) return null;
    if (w.rocks.some((r) => r.x === x && r.z === z)) return null;
    return h + 1;
  }

  private canStep(bx: number, bz: number, ha: number): number | null {
    const hb = this.stand(bx, bz);
    if (hb === null || hb - ha > 1 || ha - hb > 2) return null;
    return hb;
  }

  /** Can you walk straight from a to b? Every cell under a wide line must be standable with small steps. */
  private straight(a: Cell, b: Cell): boolean {
    const dx = b.x - a.x, dz = b.z - a.z, n = Math.ceil(Math.hypot(dx, dz) * 4);
    let prevH = this.stand(a.x, a.z);
    if (prevH === null) return false;
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = a.x + 0.5 + dx * t, z = a.z + 0.5 + dz * t;
      for (const [ox, oz] of [[0, 0], [0.3, 0.3], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3]]) {
        const h = this.stand(Math.floor(x + ox), Math.floor(z + oz));
        if (h === null || Math.abs(h - prevH) > 1) return false;
      }
      prevH = this.stand(Math.floor(x), Math.floor(z))!;
    }
    return true;
  }
  /** Shorten a grid path to straight runs (no zig-zag): keep only the turns that are really needed. */
  smooth(start: Cell, path: Cell[]): Cell[] {
    if (path.length < 2) return path;
    const out: Cell[] = [];
    let from = start, i = 0;
    while (i < path.length) {
      let j = path.length - 1;
      while (j > i && !this.straight(from, path[j])) j--;
      out.push(path[j]);
      from = path[j]; i = j + 1;
    }
    return out;
  }

  /** Nearest standable cell to (x, z) by expanding rings. */
  nearestStandable(x: number, z: number, maxR = 6): Cell | null {
    for (let r = 0; r <= maxR; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      if (this.stand(x + dx, z + dz) !== null) return { x: x + dx, z: z + dz };
    }
    return null;
  }

  /** A* from start to the closest of several goal cells. Returns cells (excluding start) or null. */
  find(start: Cell, goals: Cell[], maxNodes = 6000): Cell[] | null {
    const goalSet = new Set(goals.filter((g) => this.stand(g.x, g.z) !== null).map((g) => this.key(g.x, g.z)));
    if (!goalSet.size) return null;
    const s = this.stand(start.x, start.z) !== null ? start : this.nearestStandable(start.x, start.z, 2);
    if (!s) return null;
    const sk = this.key(s.x, s.z);
    if (goalSet.has(sk)) return [s];
    const gl = goals.filter((g) => goalSet.has(this.key(g.x, g.z)));
    const hfn = (x: number, z: number) => Math.min(...gl.map((g) => Math.hypot(g.x - x, g.z - z)));
    const open: { k: number; x: number; z: number; f: number }[] = [{ k: sk, x: s.x, z: s.z, f: hfn(s.x, s.z) }];
    const g = new Map<number, number>([[sk, 0]]);
    const came = new Map<number, number>();
    const closed = new Set<number>();
    let n = 0;
    while (open.length && n++ < maxNodes) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (closed.has(cur.k)) continue;
      closed.add(cur.k);
      if (goalSet.has(cur.k)) {
        const out: Cell[] = [];
        for (let k: number | undefined = cur.k; k !== undefined && k !== sk; k = came.get(k)) out.push({ x: Math.floor(k / 4096), z: k % 4096 });
        return out.reverse();
      }
      const hc = this.stand(cur.x, cur.z)!;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        if (!dx && !dz) continue;
        const nx = cur.x + dx, nz = cur.z + dz, nk = this.key(nx, nz);
        if (closed.has(nk)) continue;
        if (this.canStep(nx, nz, hc) === null) continue;
        // Diagonals need both side cells walkable (no squeezing past trunk corners).
        if (dx && dz && (this.stand(cur.x + dx, cur.z) === null || this.stand(cur.x, cur.z + dz) === null)) continue;
        const ng = g.get(cur.k)! + (dx && dz ? 1.414 : 1);
        if (ng >= (g.get(nk) ?? Infinity)) continue;
        g.set(nk, ng);
        came.set(nk, cur.k);
        open.push({ k: nk, x: nx, z: nz, f: ng + hfn(nx, nz) });
      }
    }
    return null;
  }
}

/** The four side cells next to a block column (where you stand to work on it). */
export function sides(x: number, z: number): Cell[] {
  return [{ x: x + 1, z }, { x: x - 1, z }, { x, z: z + 1 }, { x, z: z - 1 }];
}
