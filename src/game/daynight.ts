// Day/night cycle measured in active play time.
import * as THREE from 'three';

export const DAY_MS = 180_000;
export const NIGHT_MS = 90_000;
export const CYCLE_MS = DAY_MS + NIGHT_MS;
const DUSK_MS = 15_000, DAWN_MS = 10_000;

const SKY_DAY = new THREE.Color(0x9cc7e8), SKY_NIGHT = new THREE.Color(0x0e1630);
const SUN_DAY = new THREE.Color(0xfff1d6), SUN_NIGHT = new THREE.Color(0x8fa6ff);

export class DayNight {
  constructor(public t = 0, public day = 1) {}

  /** Returns true when a new night just began. */
  advance(dt: number): boolean {
    const wasNight = this.isNight;
    this.t += dt;
    if (this.t >= CYCLE_MS) { this.t -= CYCLE_MS; this.day++; }
    return !wasNight && this.isNight;
  }

  get isNight(): boolean { return this.t >= DAY_MS; }

  /** 1 = full daylight, 0 = full night. */
  /** Set to force the light level (journey: daylight follows distance walked). */
  lightOverride: number | null = null;
  get daylight(): number {
    if (this.lightOverride !== null) return this.lightOverride;
    if (this.t < DAY_MS - DUSK_MS) return 1;
    if (this.t < DAY_MS) return (DAY_MS - this.t) / DUSK_MS;
    if (this.t > CYCLE_MS - DAWN_MS) return 1 - (CYCLE_MS - this.t) / DAWN_MS;
    return 0;
  }

  /** Seconds until the next phase change, for the HUD. */
  get phaseLeftS(): number {
    return Math.ceil(((this.isNight ? CYCLE_MS : DAY_MS) - this.t) / 1000);
  }

  morning(): void { this.t = 0; this.day++; }

  apply(o: { scene: THREE.Scene; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; fire: THREE.PointLight }): void {
    const f = this.daylight;
    const sky = o.scene.background as THREE.Color;
    sky.copy(SKY_NIGHT).lerp(SKY_DAY, f);
    (o.scene.fog as THREE.Fog).color.copy(sky);
    o.sun.intensity = 0.25 + 1.95 * f;
    o.sun.color.copy(SUN_NIGHT).lerp(SUN_DAY, f);
    o.hemi.intensity = 0.3 + 0.8 * f;
    o.fire.intensity = 0.6 + (1 - f) * 28;
  }
}
