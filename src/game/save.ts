// Local save (guest play). Nothing here is sent to a server.
import type { Block } from '../world/voxel';
import type { SkillModel } from '../typing/adaptive';

export type Difficulty = 'beginner' | 'intermediate' | 'advanced' | 'expert';

/** Night-creature difficulty (leaderboards are grouped by this). Every setting ramps up night by night. */
export const DIFFICULTIES: { id: Difficulty; label: string; icon: string; blurb: string }[] = [
  { id: 'beginner', label: 'Gentle', icon: '🐣', blurb: 'Few creatures, easy to beat. Great for young players.' },
  { id: 'intermediate', label: 'Normal', icon: '🛡️', blurb: 'A fair fight that grows each night.' },
  { id: 'advanced', label: 'Hard', icon: '⚔️', blurb: 'More creatures, tougher ones, longer words.' },
  { id: 'expert', label: 'Fierce', icon: '🔥', blurb: 'Crowded nights. You will need strong walls.' },
];

/** "Learning to type" stages: typing level during the tutorial, then in the meadow (each new area adds a step). */
export const LEARN_STAGES: { icon: string; label: string; blurb: string; tutorial: 0 | 1 | 2 | 3 | 4 | 5; meadow: 0 | 1 | 2 | 3 | 4 | 5 }[] = [
  { icon: '🐣', label: 'Just starting', blurb: 'Home row keys only (A S D F, J K L ;).', tutorial: 0, meadow: 0 },
  { icon: '🏠', label: 'I know the home row', blurb: 'Adds the top row after the tutorial.', tutorial: 0, meadow: 1 },
  { icon: '⬆️', label: 'I know the home and top rows', blurb: 'Adds the bottom row after the tutorial.', tutorial: 1, meadow: 2 },
  { icon: '🔤', label: 'I know all the letters', blurb: 'Adds capitals and bigger words.', tutorial: 2, meadow: 3 },
  { icon: '📝', label: 'I can type sentences', blurb: 'Adds numbers.', tutorial: 3, meadow: 4 },
  { icon: '🔢', label: 'I know letters and numbers', blurb: 'Starts with numbers and adds symbols.', tutorial: 4, meadow: 5 },
  { icon: '🏆', label: "I'm a master", blurb: 'Full typing difficulty from the start.', tutorial: 5, meadow: 5 },
];

/** "Challenge me" (adaptive) starting points. */
export const ADAPTIVE_STARTS: { icon: string; label: string; blurb: string; tier: 0 | 2 | 3 | 4 }[] = [
  { icon: '🏠', label: 'Home row', blurb: 'Start easy and level up fast.', tier: 0 },
  { icon: '🔤', label: 'All letters', blurb: 'Lowercase words.', tier: 2 },
  { icon: '📝', label: 'Sentences', blurb: 'Capitals and punctuation.', tier: 3 },
  { icon: '🔢', label: 'Numbers and symbols', blurb: 'The full keyboard.', tier: 4 },
];

export interface SaveData {
  version: 1;
  /** Campfire fuel, 0..10 wood. */
  fireFuel?: number;
  /** Picked berry bushes: "area:x,z" → day picked (berries regrow 2 days later). */
  bushPicked?: Record<string, number>;
  /** Day 1 tutorial finished (or skipped). The real run starts on Day 2. */
  tutorialDone?: boolean;
  seenLevelUp?: boolean;
  lessons?: string[];
  /** Player chose to skip the tutorial: no guided menu walkthroughs or freeze lessons. */
  skipGuides?: boolean;
  /** Identifies this playthrough on leaderboards. */
  runId?: string;
  keystrokes?: number;
  seed: number;
  difficulty: Difficulty;
  typingMode?: 'learn' | 'adaptive';
  learnStage?: number;
  /** Area the player is in, unlocked areas, and saved changes for areas other than the Meadow. */
  area?: string;
  areas?: string[];
  areaEdits?: Record<string, [number, Block][]>;
  /** Letters & Punctuation Only: no numbers or symbols beyond ? . , " ' ! : ; — fixed per run, shown on leaderboards. */
  lettersOnly?: boolean;
  edits: [number, Block][];
  inventory: Record<string, number>;
  tools: string[];
  activeMs: number;
  points?: number;
  starsEarned?: number;
  tasks?: number;
  day?: number;
  dayT?: number;
  hp?: number;
  quests?: { idx: number; progress: number; n?: number };
  saplings?: { x: number; z: number; stage: number; growMs: number }[];
  farm?: { x: number; z: number; stage: number; watered: boolean; growMs: number }[];
  skill: ReturnType<SkillModel['toJSON']>;
  savedAt: number;
}

const KEY = 'bht.save.v1';

export function loadSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as SaveData;
    return d.version === 1 ? d : null;
  } catch {
    return null;
  }
}

export function writeSave(d: SaveData): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}
