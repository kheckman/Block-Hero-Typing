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
  if (tier === 5) return symbolSentence(avoid); // the raw tier-5 list is code-like; build real sentences instead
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

/** Learning keys row by row: a word that drills the newest row (top row only at tier 1; bottom-row words at tier 2). */
const TOP = new Set('qwertyuiop'), BOTTOM = new Set('zxcvbnm');
const FOCUS: Partial<Record<TierId, string[]>> = {
  1: POOLS[1].filter((w) => [...w].every((c) => TOP.has(c))),
  2: POOLS[2].filter((w) => /^[a-z]+$/.test(w) && [...w].some((c) => BOTTOM.has(c))),
};
export function focusWord(tier: TierId): string | null {
  const pool = FOCUS[tier];
  return pool && pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

export type Activity = 'gather' | 'craft' | 'combat';

function pick<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }

/**
 * Activity decides the kind of text; tier decides how hard it is.
 * gather = single words, craft = phrases/sentences, combat = short bursts.
 */
export function promptFor(activity: Activity, tier: TierId, weakKeys: string[] = [], avoid?: string, words = 3): string {
  if (tier <= 2) {
    if (activity === 'craft') {
      return Array.from({ length: words }, () => pickPrompt(tier, weakKeys)).join(' ');
    }
    return pickPrompt(tier, weakKeys, avoid);
  }
  if (activity === 'craft') {
    if (words <= 1) return promptFor('gather', tier, weakKeys, avoid);
    // Short sentence for small crafts, longer ones for big crafts.
    const maxWords = words * 2 + 1;
    if (tier === 5) return symbolSentence(avoid); // never the raw code-like list
    const short = POOLS[tier].filter((x) => x.split(' ').length <= maxWords && x !== avoid);
    return short.length ? short[Math.floor(Math.random() * short.length)] : pickPrompt(tier, weakKeys, avoid);
  }
  return singleWord(activity, tier);
}

/** Multi-word phrase: real sentences from the tier pool once punctuation is in play. */
export function phraseFor(tier: TierId, words: number, weakKeys: string[] = []): string {
  if (tier >= 3) return pickPrompt(tier, weakKeys);
  return Array.from({ length: words }, () => pickPrompt(tier, weakKeys)).join(' ');
}

const capWord = (w: string) => w[0].toUpperCase() + w.slice(1);
const num = () => 2 + Math.floor(Math.random() * 98);

/** One word that mixes in everything unlocked so far (capitals, then numbers, then a single clean symbol). */
function singleWord(activity: Activity, tier: TierId): string {
  const w = pick(ACTIVITY_WORDS[activity]);
  const opts: (() => string)[] = [() => w, () => capWord(w)];
  if (tier >= 3) opts.push(() => capWord(w), () => `${capWord(w)}!`);
  if (tier >= 4) opts.push(() => `${w} ${num()}`, () => `${capWord(w)} ${num()}`);
  if (tier >= 5) opts.push(() => `${capWord(w)} & ${pick(ACTIVITY_WORDS[activity])}`, () => `"${capWord(w)}!"`, () => `${num()}% ${w}`, () => `${capWord(w)} (${num()})`);
  return pick(opts)();
}

/** A natural sentence (from the sentence/number lists) with one or two everyday symbols added. */
function symbolSentence(avoid?: string): string {
  const base = [...POOLS[3], ...POOLS[4]];
  // Natural-looking symbol use; at most one change to a number per sentence.
  const numOps: ((x: string) => string)[] = [(x) => x.replace(/ (\d+) /, ' #$1 '), (x) => x.replace(/ (\d+) /, ' $1+ ')];
  const ops: ((x: string) => string)[] = [
    (x) => x.replace(/ and /, ' & '),
    (x) => `${pick(['Tip:', 'Note:', 'Quest:', 'Map:'])} ${x}`,
    (x) => x.replace(/([.!?])$/, ` (${pick(['quickly', 'again', 'at dawn', 'before dark', 'with care'])})$1`),
    (x) => x.replace(/\.$/, '!'),
    pick(numOps),
  ];
  for (let tries = 0; tries < 8; tries++) {
    let t = pick(base);
    let changed = 0;
    for (const op of [...ops].sort(() => Math.random() - 0.5)) {
      const n = op(t);
      if (n !== t) { t = n; if (++changed >= 2) break; }
    }
    if (changed && t !== avoid) return t;
  }
  return pick(base);
}
