// Local save (guest play). Nothing here is sent to a server.
import type { Block } from '../world/voxel';
import type { SkillModel } from '../typing/adaptive';

export type Difficulty = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export const DIFFICULTIES: { id: Difficulty; label: string; startTier: 0 | 2 | 3 | 4; blurb: string }[] = [
  { id: 'beginner', label: 'Beginner', startTier: 0, blurb: 'Learning the home row' },
  { id: 'intermediate', label: 'Intermediate', startTier: 2, blurb: 'Know all the letters' },
  { id: 'advanced', label: 'Advanced', startTier: 3, blurb: 'Capitals and punctuation' },
  { id: 'expert', label: 'Expert', startTier: 4, blurb: 'Numbers, symbols, speed' },
];

export interface SaveData {
  version: 1;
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
  quests?: { idx: number; progress: number };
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
