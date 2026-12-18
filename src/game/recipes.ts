export interface Recipe {
  id: string;
  name: string;
  detail: string;
  cost: Record<string, number>;
  gives: Record<string, number>;
  tool?: boolean;      // one-time unlock
  needs?: string[];    // tools/stations required first
  heal?: number;       // consumable: restores HP
  atFire?: boolean;    // made at the campfire instead of the workbench
  words: number;       // how much typing it takes (simple things are short)
  area?: string;       // only craftable in this area (stronger tools from that area's wood)
}

export const RECIPES: Recipe[] = [
  { id: 'bench', words: 2, name: 'Workbench', detail: 'Placed at camp. Needed to craft tools.', cost: { wood: 4 }, gives: {}, tool: true, atFire: true },
  { id: 'pickaxe', words: 2, name: 'Timber Pick', detail: 'Lets you mine stone.', cost: { wood: 3 }, gives: {}, tool: true, needs: ['bench'] },
  { id: 'sword', words: 3, name: 'Flint Blade', detail: 'Doubles your damage at night.', cost: { wood: 2, stone: 3 }, gives: {}, tool: true, needs: ['bench', 'pickaxe'] },
  { id: 'axe2', words: 2, name: 'Forest Axe', detail: 'Chops forest trees at full speed.', cost: { wood: 5 }, gives: {}, tool: true, needs: ['bench'], area: 'forest' },
  { id: 'sword2', words: 3, name: 'Forest Blade', detail: 'Hits harder than the Flint Blade.', cost: { wood: 3, stone: 3 }, gives: {}, tool: true, needs: ['bench', 'pickaxe'], area: 'forest' },
  { id: 'torch', words: 1, name: 'Torch ×4', detail: 'Light for the dark (used later).', cost: { wood: 1, stone: 1 }, gives: { torch: 4 }, needs: ['bench'] },
  { id: 'jam', words: 1, name: 'Berry Jam', detail: 'Eat at the fire: +20 HP.', cost: { berries: 3 }, gives: {}, heal: 20, atFire: true },
  { id: 'roast', words: 1, name: 'Roast Sunroot', detail: 'Eat at the fire: +35 HP.', cost: { sunroot: 1, wood: 1 }, gives: {}, heal: 35, atFire: true },
];

const NAMES: Record<string, string> = { bench: 'Workbench', pickaxe: 'Timber Pick' };

/** Why a recipe can't be made right now, or null if it can. */
export function whyNot(r: Recipe, inv: Record<string, number>, tools: Set<string>): string | null {
  if (r.tool && tools.has(r.id)) return 'Already made';
  const missingTool = r.needs?.find((n) => !tools.has(n));
  if (missingTool) return `Needs a ${NAMES[missingTool] ?? missingTool} first`;
  const short = Object.entries(r.cost).filter(([k, n]) => (inv[k] ?? 0) < n);
  if (short.length) return `Need ${short.map(([k, n]) => `${n - (inv[k] ?? 0)} more ${k}`).join(', ')}`;
  return null;
}

export function canCraft(r: Recipe, inv: Record<string, number>, tools: Set<string>): boolean {
  return whyNot(r, inv, tools) === null;
}
