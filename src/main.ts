// Phase 1 prototype: type words to chop trees in a small voxel meadow.
import * as THREE from 'three';
import { VoxelWorld, Block, type Tree } from './world/voxel';
import { createScene } from './world/scene';
import { TypingSession } from './typing/engine';
import { SkillModel, TIERS } from './typing/adaptive';
import { pickPrompt } from './typing/content';
import { Hud } from './ui/hud';

const world = new VoxelWorld(64, 32, 64);
world.generate(Math.floor(Math.random() * 1e6));

const center = new THREE.Vector3(world.sx / 2, 8, world.sz / 2);
const { renderer, scene, camera, controls } = createScene(
  document.getElementById('world') as HTMLCanvasElement, center, world.sx,
);

const material = new THREE.MeshLambertMaterial({ vertexColors: true });
let mesh = new THREE.Mesh(world.buildGeometry(), material);
mesh.castShadow = mesh.receiveShadow = true;
scene.add(mesh);

function rebuild(): void {
  mesh.geometry.dispose();
  mesh.geometry = world.buildGeometry();
}

// Target highlight: glowing box drawn through leaves + bouncing arrow above the canopy.
const marker = new THREE.Group();
const glow = new THREE.Mesh(
  new THREE.BoxGeometry(1.12, 1.12, 1.12),
  new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: 0.45, depthTest: false }),
);
const edges = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.14, 1.14, 1.14)),
  new THREE.LineBasicMaterial({ color: 0xfff6c0, depthTest: false }),
);
glow.renderOrder = edges.renderOrder = 10;
marker.add(glow, edges);
scene.add(marker);

const arrow = new THREE.Mesh(
  new THREE.ConeGeometry(0.6, 1.4, 4),
  new THREE.MeshBasicMaterial({ color: 0xffd84a }),
);
arrow.rotation.x = Math.PI; // point down
scene.add(arrow);
let arrowBaseY = 0;

const hud = new Hud(document.getElementById('hud')!);
const skill = new SkillModel(0);
let wood = 0;
let target: Tree | null = null;
let session: TypingSession;

function topLog(t: Tree): number {
  for (let y = t.base + t.height; y >= t.base; y--) if (world.get(t.x, y, t.z) === Block.Log) return y;
  return -1;
}

function nextTree(): Tree | null {
  const standing = world.trees.filter((t) => topLog(t) >= 0);
  if (!standing.length) return null;
  const cam = camera.position;
  standing.sort((a, b) => (a.x - cam.x) ** 2 + (a.z - cam.z) ** 2 - ((b.x - cam.x) ** 2 + (b.z - cam.z) ** 2));
  return standing[0];
}

function newSession(): void {
  if (!target || topLog(target) < 0) target = nextTree();
  session = new TypingSession(pickPrompt(skill.tier, skill.weakKeys(), session?.target));
  if (target) {
    marker.position.set(target.x + 0.5, topLog(target) + 0.5, target.z + 0.5);
    arrowBaseY = target.base + target.height + 2.5;
    arrow.position.set(target.x + 0.5, arrowBaseY, target.z + 0.5);
  }
  marker.visible = arrow.visible = !!target;
  render();
}

function chop(): void {
  if (!target) return;
  const y = topLog(target);
  if (y < 0) return;
  world.set(target.x, y, target.z, Block.Air);
  wood++;
  if (topLog(target) < 0) {
    // Trunk gone: clear its canopy.
    const top = target.base + target.height - 1;
    for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      if (world.get(target.x + dx, top + dy, target.z + dz) === Block.Leaves) world.set(target.x + dx, top + dy, target.z + dz, Block.Air);
    }
  }
  rebuild();
}

function render(): void {
  hud.showSession(session, target ? 'Type to chop the marked log' : 'All trees gathered — nice work!', skill.tier <= 1);
  hud.setStats([
    `Wood: ${wood}`,
    `Level: ${TIERS[skill.tier].name}`,
    `WPM: ${skill.wpm.toFixed(0)}  ·  Accuracy: ${(skill.accuracy * 100).toFixed(0)}%`,
    `Practice keys: ${skill.weakKeys().join(' ').toUpperCase() || '—'}`,
  ]);
}

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
  e.preventDefault();
  const r = session.input(e.key);
  if (r === 'wrong') hud.slip();
  if (r === 'done') {
    skill.record(session.stats(), session.missedKeys, true);
    chop();
    newSession();
    return;
  }
  render();
});

newSession();

renderer.setAnimationLoop((t) => {
  const pulse = 0.5 + 0.5 * Math.sin(t / 220);
  (glow.material as THREE.MeshBasicMaterial).opacity = 0.3 + pulse * 0.35;
  arrow.position.y = arrowBaseY + pulse * 0.6;
  arrow.rotation.y = t / 600;
  controls.update();
  renderer.render(scene, camera);
});
