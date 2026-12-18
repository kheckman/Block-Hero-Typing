// Starter quest line (original characters). Event-driven counters; quests auto-advance.
export type QuestEvent = 'wood' | 'stone' | 'craft' | 'build' | 'plant' | 'harvest' | 'kill' | 'night' | 'water' | 'tree' | 'menu' | 'fell' | 'travel' | 'elderwood' | 'berries' | 'pick';
export type Giver = 'Wren' | 'Brannoc' | 'Pip' | 'Guide Book';

export interface QuestState { wood: number; creaturesToNight4: number; tools: Set<string>; wallBuilt: number; isNight: boolean; nightInS: number; seeds: number; plots: number; thirsty: number; ripe: number }

export interface Quest {
  id: string;
  giver: Giver;
  title: string;
  intro: string;   // said when the quest starts
  outro: string;   // said when it's done
  event?: QuestEvent;
  detail?: string; // e.g. craft id to match
  n: number;
  has?: (s: QuestState) => number; // progress from game state instead of events
  reward?: Record<string, number>;
  gift?: Record<string, number>; // handed over when the quest starts
  noPin?: boolean; // don't keep the intro pinned on screen
  unlock?: string; // area unlocked when this quest starts
  giveTool?: string; // item handed over when the quest starts (e.g. the Guide Book)
  /** Goal decided when the quest starts (overrides n). */
  goal?: (s: QuestState) => number;
  status?: (s: QuestState) => string; // custom progress text
  /** Live instruction that replaces the intro as the situation changes. */
  remind?: (s: QuestState) => string;
  /** Quest waits (showing remind) until this is true, then gives its intro + walkthrough. */
  when?: (s: QuestState) => boolean;
  /** Menu walkthrough shown when the quest starts: freeze, big TAB key, then guided keys. */
  guide?: { tab: string; item?: string; say?: string }[];
}

export const QUESTS: Quest[] = [
  { id: 'plant', guide: [{ tab: 'Farm', say: '🌱 Farm: grow food!' }, { tab: 'Farm', item: 'plant', say: '🌱 Plant' }], giver: 'Pip', title: 'Plant 3 Sunroot seeds', n: 3, event: 'plant',
    gift: { seeds: 3 },
    intro: 'Hi, I am Pip! A creature dropped these Sunroot seeds. Let’s plant them!',
    outro: 'Yay! Little sprouts!' },
  { id: 'water', remind: (s) => (s.plots === 0 ? 'Plant some Sunroot first (Farm → Plant Sunroot).'
      : s.thirsty > 0 ? 'Water your thirsty crops (yellow leaves).'
      : 'All watered! They will get thirsty again as they grow. Keep an eye on the leaves.'), guide: [{ tab: 'Farm', item: 'water', say: '💧 Water' }], giver: 'Pip', title: 'Water your crops 3 times', n: 3, event: 'water',
    intro: 'Yellow leaves need water. Water your crops!',
    outro: 'They love you already.' },
  { id: 'tree', guide: [{ tab: 'Farm', item: 'tree', say: '🌳 Plant a tree' }], giver: 'Wren', title: 'Replant a tree', n: 1, event: 'tree',
    intro: 'Trees drop tree seeds. Plant one where a tree used to be!',
    outro: 'Soon it will grow into a big tree!' },
  { id: 'blade', guide: [{ tab: 'Craft', item: 'craft:sword', say: '🗡️ Flint Blade' }], giver: 'Brannoc', title: 'Craft a Flint Blade', n: 1, has: (s) => (s.tools.has('sword') ? 1 : 0),
    intro: 'Make a Flint Blade. It hits twice as hard!',
    outro: 'Now that is a proper blade.' },
  { id: 'wall', guide: [{ tab: 'Build', say: '🧱 Build: protect camp!' }, { tab: 'Build', item: 'build:timber', say: '🧱 Timber Wall' }], giver: 'Wren', title: 'Build the gate and wall sections', n: 9, has: (s) => s.wallBuilt,
    goal: (s) => Math.min(32, Math.max(9, s.wallBuilt + Math.floor(s.wood / 2) + 3)), // counts sections already built // a bit more than your wood covers, so the lesson always hits running out
    intro: 'Build a wall around camp. The gate goes first!',
    outro: 'Nice wall! Let them claw at that while you type!', reward: { stone: 4 } },
  { id: 'harvest', when: (s) => s.ripe > 0, remind: (s) => (s.plots === 0 ? (s.seeds > 0 ? 'Plant your Sunroot seeds by the fire first (Farm → Plant Sunroot).' : 'You need Sunroot seeds. Creatures sometimes drop them at night.')
      : s.ripe > 0 ? 'Your Sunroot is ripe! Harvest it (Farm → Harvest).'
      : s.thirsty > 0 ? 'Some crops are thirsty (yellow leaves). Water them (Farm → Water crops).'
      : 'Your Sunroot is growing. Keep it watered until the orange tops show.'), guide: [{ tab: 'Farm', item: 'harvest', say: '🧺 Harvest' }], giver: 'Pip', title: 'Harvest 3 Sunroot', n: 3, event: 'harvest',
    intro: 'Your Sunroot is ripe! See the orange tops? Let’s harvest it!',
    outro: 'Roast them at the fire (Craft → Roast Sunroot) — they heal you right up!', reward: { seeds: 2 } },
  { id: 'hunt', giver: 'Wren', title: 'Defeat the night creatures', n: 15, event: 'kill',
    goal: (s) => Math.max(4, Math.min(15, Math.round(s.creaturesToNight4 * 0.85))), // done by the end of night 4
    noPin: true, intro: 'More monsters will be coming! Defeat them all!',
    outro: 'The creatures are afraid of you now! You are ready for the Whispering Forest.' },
  { id: 'forest', giver: 'Wren', title: 'Travel to the Whispering Forest', n: 1, event: 'travel', detail: 'forest', unlock: 'forest',
    guide: [{ tab: 'Camp', item: 'travel:forest', say: '🌲 Travel to the forest' }],
    giveTool: 'book',
    intro: 'Take this Guide Book. It will help you in new places. Go to the forest from the Camp tab.',
    outro: 'Welcome to the forest! Your fire and bench are ready.' },
  { id: 'axe2', giver: 'Guide Book', title: 'Craft a Forest Axe', n: 1, has: (s) => (s.tools.has('axe2') ? 1 : 0),
    guide: [{ tab: 'Craft', item: 'craft:axe2', say: '🪓 Forest Axe' }],
    intro: 'Only your axe, sword and this book came with you. Forest trees are tough! Make a Forest Axe at the bench.',
    outro: 'Now you can chop forest trees fast!' },
  { id: 'elder', giver: 'Guide Book', title: 'Chop 10 wood', n: 10, event: 'wood',
    intro: 'Forest trees are big and strong. Chop 10 wood.',
    outro: 'Elderwood walls are extra strong!' },
  { id: 'pick2', giver: 'Guide Book', title: 'Craft a Pickaxe', n: 1, has: (s) => (s.tools.has('pickaxe') ? 1 : 0),
    guide: [{ tab: 'Craft', item: 'craft:pickaxe', say: '⛏️ Pickaxe' }],
    intro: 'You need a new Pickaxe here to mine stone.', outro: 'Rocks grow back every morning.' },
  { id: 'berries', giver: 'Guide Book', title: 'Pick 6 berries', n: 6, event: 'berries',
    guide: [{ tab: 'Gather', item: 'pick', say: '🫐 Pick berries' }],
    intro: 'Berry bushes grow here. Pick 6 berries. They grow back in 2 days. Berry Jam heals!',
    outro: 'Cook Berry Jam at the campfire (Craft tab) when you are hurt.' },
  { id: 'elderwall', giver: 'Guide Book', title: 'Build 4 Elderwood Wall sections', n: 4, event: 'build', detail: 'elder',
    intro: 'Build 4 Elderwood Wall pieces to keep your camp safe.',
    outro: 'Now that is a wall!' },
  { id: 'sword2', giver: 'Guide Book', title: 'Craft a Forest Blade', n: 1, has: (s) => (s.tools.has('sword2') ? 1 : 0),
    guide: [{ tab: 'Craft', item: 'craft:sword2', say: '⚔️ Forest Blade' }],
    intro: 'Creatures here are tougher. Make a Forest Blade!', outro: 'That blade is sharp!' },
  { id: 'thorns', giver: 'Guide Book', title: 'Defeat 8 Thornsprites', n: 8, event: 'kill', detail: 'thornsprite',
    intro: 'Thornsprites zigzag. Watch closely! Defeat 8 of them.',
    outro: 'The forest is safe now. Something big sleeps in the caves below… (Coming soon!)' },
];

const byId = (id: string) => QUESTS.find((q) => q.id === id)!;
/** Skipped the tutorial: start a normal Day 1 (no gifts), with the workbench and tools first; seeds come from the first creature. */
export const SKIP_QUESTS: Quest[] = [
  { id: 'bench', giver: 'Brannoc', title: 'Build a Workbench', n: 1, has: (s) => (s.tools.has('bench') ? 1 : 0),
    guide: [{ tab: 'Craft', item: 'craft:bench', say: '🛠️ Workbench' }],
    intro: 'Chop some wood, then build a Workbench by the fire. Tools are made there!', outro: 'A fine bench!' },
  { id: 'pickaxe', giver: 'Brannoc', title: 'Craft a Pickaxe', n: 1, has: (s) => (s.tools.has('pickaxe') ? 1 : 0),
    guide: [{ tab: 'Craft', item: 'craft:pickaxe', say: '⛏️ Pickaxe' }],
    intro: 'Make a Pickaxe so you can mine stone.', outro: 'Now you can mine rocks!' },
  byId('blade'), byId('wall'),
  { ...byId('plant'), gift: undefined, when: (s) => s.seeds > 0, intro: 'A creature dropped some Sunroot seeds! Plant them by the fire.' },
  ...QUESTS.filter((q) => !['plant', 'blade', 'wall'].includes(q.id)),
];

export interface QuestSave { idx: number; progress: number; n?: number; skip?: boolean }

export class QuestLog {
  idx: number;
  progress: number;
  started = false;
  /** Goal for the current quest (from goal() at start, else the quest's n). */
  goalN: number | null = null;
  onSay: (who: Giver, text: string, kind: 'intro' | 'outro') => void = () => {};
  onReward: (r: Record<string, number>) => void = () => {};
  onGift: (r: Record<string, number>) => void = () => {};
  onBegin: (q: Quest) => void = () => {};
  /** Quests only start/finish when this is true (e.g. not mid-fight). */
  ready: () => boolean = () => true;

  readonly list: Quest[];
  constructor(saved?: QuestSave, skipped = false) {
    this.list = (saved ? !!saved.skip : skipped) ? SKIP_QUESTS : QUESTS; // older saves keep the original order
    this.idx = saved?.idx ?? 0;
    this.progress = saved?.progress ?? 0;
    // A loaded quest without a start condition is already under way.
    this.started = !!saved && !this.list[this.idx]?.when;
    this.goalN = saved?.n ?? null;
  }

  get current(): Quest | null { return this.list[this.idx] ?? null; }
  get done(): boolean { return this.idx >= this.list.length; }

  start(): void { const q = this.current; if (q) this.begin(q); }

  /** Set by the game so goal() can see the current situation when a quest begins. */
  stateNow: (() => QuestState) | null = null;

  private begin(q: Quest): void {
    this.started = true;
    this.goalN = q.goal && this.stateNow ? q.goal(this.stateNow()) : null;
    this.onSay(q.giver, q.intro, 'intro');
    if (q.gift) this.onGift(q.gift);
    this.onBegin(q);
  }

  emit(e: QuestEvent, n = 1, detail?: string): void {
    const q = this.current;
    if (!q || q.event !== e || (q.detail && q.detail !== detail)) return;
    this.progress += n;
  }

  /** Check completion (call after events and periodically). */
  check(s: QuestState): void {
    const q = this.current;
    if (!q || !this.ready()) return;
    if (!this.started) { if (q.when && q.when(s)) this.begin(q); return; } // waiting for its moment
    const p = q.has ? q.has(s) : this.progress;
    if (p < (this.goalN ?? q.n)) return;
    this.onSay(q.giver, q.outro, 'outro');
    if (q.reward) this.onReward(q.reward);
    this.idx++;
    this.progress = 0;
    this.started = false;
    this.goalN = null;
    const next = this.current;
    // Next quest begins shortly (or later, if it has a start condition — check() handles that).
    if (next && !next.when) {
      const tryBegin = () => { if (this.current !== next || this.started) return; if (this.ready()) this.begin(next); else setTimeout(tryBegin, 1000); };
      setTimeout(tryBegin, 1500);
    }
  }

  shown(s: QuestState): string {
    const q = this.current;
    if (!q) return '📜 All quests done — new adventures coming soon!';
    const n = this.goalN ?? q.n;
    const p = Math.min(n, q.has ? q.has(s) : this.progress);
    return `📜 ${q.title} <b>${q.status ? q.status(s) : `${p}/${n}`}</b> <small>· ${q.giver}</small>`;
  }

  toJSON(): QuestSave { return { idx: this.idx, progress: this.progress, n: this.goalN ?? undefined, skip: this.list === SKIP_QUESTS || undefined }; }
}
