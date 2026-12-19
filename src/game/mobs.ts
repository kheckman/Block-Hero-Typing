// Night creatures (original): Gloomling (small, fast) and Bramblback (big, tough).
// Each carries a word; typing its first letter locks on, finishing the word hits it.
import * as THREE from 'three';
import { Block, isBuilt, type VoxelWorld } from '../world/voxel';
import { WALL_HP } from './build';
import { TypingSession } from '../typing/engine';

export type MobKind = 'gloomling' | 'bramblback' | 'thornsprite';

const KINDS: Record<MobKind, { hp: number; speed: number; hit: number; scale: number }> = {
  gloomling: { hp: 1, speed: 1.7, hit: 8, scale: 1 },
  bramblback: { hp: 3, speed: 0.9, hit: 15, scale: 1 },
  thornsprite: { hp: 1, speed: 2.2, hit: 6, scale: 1 }, // forest: fast, zigzags
};

export interface Mob {
  kind: MobKind;
  group: THREE.Group;
  body: THREE.Mesh;
  hp: number;
  session: TypingSession;
  label: HTMLDivElement;
  pointer: HTMLDivElement; // edge indicator when off-screen
  x: number; z: number;
  speed: number;
  attackCd: number;
  flash: number;
  dying: number; // >0 while playing death shrink
  noTarget?: boolean; // tutorial: can't be typed at
  frozen?: boolean;   // tutorial: stands still
  ghost?: boolean;    // tutorial: walks through walls
  reach?: number;     // attack distance from the fire (default 2.2)
  holdOnDefeat?: boolean; // tutorial: stays (word shown in gold) after defeat until kill() is called
  held?: boolean;
  size?: number;      // drawn bigger (journey creatures)
  hideLabel?: boolean; // its word shows in the main typing box instead
  faceTo?: { x: number; z: number }; // look here instead of at the camp (journey: the hero)
  stuckT?: number; bestD?: number; clawing?: boolean;
}

function box(w: number, h: number, d: number, color: number, basic = false): THREE.Mesh {
  const mat = basic ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshLambertMaterial({ color });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = true;
  return m;
}

function buildMob(kind: MobKind): { group: THREE.Group; body: THREE.Mesh } {
  const g = new THREE.Group();
  let body: THREE.Mesh;
  if (kind === 'gloomling') {
    body = box(0.8, 0.8, 0.8, 0x3b2a55);
    body.position.y = 0.4;
    const e1 = box(0.16, 0.16, 0.05, 0xb8f0ff, true), e2 = e1.clone();
    e1.position.set(-0.18, 0.5, 0.41); e2.position.set(0.18, 0.5, 0.41);
    g.add(body, e1, e2);
  } else if (kind === 'thornsprite') {
    body = box(0.55, 0.7, 0.55, 0x3f6b2a);
    body.position.y = 0.55;
    g.add(body);
    for (const [sx, sy, sz] of [[0.32, 0.7, 0], [-0.32, 0.6, 0], [0, 0.95, 0.2], [0, 0.45, -0.32]]) {
      const thorn = box(0.12, 0.12, 0.3, 0x8a5a2b);
      thorn.position.set(sx, sy, sz); thorn.rotation.set(0.6, sx * 2, 0.3);
      g.add(thorn);
    }
    const e1 = box(0.12, 0.12, 0.05, 0xd7ff6a, true), e2 = e1.clone();
    e1.position.set(-0.12, 0.65, 0.28); e2.position.set(0.12, 0.65, 0.28);
    g.add(e1, e2);
  } else {
    body = box(1.2, 0.9, 1.6, 0x4d5a2c);
    body.position.y = 0.55;
    g.add(body);
    for (let i = 0; i < 4; i++) {
      const s = box(0.22, 0.4, 0.22, 0x6b4a2b);
      s.position.set(i % 2 ? 0.25 : -0.25, 1.15, -0.5 + i * 0.33);
      g.add(s);
    }
    const e1 = box(0.18, 0.12, 0.05, 0xffa640, true), e2 = e1.clone();
    e1.position.set(-0.3, 0.75, 0.81); e2.position.set(0.3, 0.75, 0.81);
    g.add(e1, e2);
    for (const [lx, lz] of [[-0.45, 0.6], [0.45, 0.6], [-0.45, -0.6], [0.45, -0.6]]) {
      const leg = box(0.28, 0.3, 0.28, 0x3c4622);
      leg.position.set(lx, 0.15, lz);
      g.add(leg);
    }
  }
  return { group: g, body };
}

export class MobManager {
  readonly mobs: Mob[] = [];
  locked: Mob | null = null;
  autoTarget = false;
  /** Called after a creature breaks a wall section (world changed → rebuild mesh). */
  onWallBreak: (x: number, z: number) => void = () => {};
  private wallHp = new Map<number, number>();
  private v = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private world: VoxelWorld,
    private labels: HTMLElement,
    private camp: THREE.Vector3,
  ) {}

  get alive(): Mob[] { return this.mobs.filter((m) => m.dying === 0); }

  /** Word whose first letter no other living mob uses (falls back after a few tries). */
  uniqueWord(make: () => string): string {
    let w = make();
    for (let i = 0; i < 12 && this.alive.some((m) => m.session.target[0] === w[0]); i++) w = make();
    return w;
  }

  spawn(kind: MobKind, word: string, speedScale: number, opts: { r?: number; angle?: number; noTarget?: boolean; hp?: number } = {}): Mob {
    const { group, body } = buildMob(kind);
    const a = opts.angle ?? Math.random() * Math.PI * 2;
    const r = opts.r ?? 27;
    const x = THREE.MathUtils.clamp(this.camp.x + Math.cos(a) * r, 1, this.world.sx - 2);
    const z = THREE.MathUtils.clamp(this.camp.z + Math.sin(a) * r, 1, this.world.sz - 2);
    const label = document.createElement('div');
    label.className = 'moblabel';
    const pointer = document.createElement('div');
    pointer.className = 'mobpointer';
    this.labels.append(label, pointer);
    const mob: Mob = {
      kind, group, body, hp: opts.hp ?? KINDS[kind].hp, session: new TypingSession(word), label, pointer,
      x, z, speed: KINDS[kind].speed * speedScale, attackCd: 0, flash: 0, dying: 0, noTarget: opts.noTarget,
    };
    this.scene.add(group);
    this.mobs.push(mob);
    this.renderLabel(mob);
    return mob;
  }

  /** Remove a creature instantly (e.g. a camp character defends you). */
  kill(m: Mob): void {
    if (m.dying) return;
    m.held = false;
    if (this.locked === m) this.locked = null;
    m.dying = 0.35;
    m.label.remove();
    m.pointer.remove();
  }

  distTo(m: Mob): number { return this.distToCamp(m); }

  /** Route a typed character. Returns the mob it went to (or null) and the result. */
  input(ch: string): { mob: Mob | null; result: 'correct' | 'wrong' | 'done' | 'none' } {
    // Nothing typed on the current target yet and the key starts another creature's word: switch to it.
    if (this.locked && this.locked.session.pos === 0 && this.locked.session.target[0] !== ch
        && this.alive.some((m) => !m.noTarget && m.session.target[0] === ch)) {
      this.setLock(null);
    }
    if (!this.locked) {
      const cands = this.alive.filter((m) => !m.noTarget && m.session.target[0] === ch);
      if (!cands.length) return { mob: null, result: this.alive.length ? 'wrong' : 'none' };
      cands.sort((a, b) => this.distToCamp(a) - this.distToCamp(b));
      this.setLock(cands[0]);
    }
    const mob = this.locked!; // set just above
    const r = mob.session.input(ch);
    this.renderLabel(mob);
    return { mob, result: r === 'ignored' ? 'none' : r };
  }

  /** Apply damage after a finished word. Returns true if the mob was defeated. */
  /** True while the campfire is out: creature markers can't be seen. */
  hidePointers = false;

  hit(mob: Mob, dmg: number, nextWord: () => string): boolean {
    mob.hp -= dmg;
    mob.flash = 0.15;
    const back = this.v.set(mob.x - this.camp.x, 0, mob.z - this.camp.z).normalize();
    mob.x += back.x * 1.2; mob.z += back.z * 1.2;
    if (mob.hp <= 0.001 && mob.holdOnDefeat) { // keep it frozen with its gold word so a lesson can point at it
      mob.held = true; mob.frozen = true; mob.noTarget = true; mob.flash = 0; // no stuck white glow
      this.locked = null; // not "mid-word" any more (dialogs can show)
      this.renderLabel(mob);
      mob.label.classList.add('locked'); // but keep the gold border showing
      return true;
    }
    this.locked = null;
    if (mob.hp <= 0.001) {
      mob.dying = 0.35;
      mob.label.remove();
      mob.pointer.remove();
      return true;
    }
    mob.session = new TypingSession(this.uniqueWord(nextWord));
    this.renderLabel(mob);
    return false;
  }

  clearAll(): void {
    for (const m of this.mobs) { this.scene.remove(m.group); m.label.remove(); m.pointer.remove(); }
    this.mobs.length = 0;
    this.locked = null;
  }

  /** Aim at this creature (journey: the one blocking the path). */
  lock(m: Mob | null): void { this.setLock(m); }

  private setLock(m: Mob | null): void {
    const prev = this.locked;
    this.locked = m;
    if (prev) this.renderLabel(prev);
    if (m) this.renderLabel(m);
  }

  /** Auto-target: lock the nearest creature, but never while a word is partly typed. */
  private autoLock(): void {
    if (!this.autoTarget) return;
    if (this.locked && !this.locked.dying && this.mobs.includes(this.locked) && !this.locked.noTarget) return; // stay on it until it's defeated
    const alive = this.alive.filter((m) => !m.noTarget);
    if (!alive.length) return;
    const near = alive.reduce((a, b) => (this.distToCamp(b) < this.distToCamp(a) ? b : a));
    if (near !== this.locked) this.setLock(near);
  }

  /** Move, attack, animate. Returns damage dealt to the camp this frame. */
  update(dt: number, t: number, camera: THREE.Camera, damageTakenScale: number): number {
    let dmg = 0;
    this.autoLock();
    // Keep creatures from stacking on one spot (they slide around each other).
    const live = this.alive;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d > 0.001 && d < 1.1 && dt > 0) {
        const push = ((1.1 - d) / 2) * Math.min(1, dt * 8);
        a.x -= (dx / d) * push; a.z -= (dz / d) * push;
        b.x += (dx / d) * push; b.z += (dz / d) * push;
      }
    }
    for (const m of [...this.mobs]) {
      if (m.dying > 0) {
        m.dying -= dt;
        m.group.scale.setScalar(Math.max(0.01, ((m.size ?? 1) * m.dying) / 0.35));
        if (m.dying <= 0) { this.scene.remove(m.group); this.mobs.splice(this.mobs.indexOf(m), 1); }
        continue;
      }
      const d = this.distToCamp(m);
      const reach = m.reach ?? 2.2;
      if (d > reach && !m.frozen) {
        // Unstick: if a creature made no progress for 3 s (and isn't clawing a wall), sidestep.
        m.stuckT = (m.stuckT ?? 0) + dt;
        if (m.bestD === undefined || d < m.bestD - 0.2) { m.bestD = d; m.stuckT = 0; }
        if (m.stuckT > 3 && !m.clawing) {
          const side = Math.random() < 0.5 ? 1 : -1;
          m.x += (-(this.camp.z - m.z) / d) * side * 1.2;
          m.z += ((this.camp.x - m.x) / d) * side * 1.2;
          m.stuckT = 0; m.bestD = undefined;
        }
        const step = Math.min(m.speed * dt, d - reach);
        let nx = m.x + ((this.camp.x - m.x) / d) * step, nz = m.z + ((this.camp.z - m.z) / d) * step;
        if (m.kind === 'thornsprite' && d > 4) { // zigzag sideways while closing in
          const w = Math.sin(t / 260 + m.x) * step * 1.4;
          nx += (-(this.camp.z - m.z) / d) * w; nz += ((this.camp.x - m.x) / d) * w;
        }
        const cx = Math.floor(nx + 0.5), cz = Math.floor(nz + 0.5);
        const wy = this.world.heightAt(cx, cz) + 1;
        m.clawing = false;
        if (!m.ghost && isBuilt(this.world.get(cx, wy, cz))) {
          m.clawing = true;
          // Blocked by the camp wall: claw at it until it breaks.
          m.attackCd -= dt;
          if (m.attackCd <= 0) { this.hitWall(cx, wy, cz, m.kind === 'bramblback' ? 2 : 1); m.attackCd = 1.5; m.flash = 0.05; }
        } else {
          m.x = nx; m.z = nz;
        }
      } else if (!m.frozen) {
        m.attackCd -= dt;
        if (m.attackCd <= 0) { dmg += KINDS[m.kind].hit * damageTakenScale; m.attackCd = 1.5; }
      }
      const gy = this.world.heightAt(Math.floor(m.x), Math.floor(m.z)) + 1;
      const hop = m.kind === 'gloomling' ? Math.abs(Math.sin(t / 120)) * 0.3 : m.kind === 'thornsprite' ? Math.abs(Math.sin(t / 90)) * 0.2 : 0;
      m.group.position.set(m.x + 0.5, gy + hop, m.z + 0.5);
      const look = m.faceTo ?? { x: this.camp.x + 0.5, z: this.camp.z + 0.5 };
      m.group.lookAt(look.x, gy, look.z);
      m.flash = Math.max(0, m.flash - dt);
      (m.body.material as THREE.MeshLambertMaterial).emissive.setHex(m.flash > 0 ? 0xffffff : 0x000000);
      this.placeLabel(m, camera);
    }
    return dmg;
  }

  private hitWall(x: number, y: number, z: number, power: number): void {
    const k = x * 4096 + z;
    const b = this.world.get(x, y, z);
    const hp = (this.wallHp.get(k) ?? WALL_HP[b] ?? 2) - power;
    if (hp > 0) { this.wallHp.set(k, hp); return; }
    this.wallHp.delete(k);
    for (let i = 0; i < 2; i++) if (isBuilt(this.world.get(x, y + i, z))) this.world.edit(x, y + i, z, Block.Air);
    this.onWallBreak(x, z);
  }

  private distToCamp(m: Mob): number { return Math.hypot(m.x - this.camp.x, m.z - this.camp.z); }

  private renderLabel(m: Mob): void {
    const s = m.session;
    const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    m.label.innerHTML = `<span class="done">${esc(s.target.slice(0, s.pos))}</span>${esc(s.target.slice(s.pos))}`;
    m.label.classList.toggle('locked', this.locked === m);
    m.pointer.classList.toggle('locked', this.locked === m);
    m.pointer.innerHTML = `<i>➤</i><span>${esc(s.target.slice(s.pos, s.pos + 1) || '•')}</span>`;
  }

  private placeLabel(m: Mob, camera: THREE.Camera): void {
    this.v.set(m.x + 0.5, m.group.position.y + (m.kind === 'gloomling' ? 1.4 : 1.9), m.z + 0.5).project(camera);
    const W = window.innerWidth, H = window.innerHeight;
    const behind = this.v.z > 1;
    const onScreen = !behind && Math.abs(this.v.x) < 0.95 && Math.abs(this.v.y) < 0.92;
    m.label.style.display = onScreen && !m.hideLabel ? '' : 'none';
    m.pointer.style.display = onScreen || this.hidePointers ? 'none' : ''; // no fire, no markers
    if (onScreen) {
      m.label.style.transform = `translate(${(this.v.x * 0.5 + 0.5) * W}px, ${(-this.v.y * 0.5 + 0.5) * H}px) translate(-50%, -100%)`;
      return;
    }
    // Edge indicator: direction from screen center, flipped when the creature is behind the camera.
    let x = behind ? -this.v.x : this.v.x, y = behind ? -this.v.y : this.v.y;
    if (Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) y = -1;
    const k = 0.88 / Math.max(Math.abs(x), Math.abs(y));
    x *= k; y *= k;
    const px = (x * 0.5 + 0.5) * W, py = (-y * 0.5 + 0.5) * H;
    const angle = Math.atan2(-y, x);
    m.pointer.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%)`;
    (m.pointer.firstElementChild as HTMLElement | null)?.style.setProperty('transform', `rotate(${angle}rad)`);
  }
}
