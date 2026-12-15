// Stars and points per task. Points = base × accuracy² × speed × difficulty (× 0.75 if assisted).
import type { SessionStats } from '../typing/engine';
import type { Difficulty } from './save';

export const DIFF_MULT: Record<Difficulty, number> = { beginner: 1, intermediate: 1.25, advanced: 1.5, expert: 2 };
export const BASE = { gather: 10, craft: 25, hit: 15, gloomling: 20, bramblback: 50, thornsprite: 25 } as const;

export function speedFactor(st: SessionStats, targetWpm: number): number {
  return Math.min(1.5, Math.max(0.5, st.netWpm / targetWpm));
}

export function stars(st: SessionStats, targetWpm: number): 1 | 2 | 3 {
  const sp = st.netWpm / targetWpm;
  if (st.accuracy >= 0.999 && sp >= 1) return 3;
  if (st.accuracy >= 0.9 && sp >= 0.7) return 2;
  return 1;
}

export function points(base: number, st: SessionStats, targetWpm: number, d: Difficulty, assisted: boolean): number {
  return Math.round(base * st.accuracy ** 2 * speedFactor(st, targetWpm) * DIFF_MULT[d] * (assisted ? 0.75 : 1));
}
