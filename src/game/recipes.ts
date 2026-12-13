export interface Recipe {
  id: string;
  name: string;
  cost: Record<string, number>;
  gives: Record<string, number>;
  tool?: boolean; // one-time unlock
  needs?: string;
}

export const RECIPES: Recipe[] = [
  { id: 'pickaxe', name: 'Timber Pick', cost: { wood: 3 }, gives: {}, tool: true },
  { id: 'torch', name: 'Torch ×4', cost: { wood: 1, stone: 1 }, gives: { torch: 4 }, needs: 'pickaxe' },
  { id: 'sword', name: 'Flint Blade', cost: { wood: 2, stone: 3 }, gives: {}, tool: true, needs: 'pickaxe' },
];

export function canCraft(r: Recipe, inv: Record<string, number>, tools: Set<string>): boolean {
  if (r.tool && tools.has(r.id)) return false;
  if (r.needs && !tools.has(r.needs)) return false;
  return Object.entries(r.cost).every(([k, n]) => (inv[k] ?? 0) >= n);
}
