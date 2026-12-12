// Core typing session: one target string, typed character by character.
// Wrong keys do not advance (beginner-friendly); they are counted as errors.

export type InputResult = 'correct' | 'wrong' | 'done' | 'ignored';

export interface KeystrokeRecord {
  expected: string;
  typed: string;
  correct: boolean;
  t: number; // ms since session start
}

export interface SessionStats {
  chars: number;
  errors: number;
  accuracy: number; // 0..1
  netWpm: number;
  elapsedMs: number;
}

export class TypingSession {
  readonly target: string;
  pos = 0;
  errors = 0;
  readonly keystrokes: KeystrokeRecord[] = [];
  readonly missedKeys = new Map<string, number>();
  private startedAt: number | null = null;
  private finishedAt: number | null = null;

  constructor(target: string) {
    this.target = target;
  }

  get done(): boolean {
    return this.pos >= this.target.length;
  }

  get expected(): string {
    return this.target[this.pos] ?? '';
  }

  input(ch: string, now: number = performance.now()): InputResult {
    if (this.done || ch.length !== 1) return 'ignored';
    if (this.startedAt === null) this.startedAt = now;
    const expected = this.expected;
    const correct = ch === expected;
    this.keystrokes.push({ expected, typed: ch, correct, t: now - this.startedAt });
    if (!correct) {
      this.errors++;
      const k = expected.toLowerCase();
      this.missedKeys.set(k, (this.missedKeys.get(k) ?? 0) + 1);
      return 'wrong';
    }
    this.pos++;
    if (this.done) {
      this.finishedAt = now;
      return 'done';
    }
    return 'correct';
  }

  stats(now: number = performance.now()): SessionStats {
    const end = this.finishedAt ?? now;
    const elapsedMs = this.startedAt === null ? 0 : Math.max(1, end - this.startedAt);
    const chars = this.pos;
    const total = chars + this.errors;
    const minutes = elapsedMs / 60000;
    return {
      chars,
      errors: this.errors,
      accuracy: total === 0 ? 1 : chars / total,
      // Standard "word" = 5 characters. A single-keystroke session has no meaningful speed.
      netWpm: minutes > 0 && chars > 1 ? chars / 5 / minutes : 0,
      elapsedMs,
    };
  }
}
