// Blocky player character (original design) + simple block-break particles.
import * as THREE from 'three';
import type { VoxelWorld } from '../world/voxel';

function part(w: number, h: number, d: number, color: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.castShadow = true;
  return m;
}

/** Limb hanging from a pivot at its top edge. */
function limb(w: number, h: number, d: number, color: number): THREE.Group {
  const g = new THREE.Group();
  const m = part(w, h, d, color);
  m.position.y = -h / 2;
  g.add(m);
  return g;
}

export class Player {
  readonly root = new THREE.Group();
  private armR: THREE.Group; private armL: THREE.Group;
  private legR: THREE.Group; private legL: THREE.Group;
  private tool: THREE.Mesh;
  private pos = new THREE.Vector2();
  private goal = new THREE.Vector2();
  private path: THREE.Vector2[] = [];
  private face = new THREE.Vector2();
  private walkPhase = 0;
  private swingT = 1; // 0..1 progress of current swing
  private swingPower = 1;

  constructor(scene: THREE.Scene, private world: VoxelWorld, x: number, z: number,
    look: { shirt?: number; pants?: number; hair?: number; skin?: number } = {}) {
    const skin = look.skin ?? 0xe0b48a, shirt = look.shirt ?? 0x2f8f83, pants = look.pants ?? 0x2f3e64;
    this.legL = limb(0.26, 0.72, 0.28, pants); this.legL.position.set(-0.14, 0.72, 0);
    this.legR = limb(0.26, 0.72, 0.28, pants); this.legR.position.set(0.14, 0.72, 0);
    const body = part(0.58, 0.72, 0.32, shirt); body.position.y = 1.08;
    const belt = part(0.6, 0.08, 0.34, 0x5a3c22); belt.position.y = 0.76;
    this.armL = limb(0.2, 0.7, 0.22, shirt); this.armL.position.set(-0.4, 1.42, 0);
    this.armR = limb(0.2, 0.7, 0.22, shirt); this.armR.position.set(0.4, 1.42, 0);
    const handL = part(0.2, 0.16, 0.22, skin); handL.position.y = -0.74; this.armL.add(handL);
    const handR = part(0.2, 0.16, 0.22, skin); handR.position.y = -0.74; this.armR.add(handR);
    this.tool = part(0.1, 0.1, 0.6, 0x8b9095);
    this.tool.position.set(0, -0.78, 0.25);
    this.tool.visible = false;
    this.armR.add(this.tool);
    const head = part(0.46, 0.46, 0.46, skin); head.position.y = 1.68;
    const hair = part(0.5, 0.14, 0.5, look.hair ?? 0x5b3a1e); hair.position.y = 1.94;
    const eyeL = part(0.07, 0.07, 0.02, 0x1d2433); eyeL.position.set(-0.1, 1.72, 0.235);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.1;
    this.root.add(this.legL, this.legR, body, belt, this.armL, this.armR, head, hair, eyeL, eyeR);
    scene.add(this.root);
    this.pos.set(x, z); this.goal.set(x, z); this.face.set(x, z + 1);
  }

  /** Current grid cell under the character. */
  get cell(): { x: number; z: number } { return { x: Math.floor(this.pos.x), z: Math.floor(this.pos.y) }; }

  /** Follow grid cells (centers), then face (fx, fz). */
  followPath(cells: { x: number; z: number }[], fx: number, fz: number): void {
    this.path = cells.map((c) => new THREE.Vector2(c.x + 0.5, c.z + 0.5));
    const last = this.path[this.path.length - 1];
    this.goal.copy(last ?? this.pos);
    this.face.set(fx, fz);
  }

  /** Where the walk ends, and the way the character will face there (same convention as root.rotation.y). */
  get destination(): { x: number; z: number; yaw: number } {
    return { x: this.goal.x, z: this.goal.y, yaw: Math.atan2(this.face.x - this.goal.x, this.face.y - this.goal.y) };
  }
  /** Distance left on the current walk and its overall heading (same convention as root.rotation.y). */
  get travel(): { remaining: number; heading: number } {
    let rem = 0, px = this.pos.x, pz = this.pos.y;
    for (const p of this.path) { rem += Math.hypot(p.x - px, p.y - pz); px = p.x; pz = p.y; }
    return { remaining: rem, heading: Math.atan2(this.goal.x - this.pos.x, this.goal.y - this.pos.y) };
  }

  get arrived(): boolean { return this.path.length === 0 && this.goal.distanceTo(this.pos) < 0.1; }

  /** Jump straight to a spot (travel between areas). */
  teleport(x: number, z: number): void {
    this.pos.set(x, z); this.goal.set(x, z); this.path = [];
    this.root.position.set(x, 0, z); // y snaps to the ground next update
  }

  /** Walk straight to a spot (no grid path), facing (fx, fz) when there. */
  walkTo(x: number, z: number, fx: number, fz: number): void { this.path = []; this.goal.set(x, z); this.face.set(fx, fz); }

  /** The world slid by dz rows (journey streaming): move with it so nothing appears to change. */
  shiftZ(dz: number): void {
    this.pos.y -= dz; this.goal.y -= dz; this.face.y -= dz;
    for (const p of this.path) p.y -= dz;
    this.root.position.z -= dz;
  }

  /** Turn to face a point without moving. */
  faceTo(fx: number, fz: number): void { this.face.set(fx, fz); }

  setTool(kind: 'none' | 'pick' | 'blade'): void {
    this.tool.visible = kind !== 'none';
    (this.tool.material as THREE.MeshLambertMaterial).color.setHex(kind === 'blade' ? 0xc9d2da : 0x8b6a45);
  }

  swing(power = 1): void { this.swingT = 0; this.swingPower = power; }

  update(dt: number): void {
    const next = this.path[0] ?? this.goal;
    const d = next.clone().sub(this.pos);
    const dist = d.length();
    const moving = dist > 0.05;
    if (moving) {
      this.pos.add(d.multiplyScalar(Math.min(1, (4 * dt) / dist)));
      this.walkPhase += dt * 10;
    } else {
      if (this.path.length) this.path.shift();
      this.walkPhase *= 0.8;
    }
    const look = moving ? next : this.face;
    const yaw = Math.atan2(look.x - this.pos.x, look.y - this.pos.y);
    let dy = yaw - this.root.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.root.rotation.y += dy * Math.min(1, dt * 7); // gentle turns
    const gy = this.world.heightAt(Math.floor(this.pos.x), Math.floor(this.pos.y)) + 1;
    const py = this.root.position.y;
    this.root.position.set(this.pos.x, py === 0 ? gy : py + (gy - py) * Math.min(1, dt * 10), this.pos.y);
    const leg = moving ? Math.sin(this.walkPhase) * 0.6 : 0;
    this.legL.rotation.x = leg; this.legR.rotation.x = -leg;
    this.armL.rotation.x = -leg * 0.8;
    this.swingT = Math.min(1, this.swingT + dt * 4.5);
    const s = this.swingT < 1 ? Math.sin(this.swingT * Math.PI) : 0;
    this.armR.rotation.x = moving ? leg * 0.8 : -s * 1.9 * this.swingPower;
  }
}

/** Small cube bursts for breaking blocks and hits. */
export class Particles {
  private pool: { m: THREE.Mesh; v: THREE.Vector3; life: number }[] = [];
  constructor(private scene: THREE.Scene) {}

  burst(at: THREE.Vector3, color: number, n = 10): void {
    for (let i = 0; i < n; i++) {
      let p = this.pool.find((q) => q.life <= 0);
      if (!p) {
        p = { m: new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), new THREE.MeshLambertMaterial()), v: new THREE.Vector3(), life: 0 };
        this.pool.push(p);
        this.scene.add(p.m);
      }
      (p.m.material as THREE.MeshLambertMaterial).color.setHex(color);
      p.m.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6));
      p.v.set((Math.random() - 0.5) * 4, 2 + Math.random() * 3, (Math.random() - 0.5) * 4);
      p.life = 0.6 + Math.random() * 0.4;
      p.m.visible = true;
    }
  }

  update(dt: number): void {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.v.y -= 12 * dt;
      p.m.position.addScaledVector(p.v, dt);
      p.m.rotation.x += dt * 5; p.m.rotation.y += dt * 4;
      p.m.scale.setScalar(Math.max(0.01, Math.min(1, p.life * 2)));
      if (p.life <= 0) p.m.visible = false;
    }
  }
}
