// Scenery that isn't blocks: water around the island, swaying grass tufts, night fireflies.
import * as THREE from 'three';
import { Block, type VoxelWorld } from './voxel';

export const WATER_Y = 7.55;

export function createWater(scene: THREE.Scene, world: VoxelWorld): THREE.Mesh {
  const g = new THREE.PlaneGeometry(600, 600);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.MeshPhongMaterial({
    color: 0x3a7cb0, specular: 0xa8c8e8, shininess: 90, transparent: true, opacity: 0.88,
  }));
  m.position.set(world.sx / 2, WATER_Y, world.sz / 2);
  m.receiveShadow = true;
  scene.add(m);
  return m;
}

function bladeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const greens = ['#5e9e45', '#71b153', '#4f8a3a', '#82c060'];
  for (let i = 0; i < 9; i++) {
    const x = 2 + i * 3 + (i % 2);
    const h = 14 + ((i * 7) % 15);
    g.fillStyle = greens[i % greens.length];
    g.fillRect(x, 32 - h, 2, h);
    g.fillRect(x + (i % 2 ? 1 : -1), 32 - h - 2, 1, 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Instanced crossed-quad grass tufts with a wind sway in the vertex shader. */
export class GrassField {
  mesh: THREE.InstancedMesh | null = null;
  private time = { value: 0 };
  private material: THREE.MeshLambertMaterial;
  private geo: THREE.BufferGeometry;

  constructor(private scene: THREE.Scene) {
    const a = new THREE.PlaneGeometry(0.9, 0.55); a.translate(0, 0.275, 0);
    const b = a.clone(); b.rotateY(Math.PI / 2);
    const merged = new THREE.BufferGeometry();
    const pos = [...a.attributes.position.array, ...b.attributes.position.array];
    const uv = [...a.attributes.uv.array, ...b.attributes.uv.array];
    const idx = [...a.index!.array, ...[...b.index!.array].map((i) => i + 4)];
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(8).fill([0, 1, 0]).flat(), 3)); // lit like the ground
    merged.setIndex(idx);
    this.geo = merged;
    this.material = new THREE.MeshLambertMaterial({ map: bladeTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz;
        float sway = sin(uTime * 1.8 + ip.x * 0.7 + ip.z * 0.5) * 0.09 + sin(uTime * 3.1 + ip.z) * 0.03;
        transformed.x += sway * position.y * 2.0;
        transformed.z += sway * position.y * 1.2;`);
    };
  }

  build(world: VoxelWorld): void {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); }
    const spots: [number, number, number][] = [];
    for (let x = 0; x < world.sx; x++) for (let z = 0; z < world.sz; z++) {
      const h = world.heightAt(x, z);
      if (world.get(x, h, z) !== Block.Grass || world.get(x, h + 1, z) !== Block.Air) continue;
      const r = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
      if (r - Math.floor(r) > 0.38) continue;
      spots.push([x, h + 1, z]);
    }
    const mesh = new THREE.InstancedMesh(this.geo, this.material, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    spots.forEach(([x, y, z], i) => {
      const r = (Math.sin(x * 3.1 + z * 7.7) + 1) / 2;
      p.set(x + 0.3 + r * 0.4, y, z + 0.7 - r * 0.4);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r * Math.PI);
      s.setScalar(0.8 + r * 0.5);
      mesh.setMatrixAt(i, m.compose(p, q, s));
    });
    this.mesh = mesh;
    this.scene.add(mesh);
  }

  update(t: number): void { this.time.value = t / 1000; }
}

export class Fireflies {
  private points: THREE.Points;
  private base: Float32Array;
  constructor(scene: THREE.Scene, world: VoxelWorld, n = 90) {
    this.base = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * world.sx, z = Math.random() * world.sz;
      this.base.set([x, world.heightAt(Math.floor(x), Math.floor(z)) + 1.5 + Math.random() * 2.5, z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.base.slice(), 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({
      color: 0xfff3a0, size: 0.22, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    scene.add(this.points);
  }
  update(t: number, daylight: number): void {
    const mat = this.points.material as THREE.PointsMaterial;
    mat.opacity = (1 - daylight) * 0.95;
    this.points.visible = mat.opacity > 0.01;
    if (!this.points.visible) return;
    const p = this.points.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const k = t / 1000 + i * 1.7;
      p.setXYZ(i, this.base[i * 3] + Math.sin(k * 0.6) * 0.8, this.base[i * 3 + 1] + Math.sin(k * 1.3) * 0.3, this.base[i * 3 + 2] + Math.cos(k * 0.5) * 0.8);
    }
    p.needsUpdate = true;
  }
}

/** Little red berries on top of berry bushes (rebuilt when bushes change). */
export class BerryDots {
  private mesh: THREE.InstancedMesh | null = null;
  constructor(private scene: THREE.Scene) {}
  build(world: VoxelWorld, picked: (b: { x: number; z: number }) => boolean = () => false): void {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); }
    const live = world.bushes.filter((b) => world.get(b.x, b.base, b.z) === Block.Leaves && !picked(b)); // picked bushes stay, berries regrow
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), new THREE.MeshLambertMaterial({ color: 0xd6304a }), live.length * 5);
    const mat = new THREE.Matrix4();
    let i = 0;
    for (const b of live) for (let k = 0; k < 5; k++) {
      const a = k * 1.3 + b.x, r = 0.3 + (k % 2) * 0.12;
      mat.makeTranslation(b.x + 0.5 + Math.cos(a) * r, b.base + 0.5 + (k % 3) * 0.2 + 0.1, b.z + 0.5 + Math.sin(a) * r);
      m.setMatrixAt(i++, mat);
    }
    this.mesh = m;
    this.scene.add(m);
  }
}
