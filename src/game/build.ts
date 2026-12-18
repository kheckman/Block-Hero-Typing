// Camp wall: a square ring around the campfire, built one 2-high section per typed phrase.
import { Block, type VoxelWorld } from '../world/voxel';

export const WALL_R = 4;
export interface WallCell { x: number; z: number; gate: boolean }
export interface WallMaterial { id: 'timber' | 'stone' | 'elder'; name: string; block: Block; cost: Record<string, number>; hp: number }

export const MATERIALS: WallMaterial[] = [
  { id: 'timber', name: 'Timber Wall', block: Block.Plank, cost: { wood: 2 }, hp: 2 },
  { id: 'stone', name: 'Upgrade to Stone', block: Block.Brick, cost: { stone: 2 }, hp: 5 }, // turns a timber section into stone
  { id: 'elder', name: 'Elderwood Wall', block: Block.ElderWall, cost: { wood: 3 }, hp: 4 },
];

export const WALL_HP: Partial<Record<Block, number>> = { [Block.Plank]: 2, [Block.Brick]: 5, [Block.Door]: 3, [Block.ElderWall]: 4 };

/** Ring cells ordered from the south gate around the camp. */
export function wallPlan(cx: number, cz: number): WallCell[] {
  const cells: WallCell[] = [];
  for (let dx = -WALL_R; dx <= WALL_R; dx++) for (let dz = -WALL_R; dz <= WALL_R; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== WALL_R) continue;
    cells.push({ x: cx + dx, z: cz + dz, gate: dx === 0 && dz === WALL_R });
  }
  const ang = (c: WallCell) => (Math.atan2(c.x - cx, c.z - cz) + Math.PI * 2) % (Math.PI * 2);
  return cells.sort((a, b) => (a.gate ? -1 : b.gate ? 1 : ang(a) - ang(b)));
}

/** First cell that still needs a wall (skips trees/rocks in the way). */
export function nextWallCell(world: VoxelWorld, plan: WallCell[]): WallCell | null {
  for (const c of plan) {
    const y = world.heightAt(c.x, c.z) + 1;
    const b = world.get(c.x, y, c.z);
    if (b === Block.Air) return c;
  }
  return null;
}

/** First timber section that can be upgraded to stone. */
export function nextUpgradeCell(world: VoxelWorld, plan: WallCell[]): WallCell | null {
  for (const c of plan) if (!c.gate && world.get(c.x, world.heightAt(c.x, c.z) + 1, c.z) === Block.Plank) return c;
  return null;
}

export function builtCount(world: VoxelWorld, plan: WallCell[]): number {
  return plan.filter((c) => world.get(c.x, world.heightAt(c.x, c.z) + 1, c.z) !== Block.Air).length;
}
