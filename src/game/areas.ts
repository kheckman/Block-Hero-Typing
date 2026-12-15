// Areas of the world. Each is its own generated map with its own saved changes.
// Learning mode: every unlocked area adds one typing step. Nights always happen at the Meadow camp.
import { Block, MEADOW_GEN, type GenParams } from '../world/voxel';

export type AreaId = 'meadow' | 'forest';

export interface Area {
  id: AreaId;
  name: string;
  icon: string;
  blurb: string;
  seedOffset: number;
  gen: GenParams;
  wood: string;          // inventory key chopping gives here
  fog: [number, number]; // near/far as a fraction of the map size
}

export const AREAS: Record<AreaId, Area> = {
  meadow: { id: 'meadow', name: 'Meadow Camp', icon: '🏕️', blurb: 'Home: the fire, the farm and the wall.', seedOffset: 0, gen: MEADOW_GEN, wood: 'wood', fog: [0.6, 1.6] },
  forest: {
    id: 'forest', name: 'Whispering Forest', icon: '🌲', blurb: 'Tall elderwood trees and berry bushes.',
    seedOffset: 1000, wood: 'elderwood', fog: [0.35, 1.1],
    gen: { treeChance: 0.045, treeH: [6, 8], treeGap: 3, rockChance: 0.004, bushChance: 0.03, log: Block.ElderLog, leaves: Block.ElderLeaves, hills: 10 },
  },
};

/** Order the areas unlock in (future: caverns, ridge, shore, ashlands, roost). */
export const AREA_ORDER: AreaId[] = ['meadow', 'forest'];
