// Content pools: content/words.json (original text drafted by Gemini, cleaned and
// letter-checked per tier from content/words-pack-1.json). Edit words.json to change content.

import type { TierId } from './adaptive';
import data from '../../content/words.json';

type TierEntry = { words?: string[]; sentences?: string[] };
const tiers = data.tiers as Record<string, TierEntry>;
const POOLS = Object.fromEntries(
  Object.entries(tiers).map(([k, v]) => [Number(k), v.words ?? v.sentences ?? []]),
) as Record<TierId, string[]>;

export const ACTIVITY_WORDS = data.activities as Record<'gather' | 'craft' | 'combat', string[]>;

/** Pick a prompt for the tier, preferring items that exercise weak keys. */
export function pickPrompt(tier: TierId, weakKeys: string[] = [], avoid?: string): string {
  const pool = POOLS[tier].filter((w) => w !== avoid);
  const weighted = pool.map((w) => {
    const hits = weakKeys.reduce((n, k) => n + (w.toLowerCase().includes(k) ? 1 : 0), 0);
    return { w, weight: 1 + hits * 2 };
  });
  const total = weighted.reduce((s, x) => s + x.weight, 0);
  let r = Math.random() * total;
  for (const x of weighted) {
    r -= x.weight;
    if (r <= 0) return x.w;
  }
  return pool[0];
}

export type Activity = 'gather' | 'craft' | 'combat';
const SYMBOLS = ['[', ']', '(', ')', '#', '+', '='];

function pick<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }

/**
 * Activity decides the kind of text; tier decides how hard it is.
 * gather = single words, craft = phrases/sentences, combat = short bursts.
 */
export function promptFor(activity: Activity, tier: TierId, weakKeys: string[] = [], avoid?: string): string {
  if (tier <= 2) {
    if (activity === 'craft') {
      return [0, 1, 2].map(() => pickPrompt(tier, weakKeys)).join(' ');
    }
    return pickPrompt(tier, weakKeys, avoid);
  }
  if (activity === 'craft') return pickPrompt(tier, weakKeys, avoid);
  const w = pick(ACTIVITY_WORDS[activity]);
  if (tier === 3) return w[0].toUpperCase() + w.slice(1);
  if (tier === 4) return `${w} ${2 + Math.floor(Math.random() * 98)}`;
  const s = pick(SYMBOLS);
  return s === '[' ? `[${w}]` : s === '(' ? `(${w})` : `${w}${s}${Math.floor(Math.random() * 10)}`;
}
