// Rolling skill model: smooths WPM/accuracy and tracks weak keys.
// Drives which content tier to serve and when to offer an assist.

import type { SessionStats } from './engine';

export const TIERS = [
  { id: 0, name: 'Home row', targetWpm: 12 },
  { id: 1, name: 'Top & home rows', targetWpm: 16 },
  { id: 2, name: 'All letters', targetWpm: 22 },
  { id: 3, name: 'Capitals & punctuation', targetWpm: 28 },
  { id: 4, name: 'Numbers', targetWpm: 32 },
  { id: 5, name: 'Symbols & passages', targetWpm: 38 },
] as const;

export type TierId = (typeof TIERS)[number]['id'];

const ALPHA = 0.25; // EMA weight for the newest sample

export class SkillModel {
  wpm = 0;
  accuracy = 1;
  tier: TierId;
  samples = 0;
  failStreak = 0;
  samplesAtTier = 0;
  /** Learning mode: the level is set by the area, not by speed. */
  locked = false;
  /** Set when the tier changes; the game reads and clears it to tell the player. */
  changed: 'up' | 'down' | null = null;
  /** Highest tier allowed. 3 in Letters & Punctuation Only mode (no numbers/symbols). */
  maxTier: TierId = 5;
  readonly keyMiss = new Map<string, number>(); // decayed miss counts

  constructor(startTier: TierId = 0) {
    this.tier = startTier;
  }

  record(s: SessionStats, missed: Map<string, number>, success = true): void {
    if (s.netWpm > 0) {
      this.wpm = this.samples === 0 ? s.netWpm : this.wpm + ALPHA * (s.netWpm - this.wpm);
    }
    this.accuracy = this.samples === 0 ? s.accuracy : this.accuracy + ALPHA * (s.accuracy - this.accuracy);
    this.samples++;
    for (const [k, v] of this.keyMiss) this.keyMiss.set(k, v * 0.9);
    for (const [k, n] of missed) this.keyMiss.set(k, (this.keyMiss.get(k) ?? 0) + n);
    this.failStreak = success ? 0 : this.failStreak + 1;
    this.adjustTier();
  }

  toJSON() {
    return { wpm: this.wpm, accuracy: this.accuracy, tier: this.tier, samples: this.samples, keyMiss: [...this.keyMiss] };
  }

  static fromJSON(j: ReturnType<SkillModel['toJSON']>): SkillModel {
    const m = new SkillModel(j.tier as TierId);
    m.wpm = j.wpm; m.accuracy = j.accuracy; m.samples = j.samples;
    for (const [k, v] of j.keyMiss) m.keyMiss.set(k, v);
    return m;
  }

  /** 1.0 = on target for the tier. Used for pacing and points. */
  get speedFactor(): number {
    const target = TIERS[this.tier].targetWpm;
    return Math.min(1.5, Math.max(0.5, this.wpm / target));
  }

  /** Offer easier pacing after repeated failures so nobody gets stuck. */
  get assist(): boolean {
    return this.failStreak >= 3;
  }

  weakKeys(n = 3): string[] {
    return [...this.keyMiss.entries()]
      .filter(([, v]) => v >= 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k]) => k);
  }

  private adjustTier(): void {
    if (this.locked) return;
    this.samplesAtTier++;
    // Stages: at least 15 tasks at a level before moving up, one level at a time.
    if (this.samples < 8 || this.samplesAtTier < 15) return;
    const target = TIERS[this.tier].targetWpm;
    if (this.accuracy >= 0.95 && this.wpm >= target && this.tier < this.maxTier) {
      this.tier = (this.tier + 1) as TierId;
      this.samples = 4; // keep some history, require fresh evidence
      this.samplesAtTier = 0;
      this.changed = 'up';
    } else if ((this.accuracy < 0.8 || this.assist) && this.tier > 0) {
      this.tier = (this.tier - 1) as TierId;
      this.samples = 4;
      this.failStreak = 0;
      this.samplesAtTier = 0;
      this.changed = 'down';
    }
  }
}
