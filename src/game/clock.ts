// Active play time: counts only while focused, unpaused, and with input in the last 60 s.
const IDLE_MS = 60_000;

export class ActiveClock {
  activeMs: number;
  paused = false;
  private lastInput = performance.now();
  private last = performance.now();

  constructor(startMs = 0) {
    this.activeMs = startMs;
  }

  input(): void {
    this.lastInput = performance.now();
  }

  /** Advances the clock; returns the active ms counted this tick (0 when idle/paused). */
  tick(now = performance.now()): number {
    const dt = Math.min(now - this.last, 1000); // ignore long frame gaps (sleep, tab freeze)
    this.last = now;
    if (this.paused || !document.hasFocus() || now - this.lastInput >= IDLE_MS) return 0;
    this.activeMs += dt;
    return dt;
  }

  format(): string {
    const s = Math.floor(this.activeMs / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
}
