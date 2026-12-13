// Optional placement check: a fixed 60 s. Passing a tier moves up; missing stays on that tier and keeps measuring.
import { TypingSession } from '../typing/engine';
import { TIERS, type TierId } from '../typing/adaptive';
import { pickPrompt } from '../typing/content';
import type { Difficulty } from '../game/save';

const PER_TIER = 2;
const LIMIT_MS = 60_000;

export interface PlacementResult { tier: TierId; difficulty: Difficulty; wpm: number; accuracy: number }

export function tierToDifficulty(t: TierId): Difficulty {
  return t <= 1 ? 'beginner' : t === 2 ? 'intermediate' : t === 3 ? 'advanced' : 'expert';
}

export function runPlacement(root: HTMLElement, maxTier: TierId): Promise<PlacementResult> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'menu placement';
    root.appendChild(el);
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/ /g, '&nbsp;');
    const start = performance.now();
    let tier: TierId = 0, passed: TierId | -1 = -1, n = 0;
    let chars = 0, errors = 0, ms = 0; // per-tier totals
    let allChars = 0, allErr = 0, allMs = 0;
    let s = new TypingSession(pickPrompt(0));

    const draw = () => {
      const left = Math.max(0, Math.ceil((LIMIT_MS - (performance.now() - start)) / 1000));
      el.innerHTML = `<h2>Placement check</h2>
        <p class="sub">Type each line as accurately as you can. ${left}s left · ${TIERS[tier].name}</p>
        <div class="pprompt"><span class="done">${esc(s.target.slice(0, s.pos))}</span><span class="cur">${esc(s.target.slice(s.pos, s.pos + 1))}</span>${esc(s.target.slice(s.pos + 1))}</div>
        <p class="note">Esc to skip</p>`;
    };

    const finish = () => {
      window.removeEventListener('keydown', onKey);
      clearInterval(timer);
      el.remove();
      const t = (passed < 0 ? 0 : passed) as TierId;
      resolve({ tier: t, difficulty: tierToDifficulty(t), wpm: allMs ? allChars / 5 / (allMs / 60000) : 0, accuracy: allChars ? allChars / (allChars + allErr) : 1 });
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return finish();
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      e.preventDefault();
      if (s.input(e.key) === 'done') {
        const st = s.stats();
        chars += st.chars; errors += st.errors; ms += st.elapsedMs;
        allChars += st.chars; allErr += st.errors; allMs += st.elapsedMs;
        if (++n >= PER_TIER) {
          const acc = chars / (chars + errors), wpm = chars / 5 / (ms / 60000);
          n = 0; chars = errors = ms = 0;
          if (acc >= 0.9 && wpm >= TIERS[tier].targetWpm * 0.8) {
            passed = tier;
            if (tier >= maxTier) return finish(); // nothing higher to test
            tier = (tier + 1) as TierId;
          } // else: stay on this tier and try again until time runs out
        }
        if (performance.now() - start > LIMIT_MS) return finish();
        s = new TypingSession(pickPrompt(tier, [], s.target));
      }
      draw();
    };
    const timer = setInterval(() => { if (performance.now() - start > LIMIT_MS) finish(); else draw(); }, 1000);
    window.addEventListener('keydown', onKey);
    draw();
  });
}
