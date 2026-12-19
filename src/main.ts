// Phase 2: start menu over a live world, save/resume, chop/mine/craft by day, typed combat by night.
import * as THREE from 'three';
import { VoxelWorld, Block, hash3, valueNoise, isTreePart, type Tree } from './world/voxel';
import { say, VOICE_LINES, type VoiceId } from './ui/voice';
import { createScene } from './world/scene';
import { TypingSession, type SessionStats } from './typing/engine';
import { SkillModel, TIERS, type TierId } from './typing/adaptive';
import { promptFor, phraseFor, focusWord, type Activity } from './typing/content';
import { Hud } from './ui/hud';
import { showStartMenu, type RunSetup } from './ui/menu';
import { DIFFICULTIES, LEARN_STAGES, loadSave, writeSave, type SaveData, type Difficulty } from './game/save';
import { ActiveClock } from './game/clock';
import { RECIPES, whyNot } from './game/recipes';
import { DayNight, NIGHT_MS, CYCLE_MS, DAY_MS } from './game/daynight';
import { MobManager, type MobKind, type Mob } from './game/mobs';
import { loadSettings, saveSettings, type CamMode } from './game/settings';
import { createAtlas } from './world/textures';
import { createWater, GrassField, Fireflies, BerryDots } from './world/decor';
import { Player, Particles } from './game/player';
import { AREAS, AREA_ORDER, type AreaId } from './game/areas';
import { PathGrid, sides, type Cell } from './world/path';
import { Farm, Nursery, GROW_MS, RIPE, type FarmTask } from './game/farm';
import { openActionMenu, bigKeyPrompt, lastBigKey, type MenuTab, type GuideStep } from './ui/actionmenu';
import { QuestLog, type Giver, type QuestEvent } from './game/quests';
import { MATERIALS, wallPlan, nextWallCell, nextUpgradeCell, builtCount, type WallCell } from './game/build';
import { runPlacement } from './ui/placement';
import { currentUser, loadCloudSave, pushCloudSave, submitRun } from './net/account';
import { showAccount } from './ui/account';
import { showLeaderboard } from './ui/leaderboard';
import { BASE, DIFF_MULT, points as taskPoints, stars as taskStars } from './game/scoring';

type Mode = 'chop' | 'mine' | 'pick' | 'plant' | 'water' | 'harvest' | 'tree' | 'craft' | 'build' | 'fuel' | 'idle';
type FarmMode = 'plant' | 'water' | 'harvest';
const isFarm = (m: Mode): m is FarmMode => m === 'plant' || m === 'water' || m === 'harvest';
const ACTIVITY = (m: Mode): Activity => (m === 'craft' || m === 'build' ? 'craft' : 'gather');
const MAX_HP = 100;

const hudRoot = document.getElementById('hud')!;
const canvas = document.getElementById('world') as HTMLCanvasElement;
const newSeed = () => Math.floor(Math.random() * 1e6);
let signedIn = false;

/** World + renderer, created once so the start menu has a live backdrop. */
function createEnv(seed: number, edits?: [number, Block][]) {
  const world = new VoxelWorld(64, 32, 64);
  world.generate(seed);
  if (edits) world.applyEdits(edits);
  const center = new THREE.Vector3(world.sx / 2, 8, world.sz / 2);
  const parts = createScene(canvas, center, world.sx);
  // See-through: terrain in front of the character gets a soft dithered hole around them on screen.
  const seeThrough = {
    uCenter: { value: new THREE.Vector2(-9999, -9999) }, // device pixels
    uRadius: { value: 0 },
    uDepth: { value: 0 }, // character's view-space distance
  };
  const terrainMat = new THREE.MeshLambertMaterial({ map: createAtlas(), vertexColors: true });
  terrainMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, seeThrough);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `uniform vec2 uCenter; uniform float uRadius; uniform float uDepth;
        float bayer4(vec2 p) {
          int i = int(mod(p.x, 4.0)) + int(mod(p.y, 4.0)) * 4;
          float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
          return (m[i] + 0.5) / 16.0;
        }
        void main() {`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uRadius > 0.0 && vViewPosition.z < uDepth - 0.6) {
          float d = distance(gl_FragCoord.xy, uCenter) / uRadius;
          float cut = (1.0 - smoothstep(0.55, 1.0, d)) * 0.8; // keep ~20% at the center
          if (bayer4(gl_FragCoord.xy) < cut) discard;
        }`);
  };
  const mesh = new THREE.Mesh(world.buildGeometry(), terrainMat);
  mesh.castShadow = mesh.receiveShadow = true;
  parts.scene.add(mesh);
  createWater(parts.scene, world);
  const grass = new GrassField(parts.scene);
  grass.build(world);
  const env = {
    ...parts, world, mesh, seed, grass, seeThrough,
    onFrame: (_t: number) => {},
    rebuild() { mesh.geometry.dispose(); mesh.geometry = world.buildGeometry(); },
    reset(s: number) { env.seed = s; world.generate(s); env.rebuild(); grass.build(world); },
  };
  parts.renderer.setAnimationLoop((t) => {
    env.onFrame(t);
    grass.update(t);
    parts.controls.update();
    if (import.meta.env.DEV && (window as unknown as { __bht?: { noRender?: boolean } }).__bht?.noRender) parts.camera.updateMatrixWorld();
    else parts.renderer.render(parts.scene, parts.camera);
  });
  return env;
}
type Env = ReturnType<typeof createEnv>;

async function boot(): Promise<void> {
  const user = await currentUser().catch(() => null);
  const local = loadSave();
  const cloud = user ? await loadCloudSave().catch(() => null) : null;
  // Newest save wins (device vs. online).
  const existing = cloud && (!local || cloud.savedAt > local.savedAt) ? cloud : local;
  signedIn = !!user;
  const env = createEnv(existing?.seed ?? newSeed(), existing?.edits);
  env.controls.autoRotate = true;
  env.controls.autoRotateSpeed = 0.6;
  const choice = await showStartMenu(hudRoot, existing, {
    who: user?.username ?? null,
    onAccount: () => showAccount(hudRoot, () => location.reload()),
    onBoards: () => showLeaderboard(hudRoot),
  });
  env.controls.autoRotate = false;
  if (choice.kind !== 'continue' && existing) env.reset(newSeed());
  if (choice.kind === 'continue' && existing) {
    startGame(env, {
      difficulty: existing.difficulty, lettersOnly: !!existing.lettersOnly, skipTutorial: !!existing.skipGuides,
      typingMode: existing.typingMode ?? 'adaptive', learnStage: existing.learnStage ?? 0, startTier: existing.skill.tier as TierId, placement: false,
    }, existing);
  } else if (choice.kind === 'new') {
    const setup = choice.setup;
    let intro = '';
    if (setup.typingMode === 'adaptive' && setup.placement) {
      const r = await runPlacement(hudRoot, setup.lettersOnly ? 3 : 5);
      setup.startTier = r.tier;
      intro = `Placement: ${TIERS[r.tier].name} · ${r.wpm.toFixed(0)} WPM · ${(r.accuracy * 100).toFixed(0)}% accuracy`;
    }
    startGame(env, setup, null, intro);
  }
}

/** Dev-only test hook for scripted playtests (stripped from production builds by Vite). */
type TestHook = { timeScale: number; noRender: boolean; events: { t: number; kind: string; data?: unknown }[] } & Record<string, unknown>;
const TEST: TestHook | null = import.meta.env.DEV ? ((window as unknown as { __bht?: TestHook }).__bht ??= { timeScale: 1, noRender: false, events: [] }) : null;
const testLog = (kind: string, data?: unknown) => { if (TEST) TEST.events.push({ t: performance.now(), kind, data }); };

function startGame(env: Env, setup: RunSetup, save: SaveData | null, intro = ''): void {
  const { difficulty, lettersOnly, skipTutorial } = setup;
  const { world, scene, camera, sun, hemi } = env;

  // Camp: campfire at the map center. Mobs walk toward it at night.
  const camp = new THREE.Vector3(Math.floor(world.sx / 2), 0, Math.floor(world.sz / 2));
  camp.y = world.heightAt(camp.x, camp.z) + 1;
  const fireGroup = new THREE.Group();
  const logMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2b });
  for (const r of [0, Math.PI / 2]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.22, 0.22), logMat);
    l.rotation.y = r; l.position.y = 0.11; l.castShadow = true;
    fireGroup.add(l);
  }
  const flame = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.6, 0.45), new THREE.MeshBasicMaterial({ color: 0xffa23a }));
  flame.position.y = 0.5;
  const fire = new THREE.PointLight(0xff9a3c, 1, 16, 1.6);
  fire.position.y = 1.2;
  fireGroup.add(flame, fire);
  fireGroup.position.set(camp.x + 0.5, camp.y, camp.z + 0.5);
  scene.add(fireGroup);

  // Target highlight for gathering.
  const marker = new THREE.Group();
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: 0.45, depthTest: false });
  const glow = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.12, 1.12), glowMat);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.14, 1.14, 1.14)),
    new THREE.LineBasicMaterial({ color: 0xfff6c0, depthTest: false }),
  );
  glow.renderOrder = edges.renderOrder = 10;
  marker.add(glow, edges);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 4), new THREE.MeshBasicMaterial({ color: 0xffd84a }));
  arrow.rotation.x = Math.PI;
  scene.add(marker, arrow);
  let arrowBaseY = 0;

  const player = new Player(scene, world, camp.x + 2, camp.z + 1);
  const fx = new Particles(scene);
  const fireflies = new Fireflies(scene, world);

  const grid = new PathGrid(world);
  grid.blocked.add(grid.key(camp.x, camp.z)); // campfire

  // Camp characters (original): guide, smith, farmer. They stand around the fire.
  const NPC_LOOK: Record<'Wren' | 'Brannoc' | 'Pip', { color: string; look: { shirt: number; pants: number; hair: number; skin?: number }; dx: number; dz: number }> = {
    Wren: { color: '#7fd0ff', look: { shirt: 0x3b5ea8, pants: 0x2a2f45, hair: 0xd9d2c0 }, dx: -1, dz: -1 },
    Brannoc: { color: '#ffb36b', look: { shirt: 0x7a3b2a, pants: 0x3a3030, hair: 0x2a1d14, skin: 0xb98a63 }, dx: 1, dz: -1 },
    Pip: { color: '#b6f28a', look: { shirt: 0xd8b13a, pants: 0x4d6b2c, hair: 0xb5552a }, dx: -1, dz: 1 },
  };
  const voiceColor = (g: Giver) => (g === 'Guide Book' ? '#ffd08a' : NPC_LOOK[g].color);
  const npcs = (Object.keys(NPC_LOOK) as ('Wren' | 'Brannoc' | 'Pip')[]).map((g) => {
    const c = NPC_LOOK[g];
    const n = new Player(scene, world, camp.x + c.dx + 0.5, camp.z + c.dz + 0.5, c.look);
    n.faceTo(camp.x + 0.5, camp.z + 0.5);
    grid.blocked.add(grid.key(camp.x + c.dx, camp.z + c.dz));
    return n;
  });
  let goalKey = '';

  /** Path to the nearest reachable goal cell; re-plans only when the goal set changes. */
  function walkTo(goals: Cell[], fx: number, fz: number): boolean {
    const key = goals.map((g) => `${g.x},${g.z}`).join(';');
    if (key === goalKey) { player.faceTo(fx, fz); return true; }
    const path = grid.find(player.cell, goals);
    if (!path) return false;
    goalKey = key;
    player.followPath(grid.smooth(player.cell, path), fx, fz); // straight lines, not zig-zags
    return true;
  }

  const campSpots: Cell[] = [];
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) === 2) campSpots.push({ x: camp.x + dx, z: camp.z + dz });
  }

  /** Position the character for the current activity. */
  function placePlayer(): void {
    const at = (c: { x: number; z: number }) => walkTo(sides(c.x, c.z), c.x + 0.5, c.z + 0.5);
    if (fighting()) {
      const m = mobs.locked;
      walkTo(campSpots, m ? m.x + 0.5 : camp.x + 0.5, m ? m.z + 0.5 : camp.z + 0.5);
    } else if (mode === 'fuel') walkTo(campSpots, camp.x + 0.5, camp.z + 0.5);
    else if (mode === 'build' && buildCell) at(buildCell);
    else if (isFarm(mode) && farmTask) at(farmTask.plot);
    else if (mode === 'tree' && stump) at(stump);
    else if (mode === 'craft') {
      if (RECIPES[recipeIdx].atFire || !tools.has('bench')) walkTo(campSpots, camp.x + 0.5, camp.z + 0.5);
      else at(bench);
    } else if (mode === 'idle') {
      const n = area === 'meadow' ? npcs[(['Wren', 'Brannoc', 'Pip'] as Giver[]).indexOf(idleFace)] : undefined;
      walkTo(campSpots, n ? n.root.position.x : camp.x + 0.5, n ? n.root.position.z : camp.z + 0.5);
    } else if (target) at(target);
    else walkTo(campSpots, camp.x + 0.5, camp.z + 0.5);
    player.setTool(fighting() ? (tools.has('sword') ? 'blade' : 'none') : mode === 'mine' ? 'pick' : 'none');
  }

  const hud = new Hud(hudRoot);
  const labels = document.createElement('div');
  hudRoot.appendChild(labels);
  const mobs = new MobManager(scene, world, labels, camp);
  mobs.onWallBreak = (x, z) => {
    if (!lessons.has('wallbreak')) { lessons.add('wallbreak'); announce('Wren', 'A creature broke part of the wall! Be sure to rebuild it (Tab → Build).'); }
    env.rebuild();
    fx.burst(new THREE.Vector3(x + 0.5, world.heightAt(x, z) + 1.5, z + 0.5), 0x8a6a45, 16);
    persist();
  };
  const settings = loadSettings();
  mobs.autoTarget = settings.autoTarget;
  document.body.classList.toggle('prompt-mid', settings.promptMiddle);

  const maxTier: TierId = lettersOnly ? 3 : 5;
  const cap = (t: number) => Math.min(t, maxTier) as TierId;
  // Typing level: "learning" mode is set by stage and area (tutorial, then the meadow); "challenge" mode adapts.
  const learning = setup.typingMode === 'learn';
  const stage = LEARN_STAGES[setup.learnStage] ?? LEARN_STAGES[0];
  const tutDoneAtStart = save ? (save.tutorialDone ?? true) : skipTutorial;
  const startTier = learning ? cap(tutDoneAtStart ? stage.meadow : stage.tutorial) : cap(setup.startTier);
  const skill = save ? SkillModel.fromJSON(save.skill) : new SkillModel(startTier);
  skill.maxTier = maxTier;
  skill.locked = learning;
  if (skill.tier > maxTier) skill.tier = maxTier;
  const inv: Record<string, number> = { wood: 0, stone: 0, torch: 0, seeds: 0, treeseed: 0, sunroot: 0, berries: 0, ...(save?.inventory ?? {}) };
  if (inv.elderwood) { inv.wood += inv.elderwood; } delete inv.elderwood; // older saves: all wood is just wood now
  const farm = new Farm(scene, world, camp.x, camp.z, save?.farm);
  const nursery = new Nursery(scene, world, save?.saplings);
  // ---- Areas ----
  let area: AreaId = (save?.area as AreaId) ?? 'meadow';
  const unlocked = new Set<AreaId>((save?.areas as AreaId[]) ?? ['meadow']);
  const areaEdits: Record<string, [number, Block][]> = { ...(save?.areaEdits ?? {}) };
  const berries = new BerryDots(scene);
  const bench = { x: camp.x + 2, z: camp.z }; // workbench spot
  // ----- Campfire fuel: holds 10 wood; a full fire lasts from dawn to dusk. Out = no creature markers. -----
  const FUEL_MAX = 10;
  let fuel = save?.fireFuel ?? FUEL_MAX;
  const FUEL_WARN: Record<Difficulty, number> = { beginner: 5, intermediate: 4, advanced: 3, expert: 2 }; // easier = earlier warning
  let fuelWarned = false, fuelOutNoted = false, fireLesson = false, lessonOut = false;
  const fireOut = () => lessonOut || (fuel <= 0 && difficulty !== 'beginner'); // Gentle: embers still show markers
  const TUT_REACH = Math.hypot(bench.x - camp.x, bench.z - camp.z) + 1.5; // reach past the workbench's far edge
  const quests = new QuestLog(save?.quests, skipTutorial);
  quests.stateNow = () => questState();
  quests.ready = () => !tut && (!guidesOn || (!cycle.isNight && cycle.phaseLeftS > 25 && frozen === 0 && !paused && !menuOpen && !midWord())); // never right before nightfall // guided: daylight, never mid-word
  {
    const emit = quests.emit.bind(quests);
    quests.emit = (e, n = 1, d) => { evt[e] = (evt[e] ?? 0) + n; if (!tut) emit(e, n, d); };
  }
  /** Creatures still to come from tonight (or the next night) through the end of night 4. */
  const creaturesToNight4 = () => {
    let total = 0;
    const first = cycle.isNight && nightOver ? cycle.day + 1 : cycle.day;
    for (let d = Math.max(2, first); d <= Math.max(4, first); d++) total += nightPlan(d).n;
    return total;
  };
  const questState = () => ({
    creaturesToNight4: creaturesToNight4(),
    tools, wallBuilt: builtCount(world, plan), isNight: cycle.isNight, nightInS: cycle.isNight ? 0 : cycle.phaseLeftS,
    wood: inv.wood, seeds: inv.seeds, plots: farm.plots.length, thirsty: farm.plots.filter((p) => !p.watered && p.stage < 3).length, ripe: farm.ripeCount,
  });
  // Every quest line is a freeze you confirm with Enter; intros then stay pinned as the current job.
  quests.onSay = (who, text, kind) => {
    if (kind === 'outro' && quests.current?.id === 'harvest' && guidesOn) { announce(who, text); announce('Pip', 'Don’t forget to replant your crops!'); return; }
    if (!guidesOn) { hud.toast(`💬 ${who}: ${text}`, 7000); if (kind === 'intro' && quests.started && !quests.current?.noPin) hud.task(`${who}:`, text, voiceColor(who)); return; }
    announce(who, text).then(() => { if (kind === 'intro' && quests.started && !quests.current?.noPin) hud.task(`${who}:`, text, voiceColor(who)); });
  };
  quests.onGift = (rw) => {
    for (const [k, n] of Object.entries(rw)) inv[k] = (inv[k] ?? 0) + n;
    hud.toast(`🎁 Gift: ${Object.entries(rw).map(([k, n]) => `+${n} ${k === 'seeds' ? 'Sunroot seeds' : k}`).join(', ')}`, 6000);
    persist();
  };
  quests.onReward = (rw) => {
    for (const [k, n] of Object.entries(rw)) inv[k] = (inv[k] ?? 0) + n;
    hud.toast(`✅ Quest complete! ${Object.entries(rw).map(([k, n]) => `+${n} ${k}`).join(', ')}`, 6000);
    persist();
  };
  let guiding = false;
  quests.onBegin = (q) => {
    if (q.unlock && !unlocked.has(q.unlock as AreaId)) unlockArea(q.unlock as AreaId);
    if (q.giveTool && !tools.has(q.giveTool)) { tools.add(q.giveTool); hud.toast('📖 You got the Guide Book!', 5000, true); persist(); }
    if (q.id === 'forest') { // ready to move on: go now, or stay (points wait until you go)
      (async () => {
        await dialogChain;
        await waitFor(() => !paused && !menuOpen && frozen === 0 && !midWord() && !cycle.isNight);
        const go = await askChoice('Go to the Whispering Forest now?', ['🌲 Go now', '🏕️ Stay a little longer']);
        if (go === 0) { await runJourney('forest'); return; }
        hud.centerNote('⭐ No points while you stay. Go to the forest to earn points again! (Camp → Travel)', 6000);
      })();
      return;
    }
    if (!q.guide || guiding || !guidesOn) return;
    guiding = true;
    // Let the character finish their line, then freeze and show the big TAB key.
    setTimeout(async () => {
      // Wait until the guided action can actually be done (e.g. something is ripe), and it is daytime for farm/gather.
      const item = q.guide![q.guide!.length - 1].item ?? '';
      const [m, arg] = item.split(':');
      const ready = () => m === 'travel' ? !cycle.isNight && frozen === 0 && !menuOpen : !cycle.isNight || m === 'craft' || m === 'build'
        ? (m === 'craft' ? !blockedFor('craft', Math.max(0, RECIPES.findIndex((rc) => rc.id === arg)))
          : m === 'build' ? !blockedFor('build', recipeIdx, Math.max(0, MATERIALS.findIndex((mt) => mt.id === arg)))
          : m ? !blockedFor(m as Mode) : true) && frozen === 0 && !menuOpen
        : false;
      await waitFor(() => quests.current !== q || (ready() && !paused && !midWord()));
      if (quests.current !== q) { guiding = false; return; }
      frozen++; syncClock();
      const go = await bigKeyPrompt(hudRoot, 'TAB', 'Press TAB to open your menu', ['Tab']);
      frozen--; syncClock();
      if (go) await openMenu(q.guide);
      guiding = false;
    }, 300);
  };
  let lastRemind = '';
  const questTick = () => {
    const st = questState();
    quests.check(st);
    hud.setQuest(quests.shown(st));
    // Live instruction for quests that depend on the situation (e.g. farming).
    const q = quests.current;
    const text = q?.remind && frozen === 0 && !cycle.isNight ? q.remind(st) : '';
    if (text && text !== lastRemind) { lastRemind = text; hud.task(`${q!.giver}:`, text, voiceColor(q!.giver)); }
    // Sticky-note reminders (after the tutorial).
    const notes: { id: string; text: string; n: number }[] = [];
    if (!tut) {
      const standing = world.trees.filter((t) => topOf(t, world.gen.log) >= 0).length;
      if (inv.wood <= 5) notes.push({ id: 'wood', n: -inv.wood, text: `🪵 Low on wood (${inv.wood}). Chop some trees!` });
      if (tools.has('pickaxe') && inv.stone <= 3) notes.push({ id: 'stone', n: -inv.stone, text: `🪨 Low on stone (${inv.stone}). Mine some rocks!` });
      const home = area === 'meadow';
      if (home && farm.ripeCount) notes.push({ id: 'ripe', n: farm.ripeCount, text: `🧺 ${farm.ripeCount} Sunroot ripe. Harvest it!` });
      if (home && st.thirsty) notes.push({ id: 'thirsty', n: st.thirsty, text: `💧 ${st.thirsty} crop${st.thirsty > 1 ? 's are' : ' is'} thirsty. Water them!` });
      if (home && !farm.plots.length && inv.seeds > 0) notes.push({ id: 'seeds', n: inv.seeds, text: `🌱 You have ${inv.seeds} Sunroot seed${inv.seeds > 1 ? 's' : ''}. Plant them!` });
      if (hp < MAX_HP * 0.7) notes.push({ id: 'hurt', n: 0, text: !home ? '🫐 You are hurt. Make Berry Jam to heal! (Tab → Craft)' : inv.sunroot > 0
        ? '🍠 You are hurt. Roast Sunroot to heal! (Tab → Craft, or Fight at night)'
        : '🍠 You are hurt. Grow and roast Sunroot to heal.' });
      const wallLeft = plan.length - builtCount(world, plan);
      if (wallLeft > 0 && tools.has('bench') && MATERIALS.some((m) => canAfford(m.cost)))
        notes.push({ id: 'wall', n: 0, text: `🧱 Keep building your wall! (${plan.length - wallLeft}/${plan.length})` });
      if (home && standing <= 5) notes.push({ id: 'trees', n: -standing, text: `🌳 Only ${standing} tree${standing === 1 ? '' : 's'} left. Plant tree seeds!` });
    }
    hud.setNotes(notes);
  };
  let farmTask: FarmTask | null = null;
  let axeCarry = false;
  const tools = new Set<string>(save?.tools ?? []);
  if (save && (save.tutorialDone ?? true)) tools.add('axe'); // older saves
  const clock = new ActiveClock(save?.activeMs ?? 0);
  const cycle = new DayNight(save?.dayT ?? 0, save?.day ?? 1);
  let hp = save?.hp ?? MAX_HP;
  let inJourney = false; // set while walking between areas (declared early: persist() runs during setup)
  let momentum = 0; // error-free word streak, capped at 5
  let kills = 0;
  const runId = save?.runId ?? crypto.randomUUID();
  let keystrokes = save?.keystrokes ?? 0;
  let lastCloud = 0;
  let totalPoints = save?.points ?? 0;
  let starsEarned = save?.starsEarned ?? 0;
  let tasks = save?.tasks ?? 0;

  /** Score one finished task: stars popup + points. */
  /** A newer area is open but you're still here: leaderboard points wait until you move on. */
  const pointsPaused = () => !inJourney && AREA_ORDER.some((a) => unlocked.has(a) && AREA_ORDER.indexOf(a) > AREA_ORDER.indexOf(area));
  function score(base: number, st: SessionStats): void {
    if (tut || pointsPaused()) return; // Day 1 tutorial doesn't count; staying behind pauses points
    const target = TIERS[skill.tier].targetWpm;
    const s = taskStars(st, target);
    const p = taskPoints(base, st, target, difficulty, skill.assist);
    starsEarned += s; tasks++; totalPoints += p;
    hud.pop(`${'★'.repeat(s)}${'☆'.repeat(3 - s)}`, `+${p}`);
  }

  let mode: Mode = 'idle';
  let recipeIdx = 0;
  let target: Tree | null = null;
  let stump: Tree | null = null; // felled-tree spot for replanting
  let session = new TypingSession('');
  let notice = intro;
  let paused = false;
  // ---- Day-1 tutorial state. The real run (clock, points, skill) starts on Day 2. ----
  let tutorialDone = save ? (save.tutorialDone ?? true) : skipTutorial;
  const skipGuides = save ? !!save.skipGuides : skipTutorial;
  const guidesOn = !skipGuides; // skipping the tutorial also skips walkthroughs and lessons
  let tut = !tutorialDone;
  let frozen = 0; // dialogs/prompts holding the game still
  let idleFace: Giver = 'Wren';
  let tutCoach = false;
  let tutClockHl = false;
  let tutNoFail = false;
  const evt: Record<string, number> = {};
  let wheelCount = 0, dragDist = 0;
  let wasTypeable = false;
  let campFirstDay = -1;
  let idleMs = 0; // counts only during real play (not menus, dialogs or pause)
  let seenTreeDone = (save?.quests?.idx ?? 0) > 2;
  const lessons = new Set<string>(save?.lessons ?? []);
  let slipStreak = 0; // wrong keys in a row on the current letter
  let menuFreeze = false;
  let warned30 = -1; // day number we already warned about nightfall
  let seenLevelUp = !!save?.seenLevelUp;
  const waiters: { test: () => boolean; resolve: () => void }[] = [];
  /** True while the player is partway through a word (don't interrupt with dialogs or prompts). */
  const midWord = () => (fighting() ? (mobs.locked?.session.pos ?? 0) > 0 : session.pos > 0 && !session.done);
  const syncClock = () => { clock.paused = paused || menuFreeze || frozen > 0 || tut; };
  const still = () => paused || menuFreeze || frozen > 0;
  let menuOpen = false;

  // Night spawning state.
  let toSpawn: MobKind[] = [];
  let spawnTimer = 0;
  let spawnGap = 0;

  const blockFor = (m: Mode) => (m === 'mine' ? Block.Stone : m === 'pick' ? Block.Leaves : world.gen.log);
  const picked = new Map<string, number>(Object.entries(save?.bushPicked ?? {}));
  const bushKey = (b: { x: number; z: number }) => `${area}:${b.x},${b.z}`;
  const isPicked = (b: { x: number; z: number }) => picked.has(bushKey(b));
  const dayNow = () => (cycle.isNight ? cycle.day + 1 : cycle.day);
  const nodesFor = (m: Mode) => (m === 'mine' ? world.rocks : m === 'pick' ? world.bushes.filter((b) => !isPicked(b)) : world.trees);
  const combatWord = () => promptFor('combat', skill.tier, skill.weakKeys());
  // Night plan per monster difficulty. Night k=1 is the first real night (Day 2); everything ramps gently.
  type NightPlan = { n: number; group: [number, number]; phrase: number; hp: Record<MobKind, number>; brambleShare: number };
  function nightPlan(day: number): NightPlan {
    const k = Math.max(1, day - 1);
    const P = (n: number, group: [number, number], phrase: number, g: number, b: number, share: number): NightPlan =>
      ({ n: Math.min(30, n), group, phrase, hp: { gloomling: g, bramblback: b, thornsprite: g }, brambleShare: share });
    switch (difficulty) {
      case 'beginner': return P(3 + (k - 1), [1, 1], 1, 1, 2, k >= 2 ? 0.25 : 0);
      case 'intermediate': return P(4 + 2 * (k - 1), k >= 2 ? [1, 2] : [1, 1], 1, 1, 3, k >= 2 ? 0.33 : 0.2);
      case 'advanced': return P(5 + 3 * (k - 1), k >= 3 ? [2, 2] : [1, 2], k >= 3 ? 2 : 1, k >= 5 ? 2 : 1, k >= 4 ? 4 : 3, 0.33);
      default: return P(6 + 4 * (k - 1), k >= 3 ? [2, 3] : [1, 2], k >= 4 ? 3 : k >= 2 ? 2 : 1, k >= 3 ? 2 : 1, k >= 5 ? 5 : k >= 3 ? 4 : 3, 0.35);
    }
  }
  let tonight = nightPlan(save?.day ?? 1);
  /** Bramblbacks carry multi-word phrases on tougher nights. */
  const mobWord = (kind: MobKind) => kind === 'bramblback' && tonight.phrase > 1
    ? phraseFor(skill.tier, tonight.phrase, skill.weakKeys())
    : combatWord();
  let nightCraft = false; // true while crafting/building at night (not fighting)
  const plan = wallPlan(camp.x, camp.z);
  let matIdx = 0;
  let buildCell: WallCell | null = null;
  const canAfford = (cost: Record<string, number>) => Object.entries(cost).every(([k, n]) => (inv[k] ?? 0) >= n);
  let dayMode: Mode = 'chop';
  let nightOver = false; // all of tonight's creatures are gone: play as if it's day
  const nightActive = () => cycle.isNight && !nightOver;
  const fighting = () => nightActive() && !nightCraft;

  function topOf(t: Tree, b: Block): number {
    for (let y = t.base + t.height; y >= t.base; y--) if (world.get(t.x, y, t.z) === b) return y;
    return -1;
  }

  /** Of the closest few (sorted by straight distance), the one with the shortest walk — so with the wall up, trips out of camp head to what's nearest the gate. */
  function shortestWalk(from: { x: number; z: number }, list: Tree[]): Tree | null {
    let best: Tree | null = null, bestLen = Infinity;
    for (const t of list.slice(0, 10)) {
      if (best && Math.hypot(t.x - from.x, t.z - from.z) > bestLen) break; // even a straight line is longer
      const path = grid.find(from, sides(t.x, t.z));
      if (path && path.length < bestLen) { best = t; bestLen = path.length; }
    }
    return best;
  }
  /** Closest node to the character that it can actually walk to. */
  function nearest(m: Mode): Tree | null {
    const b = blockFor(m);
    const from = player.cell;
    const d = (t: Tree) => (t.x - from.x) ** 2 + (t.z - from.z) ** 2;
    const list = nodesFor(m).filter((t) => topOf(t, b) >= 0).sort((a, c) => d(a) - d(c));
    return shortestWalk(from, list);
  }

  function persist(force = false): void {
    if (inJourney) return; // nothing is saved mid-trip (you'd restart it from camp)
    const data: SaveData = {
      area, areas: [...unlocked], areaEdits: { ...areaEdits, [area]: [...world.edits] },
      version: 1, typingMode: setup.typingMode, learnStage: setup.learnStage, tutorialDone, skipGuides, seenLevelUp, lessons: [...lessons], runId, keystrokes, seed: env.seed, difficulty, lettersOnly, edits: area === 'meadow' ? [...world.edits] : (areaEdits.meadow ?? save?.edits ?? []), inventory: inv, tools: [...tools],
      activeMs: clock.activeMs, points: totalPoints, starsEarned, tasks, skill: skill.toJSON(), savedAt: Date.now(), day: cycle.day, dayT: cycle.t, hp, fireFuel: fuel, bushPicked: Object.fromEntries(picked), farm: farm.plots, saplings: nursery.saplings, quests: quests.toJSON(),
    };
    writeSave(data);
    // Online: push the save and report the run at most once a minute (or when pausing/leaving).
    if (signedIn && !tut && (force || performance.now() - lastCloud > 60_000)) {
      lastCloud = performance.now();
      pushCloudSave(data).catch(() => {});
      submitRun({ runId, difficulty, lettersOnly, points: totalPoints, activeMs: clock.activeMs, tasks, stars: starsEarned, keystrokes }).catch(() => {});
    }
  }

  const NIGHT_BLOCK = 'Too dangerous at night. Fight, craft or build until dawn.';
  /** Why an action can't run right now (null = ready). Also used for menu items. */
  function blockedFor(m: Mode, ri = recipeIdx, mi = matIdx): string | null {
    if (m === 'idle') return 'Back at the fire.';
    if (m === 'fuel') return inv.wood < 1 ? 'Need 1 wood' : fuel >= FUEL_MAX - 0.5 ? 'The fire is full.' : null;
    if (area !== 'meadow' && (isFarm(m) || m === 'tree')) return 'Farming happens at the Meadow Camp (Camp tab → Travel).';
    if (m === 'pick') return nightActive() ? NIGHT_BLOCK : nearest('pick') ? null : world.bushes.length ? 'No berries left. They grow back in 2 days.' : 'No berry bushes here.';
    if (m === 'chop' && !tools.has('axe')) return 'You need an axe.';
    if (m === 'craft') {
      if (RECIPES[ri].area && RECIPES[ri].area !== area) return 'Made in another place.';
      if (RECIPES[ri].heal && hp >= MAX_HP) return 'Your health is already full.';
      return whyNot(RECIPES[ri], inv, tools);
    }
    if (m === 'build') {
      const mat = MATERIALS[mi];
      if (mat.id === 'stone') { if (!nextUpgradeCell(world, plan)) return 'Build timber wall first, then upgrade it to stone.'; }
      else if (!nextWallCell(world, plan)) return 'The camp wall is complete. Broken sections show up here to repair.';
      return canAfford(mat.cost) ? null : `Need ${Object.entries(mat.cost).map(([k, n]) => `${n} ${k}`).join(', ')}`;
    }
    if (nightActive()) return NIGHT_BLOCK;
    if (m === 'mine' && !tools.has('pickaxe')) return 'Needs a Timber Pick (Craft at the Workbench).';
    if (m === 'chop' || m === 'mine') return nearest(m) ? null : m === 'chop' ? 'No trees left to chop.' : 'No rocks left.';
    if (m === 'plant') return inv.seeds <= 0 ? 'No Sunroot seeds yet.' : farm.nextFor('plant', inv.seeds) ? null : 'Every plot is planted.';
    if (m === 'water') return farm.nextFor('water', 0) ? null : 'Nothing needs water right now.';
    if (m === 'harvest') return farm.nextFor('harvest', 0) ? null : 'Nothing is ripe yet.';
    if (m === 'tree') return inv.treeseed <= 0 ? 'No tree seeds. Fell a whole tree to get some.' : nearestStump() ? null : 'No empty tree spots.';
    return null;
  }
  const blocked = () => (fighting() ? null : blockedFor(mode));

  function nearestStump(): Tree | null {
    const from = player.cell;
    const d = (t: Tree) => (t.x - from.x) ** 2 + (t.z - from.z) ** 2;
    const list = world.trees.filter((t) => topOf(t, world.gen.log) < 0 && !nursery.has(t.x, t.z)).sort((a, c) => d(a) - d(c));
    return shortestWalk(from, list);
  }

  /** Arrow keys / WASD: pick another tree or rock in that screen direction. */
  function retarget(dir: 'f' | 'b' | 'l' | 'r'): void {
    if (mode !== 'chop' && mode !== 'mine' && mode !== 'pick') return;
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0; fwd.normalize();
    const right = { x: -fwd.z, z: fwd.x };
    const v = dir === 'f' ? { x: fwd.x, z: fwd.z } : dir === 'b' ? { x: -fwd.x, z: -fwd.z } : dir === 'r' ? right : { x: -right.x, z: -right.z };
    const cur = target ?? player.cell;
    const cands = nodesFor(mode).filter((t) => t !== target && topOf(t, blockFor(mode)) >= 0).map((t) => {
      const dx = t.x - cur.x, dz = t.z - cur.z, dist = Math.hypot(dx, dz) || 1;
      const cos = (dx * v.x + dz * v.z) / dist;
      return { t, cos, score: dist * (2 - cos) };
    }).filter((c) => c.cos > 0.35).sort((a, b) => a.score - b.score);
    for (const c of cands.slice(0, 8)) {
      if (grid.find(player.cell, sides(c.t.x, c.t.z))) { target = c.t; newSession(); return; }
    }
  }

  function newSession(): void {
    if (fighting()) {
      session = new TypingSession('');
      marker.visible = arrow.visible = false;
      placePlayer();
      render();
      return;
    }
    buildCell = mode !== 'build' ? null : MATERIALS[matIdx].id === 'stone' ? nextUpgradeCell(world, plan) : nextWallCell(world, plan);
    farmTask = isFarm(mode) ? farm.nextFor(mode, inv.seeds, player.cell) : null;
    stump = mode === 'tree' ? nearestStump() : null;
    target = mode !== 'chop' && mode !== 'mine' && mode !== 'pick' ? null
      : target && nodesFor(mode).includes(target) && topOf(target, blockFor(mode)) >= 0 ? target : nearest(mode);
    const words = mode === 'craft' ? RECIPES[recipeIdx].words : mode === 'build' ? 2 : 3;
    session = blocked() ? new TypingSession('') : new TypingSession(promptFor(ACTIVITY(mode), skill.tier, skill.weakKeys(), session.target, words));
    marker.visible = arrow.visible = false;
    if (!blocked()) {
      let spot: { x: number; y: number; z: number; top: number } | null = null;
      if (target) spot = { x: target.x, z: target.z, y: topOf(target, blockFor(mode)), top: target.base + target.height + (mode === 'chop' ? 1.5 : mode === 'pick' ? 1 : 0.5) };
      else {
        const c = buildCell ?? farmTask?.plot ?? stump ?? (mode === 'craft' && tools.has('bench') && !RECIPES[recipeIdx].atFire ? bench : null);
        if (c) { const y = world.heightAt(c.x, c.z) + 1; spot = { x: c.x, z: c.z, y, top: y + 2 }; }
      }
      if (spot) {
        marker.position.set(spot.x + 0.5, spot.y + 0.5, spot.z + 0.5);
        arrowBaseY = spot.top + 1;
        arrow.position.set(spot.x + 0.5, arrowBaseY, spot.z + 0.5);
        marker.visible = arrow.visible = true;
      }
    }
    placePlayer();
    render();
  }

  function finishWord(stats: SessionStats, missed: Map<string, number>): void {
    if (!tut) skill.record(stats, missed, true);
    if (skill.changed === 'up') {
      if (!seenLevelUp) {
        seenLevelUp = true;
        announce('Wren', `You are getting faster! As you get better, the words get a little harder. New level: ${TIERS[skill.tier].name}.`);
      } else announce('Wren', `⬆️ Level up! New keys: ${TIERS[skill.tier].name}.`);
    } else if (skill.changed === 'down') hud.toast(`Let’s practice: ${TIERS[skill.tier].name}`, 4000);
    skill.changed = null;
    momentum = missed.size === 0 ? Math.min(5, momentum + 1) : 0;
  }

  function complete(): void {
    if (mode === 'tree' && stump) {
      nursery.plant(stump.x, stump.z);
      inv.treeseed--;
      quests.emit('tree');
      if (!seenTreeDone) { seenTreeDone = true; mode = 'idle'; }
      fx.burst(new THREE.Vector3(stump.x + 0.5, world.heightAt(stump.x, stump.z) + 1.3, stump.z + 0.5), 0x4b8f3f, 10);
      notice = 'Sapling planted! It grows into a tree while you play.';
      persist();
      return;
    }
    if (isFarm(mode) && farmTask) {
      const res = farm.apply(farmTask);
      quests.emit(farmTask.action);
      inv.seeds += res.seeds;
      inv.sunroot += res.sunroot;
      if (res.tilled) { env.rebuild(); env.grass.build(world); }
      fx.burst(new THREE.Vector3(farmTask.plot.x + 0.5, world.heightAt(farmTask.plot.x, farmTask.plot.z) + 1.3, farmTask.plot.z + 0.5),
        farmTask.action === 'water' ? 0x5aa7e0 : farmTask.action === 'harvest' ? 0xf0a43a : 0x5a3d26, 10);
      notice = farmTask.action === 'harvest' ? `Harvested ${res.sunroot} Sunroot${res.seeds ? ' and a seed' : ''}!` : '';
      persist();
      return;
    }
    if (mode === 'fuel') {
      if (inv.wood >= 1 && fuel < FUEL_MAX) {
        inv.wood -= 1; fuel = Math.min(FUEL_MAX, fuel + 2); // short word: 1 wood = 2 fuel
        fx.burst(new THREE.Vector3(camp.x + 0.5, camp.y + 0.6, camp.z + 0.5), 0xffa23a, 16);
        notice = `🔥 The fire is ${Math.round((fuel / FUEL_MAX) * 100)}% full.`;
        if ((fuel >= FUEL_MAX - 0.5 || inv.wood < 1) && nightActive()) nightCraft = false; // back to the fight
      }
      persist();
      return;
    }
    if (mode === 'build') {
      const mat = MATERIALS[matIdx];
      const upgrade = mat.id === 'stone';
      const c = upgrade ? nextUpgradeCell(world, plan) : nextWallCell(world, plan);
      if (c && canAfford(mat.cost)) {
        for (const [k, n] of Object.entries(mat.cost)) inv[k] -= n;
        const y = world.heightAt(c.x, c.z) + 1;
        if (upgrade) { lessons.add('upgraded'); for (let i = 0; i < 2; i++) if (world.get(c.x, y + i, c.z) === Block.Plank) world.edit(c.x, y + i, c.z, Block.Air); }
        const b = c.gate ? Block.Door : mat.block;
        for (let i = 0; i < 2; i++) if (world.get(c.x, y + i, c.z) === Block.Air) world.edit(c.x, y + i, c.z, b);
        fx.burst(new THREE.Vector3(c.x + 0.5, y + 1, c.z + 0.5), mat.id === 'stone' ? 0x9aa0a5 : 0xa77d4c, 14);
        env.rebuild();
        quests.emit('build', 1, mat.id);
        notice = c.gate ? 'Gate built! You can walk through it; creatures can’t.' : '';
      }
      persist();
      return;
    }
    if (mode === 'craft') {
      const r = RECIPES[recipeIdx];
      for (const [k, n] of Object.entries(r.cost)) inv[k] -= n;
      for (const [k, n] of Object.entries(r.gives)) inv[k] = (inv[k] ?? 0) + n;
      if (r.tool) { tools.add(r.id); mode = 'idle'; } // made once: head back to the fire (no "Already made")
      if (r.id === 'bench') {
        const y = world.heightAt(bench.x, bench.z) + 1;
        world.edit(bench.x, y, bench.z, Block.Bench);
        env.rebuild();
        goalKey = '';
      }
      if (r.heal) hp = Math.min(MAX_HP, hp + r.heal);
      if (r.heal && nightActive()) nightCraft = false; // back to fighting after eating
      quests.emit('craft', 1, r.id);
      notice = r.heal ? `Ate roast Sunroot: +${r.heal} HP` : `Crafted ${r.name}!`;
    } else if (target) {
      const ty = topOf(target, blockFor(mode));
      fx.burst(new THREE.Vector3(target.x + 0.5, ty + 0.5, target.z + 0.5), mode === 'chop' ? 0x6b4a2b : mode === 'pick' ? 0xd6304a : 0x8b9095, 12);
      if (mode === 'pick') picked.set(bushKey(target), dayNow()); else world.edit(target.x, ty, target.z, Block.Air);
      const slowAxe = mode === 'chop' && area === 'forest' && !tools.has('axe2');
      if (slowAxe) { axeCarry = !axeCarry; if (!lessons.has('slowaxe')) { lessons.add('slowaxe'); hud.toast('🪓 Your old axe is slow here. Make a Forest Axe!', 5000); } }
      const gained = slowAxe && axeCarry ? 0 : mode === 'mine' ? 1 : (momentum >= 3 ? 2 : 1) * (mode === 'pick' ? 2 : 1); // stone is always 1; momentum bonus; bushes give 2
      const res = mode === 'chop' ? AREAS[area].wood : mode === 'pick' ? 'berries' : 'stone';
      inv[res] = (inv[res] ?? 0) + gained;
      quests.emit(res as QuestEvent, gained);
      if (mode === 'pick') berries.build(world, isPicked);
      if (mode === 'chop' && topOf(target, Block.Log) < 0) {
        const top = target.base + target.height - 1;
        fx.burst(new THREE.Vector3(target.x + 0.5, top + 0.5, target.z + 0.5), 0x4b8f3f, 24);
        const found = 1 + (Math.random() < 0.5 ? 1 : 0);
        inv.treeseed += found;
        quests.emit('fell');
        setTimeout(() => { notice = `The tree fell and dropped ${found} tree seed${found > 1 ? 's' : ''}!`; render(); }, 0);
        for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
          if (world.get(target.x + dx, top + dy, target.z + dz) === world.gen.leaves) world.edit(target.x + dx, top + dy, target.z + dz, Block.Air);
        }
      }
      env.rebuild();
      notice = '';
    }
    persist();
  }

  function startNight(): void {
    camDist = Math.max(camDist, 2.5 + (30 - 2.5) * 0.3); // follow camera: see more around you at night
    if (guidesOn && !tut && lessons.has('fire1') && !lessons.has('fire2')) {
      fireLesson = true;
      fuel = Math.min(fuel, (15_000 * FUEL_MAX) / DAY_MS); // runs out about 15 s into the night
    }
    if (fireOut() && !fireLesson) npcSay('We can’t see! Light the fire! (Fight tab → Add wood)');
    tonight = nightPlan(cycle.day);
    const n = tonight.n;
    const brambles = Math.floor(n * tonight.brambleShare);
    const thorns = unlocked.has('forest') ? Math.floor((n - brambles) * 0.35) : 0;
    toSpawn = Array.from({ length: n }, (_, i) => (i < brambles ? 'bramblback' : i < brambles + thorns ? 'thornsprite' : 'gloomling') as MobKind)
      .sort(() => Math.random() - 0.5);
    const avgGroup = (tonight.group[0] + tonight.group[1]) / 2;
    spawnGap = (NIGHT_MS * 0.6) / Math.ceil(n / avgGroup) / 1000;
    spawnTimer = 2;
    nightOver = false;
    mode = 'idle'; // the character heads to the fire; at dawn they stay there and choose what to do
    dayMode = 'idle';
    nightCraft = false;
    notice = '';
    newSession();
  }

  function endNight(): void {
    quests.emit('night');
    mobs.clearAll();
    toSpawn = [];
    const wasCrafting = nightCraft;
    nightCraft = false;
    notice = cycle.day > 1 ? `Day ${cycle.day} — you survived the night!` : '';
    if (wasCrafting) {
      // Stay on the craft/build task and keep the phrase in progress; Tab switches activity.
      placePlayer();
      render();
      return;
    }
    regrowAtDawn();
    if (area === 'forest' && !tools.has('sword2') && !lessons.has('blade2tip') && !blockedFor('craft', RECIPES.findIndex((rc) => rc.id === 'sword2'))) {
      lessons.add('blade2tip'); npcSay('Those creatures were tough! You can make a Forest Blade now (Tab → Craft).');
    }
    mode = dayMode;
    newSession();
    if (!tut && tutorialDone) morningChecklist();
  }

  const treeLessonDone = () => { const i = quests.list.findIndex((q) => q.id === 'tree'); return i >= 0 && quests.idx > i; };
  const standingTrees = () => world.trees.filter((t) => topOf(t, world.gen.log) >= 0).length;
  /** Big buttons for a choice (arrows + ENTER, or click). Returns the index picked. */
  function askChoice(q: string, labels: string[]): Promise<number> {
    return new Promise((res) => {
      frozen++; syncClock();
      const el = document.createElement('div');
      el.className = 'yesno';
      el.innerHTML = `<div class="yesnobox"><p>${q}</p><div>${labels.map((l, i) => `<button data-v="${i}">${l}</button>`).join('')}</div></div>`;
      hudRoot.appendChild(el);
      const btns = [...el.querySelectorAll<HTMLButtonElement>('button')];
      btns[0].focus();
      const done = (v: number) => { window.removeEventListener('keydown', key, true); el.remove(); frozen--; syncClock(); res(v); };
      const key = (e: KeyboardEvent) => {
        e.stopImmediatePropagation();
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key.startsWith('Arrow')) { e.preventDefault(); btns[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? btns.length - 1 : 1)) % btns.length].focus(); }
        else if (e.key === 'Enter') { e.preventDefault(); done(Math.max(0, i)); }
      };
      window.addEventListener('keydown', key, true);
      btns.forEach((b, i) => b.addEventListener('click', () => done(i)));
    });
  }
  /** Every morning mined rocks are whole again (stone never runs out); berries come back 2 days after picking. */
  function regrowAtDawn(): void {
    let changed = false;
    for (const r of world.rocks) for (let y = r.base; y < r.base + r.height; y++) if (world.get(r.x, y, r.z) === Block.Air) { world.edit(r.x, y, r.z, Block.Stone); changed = true; }
    if (changed) env.rebuild();
    const today = dayNow();
    for (const [k, d] of picked) if (today - d >= 2) picked.delete(k);
    berries.build(world, isPicked);
  }
  /** Today's to-do: each line is a menu shortcut to the action that does it. */
  function todoItems(): { label: string; done: boolean; act: string }[] {
    const t: { label: string; done: boolean; act: string }[] = [];
    const plantable = inv.seeds > 0 && !!farm.nextFor('plant', inv.seeds);
    t.push({ label: '🛠️ Build a Workbench', done: tools.has('bench'), act: 'craft:bench' });
    if (tools.has('bench')) t.push({ label: '⛏️ Make a Pickaxe', done: tools.has('pickaxe'), act: 'craft:pickaxe' });
    if (area === 'meadow') { if (tools.has('bench')) t.push({ label: '🗡️ Make a Flint Blade', done: tools.has('sword'), act: 'craft:sword' }); }
    else t.push({ label: '🪓 Make a Forest Axe', done: tools.has('axe2'), act: 'craft:axe2' }, { label: '⚔️ Make a Forest Blade', done: tools.has('sword2'), act: 'craft:sword2' }); // upgrades are to-dos, not lessons
    if (fuel <= FUEL_WARN[difficulty]) t.push({ label: '🔥 Feed the campfire', done: false, act: 'fuel' });
    t.push({ label: '🧱 Finish the camp wall', done: builtCount(world, plan) >= plan.length, act: area === 'forest' ? 'build:elder' : 'build:timber' });
    if (area === 'meadow' && (lessons.has('upgradetip') || lessons.has('upgraded')) && builtCount(world, plan) > 0)
      t.push({ label: '🪨 Upgrade the wall to stone', done: !nextUpgradeCell(world, plan), act: 'build:stone' });
    if (area === 'meadow' && (inv.seeds > 0 || farm.plots.length)) {
      t.push({ label: '🌱 Plant crops', done: !plantable, act: 'plant' });
      t.push({ label: '💧 Water thirsty crops', done: !farm.nextFor('water', 0), act: 'water' });
      t.push({ label: '🧺 Harvest ripe crops', done: farm.ripeCount === 0, act: 'harvest' });
    }
    if (area === 'meadow' && inv.treeseed > 0 && nearestStump() && (!treeLessonDone() || standingTrees() === 0)) t.push({ label: '🌳 Replant trees', done: false, act: 'tree' });
    if (hp < MAX_HP && area === 'meadow' && inv.sunroot > 0) t.push({ label: '❤️ Eat to heal up', done: false, act: 'craft:roast' });
    if (hp < MAX_HP && area === 'forest' && inv.berries >= 3) t.push({ label: '❤️ Eat Berry Jam to heal up', done: false, act: 'craft:jam' });
    return t;
  }
  /** Every morning: what can (or still needs to) be done today. */
  function morningChecklist(): void {
    const items = todoItems();
    const allDone = items.every((x) => x.done);
    const html = `<h2 class="survived">🌅 You survived the night!</h2><h3>☀️ Day ${cycle.isNight ? cycle.day + 1 : cycle.day} to-do list</h3><ul>${items.map((x) => `<li class="${x.done ? 'done' : ''}">${x.done ? '☑' : '☐'} ${x.label}</li>`).join('')}</ul>
      ${allDone ? '<p>Everything is done! Gather more wood and stone, and tend your crops.</p>' : ''}`;
    dialogChain = dialogChain.then(async () => {
      await waitFor(() => !paused && !menuOpen && !midWord());
      frozen++; syncClock();
      await hud.card(html);
      frozen--; syncClock();
    });
  }

  /** Tutorial: pick a camera from three big options (each click shows it with a short walk), then confirm. */
  async function cameraChooser(): Promise<void> {
    await talk('Wren', 'Let’s try a different view.');
    const opts: [CamMode, string, string][] = [['still', '🏕️', 'Still'], ['follow', '🎥', 'Follow'], ['pov', '👀', 'FPV']];
    const el = document.createElement('div');
    el.className = 'camchooser';
    el.innerHTML = `<div class="ccopts">${opts.map(([id, ic, l]) => `<button class="ccopt ${settings.camMode === id ? 'on' : ''}" data-cam="${id}" ${id === 'pov' ? 'disabled' : ''}>
        <img src="${import.meta.env.BASE_URL}cams/${id}.jpg" alt=""><b>${ic} ${l}</b>${id === 'pov' ? '<i>Coming soon</i>' : ''}</button>`).join('')}
      <span class="cctip">Click to change the view</span></div>
      <button class="ccok">✔ Confirm</button>`;
    hudRoot.appendChild(el);
    await sleep(30);
    el.classList.add('in'); // slow slide in
    let demo = 0;
    const pick = async (id: CamMode) => {
      settings.camMode = id; saveSettings(settings); syncCamBtn(); applyFollowMode();
      el.querySelectorAll<HTMLElement>('.ccopt').forEach((b) => b.classList.toggle('on', b.dataset.cam === id));
      const my = ++demo; // a quick walk around camp to show the view (panel fades away so you can see)
      el.classList.add('hide');
      for (const [dx, dz] of [[5, 0], [0, -5], [0, 0]]) {
        if (my !== demo) return;
        const c = grid.nearestStandable(camp.x + dx, camp.z + dz, 3);
        if (!c) continue;
        walkTo([c], camp.x + 0.5, camp.z + 0.5);
        await sleep(60);
        await waitFor(() => player.arrived || my !== demo);
      }
      if (my === demo) el.classList.remove('hide');
    };
    el.querySelectorAll<HTMLButtonElement>('.ccopt:not([disabled])').forEach((b) => b.addEventListener('click', () => { b.blur(); pick(b.dataset.cam as CamMode); }));
    await new Promise<void>((res) => el.querySelector('.ccok')!.addEventListener('click', () => res(), { once: true }));
    demo++;
    el.classList.add('merge'); // the options fold into one "Camera" setting
    await sleep(900);
    el.remove();
    // Show where to change it later: the pause menu, with the camera setting pointed out.
    frozen++; syncClock();
    pauseEl.hidden = false;
    pauseEl.classList.add('showcase');
    const camLabel = pauseEl.querySelector('select[data-cam]')!.closest('label') as HTMLElement;
    camLabel.classList.add('hl');
    const tip = document.createElement('div');
    tip.className = 'pausehint';
    tip.innerHTML = 'If you change your mind, go to the pause menu (Esc)! <span class="keycap">ENTER</span>';
    pauseEl.querySelector('.pausebox')!.prepend(tip);
    await new Promise<void>((res) => {
      const key = (e: KeyboardEvent) => {
        e.preventDefault(); e.stopImmediatePropagation();
        if (['Enter', 'Escape', 'Tab'].includes(e.key)) { window.removeEventListener('keydown', key, true); res(); }
      };
      window.addEventListener('keydown', key, true);
      tip.addEventListener('click', () => { window.removeEventListener('keydown', key, true); res(); }, { once: true });
    });
    tip.remove(); camLabel.classList.remove('hl'); pauseEl.classList.remove('showcase'); pauseEl.hidden = true;
    frozen--; syncClock();
    await backToFire('Wren');
  }


  // Wall lesson: keep building until the wood runs low (Tab is locked), then go get more wood on your own.
  let hintStage = lessons.has('hints') ? 3 : 0, fellAtHint = 0, remindAt = 0;
  let wallLock = false;
  const TIMBER_WOOD = MATERIALS.find((m) => m.id === 'timber')?.cost.wood ?? 2;
  function hintCoach(): void {
    wallLock = false;
    if (tut || !guidesOn || hintStage >= 3) return;
    const wallQuest = quests.current?.id === 'wall' && quests.started;
    // The lesson belongs to the wall quest only; after it, building the rest of the wall is up to the player.
    if (!wallQuest || cycle.isNight) { if (hintStage === 1) { hud.spotNote(null); hintStage = 0; } return; }
    if (hintStage === 0) {
      wallLock = inv.wood >= TIMBER_WOOD;
      if (!wallLock) { // out of wood: latch right away (the lines wait for a calm moment on their own)
        hintStage = 1;
        remindAt = Infinity;
        (async () => {
          await talk('Wren', 'You’re gonna need more wood to keep building!');
          hud.spotNote('wood');
          await talk('Wren', "If you're stuck, check the hints in the corner!");
          remindAt = performance.now() + 5000;
        })();
      }
    } else if (hintStage === 1) {
      if (mode === 'chop') { hud.spotNote(null); hintStage = 2; fellAtHint = evt.fell ?? 0; }
      else if (performance.now() > remindAt && quests.ready() && frozen === 0) {
        remindAt = Infinity;
        (async () => {
          frozen++; syncClock();
          await bigKeyPrompt(hudRoot, 'TAB', 'Press TAB and pick Chop wood', ['Tab']);
          frozen--; syncClock();
          await openMenu([{ tab: 'Gather', item: 'chop', say: '🪓 Chop wood' }]); // guided: no reading needed
          if ((mode as Mode) !== 'chop') remindAt = performance.now() + 5000;
        })();
      }
    } else if (hintStage === 2 && (evt.fell ?? 0) - fellAtHint >= 2 && quests.ready()) {
      hintStage = 3; lessons.add('hints');
      (async () => {
        await talk('Wren', "Hey, don't forget about our wall!");
        await waitFor(() => !paused && !menuOpen && frozen === 0 && !midWord());
        frozen++; syncClock();
        await bigKeyPrompt(hudRoot, 'TAB', 'Press TAB to open your menu', ['Tab']);
        frozen--; syncClock();
        await openMenu([{ tab: 'Build', item: 'build:timber', say: '🧱 Timber Wall' }]);
      })();
    }
  }


  /** Spawn a group (size by difficulty); called on the night timer. */
  function spawnGroup(): void {
    const [lo, hi] = tonight.group;
    const size = Math.min(toSpawn.length, lo + Math.floor(Math.random() * (hi - lo + 1)));
    const speedScale = Math.min(1.3, Math.max(0.6, skill.speedFactor)) * (skill.assist ? 0.6 : 1);
    for (let i = 0; i < size; i++) {
      const kind = toSpawn.pop()!;
      mobs.spawn(kind, mobs.uniqueWord(() => mobWord(kind)), speedScale, { hp: tonight.hp[kind] + (area === 'meadow' ? 0 : 1) }); // each new area: a bit tougher
    }
  }

  function knockedOut(): void {
    inv.wood = Math.floor(inv.wood * 0.75);
    inv.stone = Math.floor(inv.stone * 0.75);
    hp = MAX_HP;
    cycle.morning();
    mobs.clearAll();
    toSpawn = [];
    notice = 'You were knocked out and woke at camp. Some materials were lost.';
    persist();
    newSession();
  }

  function label(): string {
    if (cycle.isNight && nightCraft && mobs.alive.length) {
      const why = blocked();
      return `⚠ ${mobs.alive.length} creature(s) out there — Tab to fight. ${why ?? (mode === 'build' ? `Type to build: ${MATERIALS[matIdx].name}` : `Type to craft: ${RECIPES[recipeIdx].name}`)}`;
    }
    if (fighting()) {
      if (mobs.locked) return 'Finish the word to strike!';
      return mobs.alive.length ? 'Night! Type a word above a creature to attack it.' : 'Night falls... creatures are coming. Watch the edges.';
    }
    const why = blocked();
    if (mode === 'idle') return area !== 'meadow' ? (player.arrived ? 'At camp' : 'Walking to camp…') : player.arrived ? `Listening to ${idleFace}…` : 'Walking back to the fire…';
    if (why) return `${why} (Tab: action menu)`;
    if (!player.arrived) return mode === 'chop' || mode === 'mine'
      ? `Walking to the ${mode === 'chop' ? 'tree' : 'rock'}… (arrows or WASD: pick another)`
      : 'Walking there…';
    if (notice) return notice;
    if (mode === 'craft') return `Type to craft: ${RECIPES[recipeIdx].name}`;
    if (mode === 'tree') return 'Type to plant a tree seed';
    if (isFarm(mode)) return mode === 'harvest' ? 'Type to harvest the ripe Sunroot'
      : mode === 'water' ? 'Type to water the thirsty crop' : 'Type to till the soil and plant a Sunroot seed';
    if (mode === 'build') return MATERIALS[matIdx].id === 'stone' ? 'Type to upgrade this section to stone' : `Type to build: ${buildCell?.gate ? 'Gate' : MATERIALS[matIdx].name} (${builtCount(world, plan)}/${plan.length})`;
    return mode === 'chop' ? 'Type to chop the marked log' : 'Type to mine the marked stone';
  }

  function render(): void {
    if (inJourney) return; // the trip draws its own HUD
    const shown = fighting() ? (mobs.locked?.session ?? session) : session;
    // First quest: a big key cap shows the next letter to type.
    const coach = tutCoach && (fighting() ? !!mobs.locked : player.arrived && !blocked());
    const ACTION_ICON: Record<Mode, string> = { pick: '🫐', idle: '🔥', chop: '🪓', mine: '⛏️', plant: '🌱', water: '💧', harvest: '🧺', tree: '🌳', craft: '🔨', build: '🧱', fuel: '🪵' };
    const chip = fighting() ? '⚔️ Fight' : `${ACTION_ICON[mode]} ${actionName()}`;
    const hint = idleHint();
    hud.showSession(shown, hint || label(), skill.tier <= 1, !fighting() && !player.arrived, coach, chip);
    hud.setWpm(skill.wpm);
    hud.setDay(`${AREAS[area].icon} <b>Day ${cycle.day}</b> · ${cycle.isNight ? '🌙 Night' : '☀️ Day'} <span class="phase ${tutClockHl ? 'hl' : ''}">${tut ? '⏸' : `${cycle.phaseLeftS}s`}</span>`
      + (cycle.isNight ? ` · ⚔️ ${kills} · left ${mobs.alive.length + toSpawn.length}` : '')
      + (pointsPaused() ? ' · <span class="ppause">⭐ No points here</span>' : '')
      + ` <span class="fuel ${fuel <= FUEL_WARN[difficulty] ? 'low' : ''} ${fireOut() ? 'out' : ''}" title="Campfire"><b style="font-size:${fireOut() ? 12 : 13 + fuel * 1.1}px">${fireOut() ? '💨' : '🔥'}</b><i><u style="width:${(fuel / FUEL_MAX) * 100}%"></u></i></span>`);
    const TOOL_ICON: Record<string, string> = { bench: '🧰', pickaxe: '⛏️', sword: '🗡️', book: '📖', axe: '🪓', axe2: '🪓', sword2: '⚔️' };
    hud.setVitals({
      hp, max: MAX_HP, momentum,
      items: [
        { icon: '🪵', name: 'Wood', n: inv.wood, low: inv.wood <= 5 },
        { icon: '🪨', name: 'Stone', n: inv.stone, low: tools.has('pickaxe') && inv.stone <= 3 },
        // Stacks: one total; hover (or a change) opens the breakdown.
        // Only this place's things: Sunroot and seeds in the meadow, berries in the forest.
        ...(area === 'meadow' ? [
          { icon: '🍠', name: 'Sunroot', n: inv.sunroot },
          { icon: '🌱', name: 'Seeds', n: inv.seeds + inv.treeseed, parts: [
            { icon: '🌱', name: 'Sunroot seeds', n: inv.seeds },
            { icon: '🌰', name: 'Tree seeds', n: inv.treeseed },
          ] },
        ] : [{ icon: '🫐', name: 'Berries', n: inv.berries ?? 0 }]),
        { icon: '🔥', name: 'Torches', n: inv.torch },
      ],
      tools: [...tools].map((t) => ({ icon: TOOL_ICON[t] ?? '🔧', name: t === 'book' ? 'Guide Book' : t === 'axe' ? 'Old Axe' : RECIPES.find((rc) => rc.id === t)?.name ?? t })),
    });
    // On-screen keyboard: after 3 slips on a letter, or 10 s without typing while a word is waiting.
    const typeable = fighting() ? !!mobs.locked : player.arrived && !blocked() && !!session.target;
    if (typeable && !wasTypeable) idleMs = 0; // words just appeared: start the idle clock now
    wasTypeable = typeable;
    const need = typeable ? shown.expected : '';
    hud.showKey(need && (slipStreak >= 3 || idleMs > 10_000) && !tutCoach && !still() && !menuOpen ? need : '');
    hud.setPanel(null);
  }

  /** After 10 s of doing nothing with nothing to do, suggest something. */
  function idleHint(): string {
    if (tut || fighting() || idleMs < 10_000) return '';
    if (mode !== 'idle' && !blocked()) return '';
    const standing = world.trees.filter((t) => topOf(t, world.gen.log) >= 0).length;
    if (inv.wood < 10 && standing) return '💡 Idea: you are low on wood. Tab → Gather → Chop wood.';
    if (tools.has('pickaxe') && inv.stone < 10) return '💡 Idea: you are low on stone. Tab → Gather → Mine stone.';
    if (farm.ripeCount) return '💡 Idea: something is ripe! Tab → Farm → Harvest.';
    if (farm.plots.some((p) => !p.watered && p.stage < 3)) return '💡 Idea: your crops are thirsty. Tab → Farm → Water crops.';
    if (nextWallCell(world, plan)) return '💡 Idea: your camp wall is not finished. Tab → Build.';
    if (inv.seeds > 0 && farm.nextFor('plant', inv.seeds)) return '💡 Idea: plant your Sunroot seeds. Tab → Farm.';
    if (inv.treeseed > 0 && standing <= 5) return '💡 Idea: only a few trees are left. Plant tree seeds! Tab → Farm.';
    return '💡 Idea: open your menu (Tab) and pick something to do.';
  }

  const ACTION_NAME: Record<Mode, string> = { pick: 'Pick berries', idle: 'At the fire', chop: 'Chop wood', mine: 'Mine stone', plant: 'Plant Sunroot', water: 'Water crops',
    harvest: 'Harvest Sunroot', tree: 'Plant tree seed', craft: 'Craft', build: 'Build', fuel: 'Add wood to the fire' };
  function actionName(): string {
    if (mode === 'craft') return `Craft ${RECIPES[recipeIdx].name}`;
    if (mode === 'build') return MATERIALS[matIdx].name;
    return ACTION_NAME[mode];
  }

  /** First resource you are short of for a cost (as a word for the NPC), or undefined. */
  const RES_NAME: Record<string, string> = { wood: 'wood', stone: 'stone', sunroot: 'Sunroot', berries: 'berries', seeds: 'Sunroot seeds', treeseed: 'tree seeds' };
  function missing(c: Record<string, number>): string | undefined {
    const k = Object.keys(c).find((r) => (inv[r] ?? 0) < c[r]);
    return k ? RES_NAME[k] ?? k : undefined;
  }
  function menuTabs(): MenuTab[] {
    const cost = (c: Record<string, number>) => Object.entries(c).map(([k, n]) => `${n} ${k}`).join(' + ');
    const cur = (m: Mode) => !fighting() && mode === m;
    const tabs: MenuTab[] = [];
    const roast = RECIPES.findIndex((rc) => rc.id === 'roast');
    if (nightActive()) tabs.push({ name: 'Fight', icon: '⚔️', items: [
      { id: 'fight', icon: '⚔️', label: 'Fight creatures', detail: 'Type the word above a creature to strike it.', current: fighting() },
      { id: 'fuel', icon: '🪵', label: 'Add wood to the fire', detail: `Fire ${Math.round(fuel)}/${FUEL_MAX} · 1 wood each`, why: blockedFor('fuel'), current: !fighting() && mode === 'fuel',
        attn: fuel <= FUEL_WARN[difficulty] && !blockedFor('fuel'), need: inv.wood < 1 ? 'wood' : undefined },
      ...(area === 'meadow' ? [{ id: 'craft:roast', icon: '🍠', label: 'Roast Sunroot (+35 HP)', detail: `Eat at the fire to heal (${inv.sunroot} Sunroot).`, why: blockedFor('craft', roast),
        attn: hp < MAX_HP && !blockedFor('craft', roast), current: !fighting() && mode === 'craft' && recipeIdx === roast }] : []),
      ...(area === 'forest' ? [{ id: 'craft:jam', icon: '🫐', label: 'Berry Jam (+20 HP)', detail: `Eat at the fire to heal (${inv.berries} berries).`, why: blockedFor('craft', RECIPES.findIndex((rc) => rc.id === 'jam')),
        attn: hp < MAX_HP && !blockedFor('craft', RECIPES.findIndex((rc) => rc.id === 'jam')), current: !fighting() && mode === 'craft' && RECIPES[recipeIdx].id === 'jam' }] : []),
    ] });
    const ICON: Record<string, string> = { pick: '🫐', chop: '🪓', mine: '⛏️', plant: '🌱', water: '💧', harvest: '🧺', tree: '🌳' };
    const standing = world.trees.filter((t) => topOf(t, world.gen.log) >= 0).length;
    const ATTN: Partial<Record<Mode, boolean>> = {
      plant: inv.seeds > 0 && !!farm.nextFor('plant', inv.seeds),
      water: !!farm.nextFor('water', 0),
      harvest: farm.ripeCount > 0,
      tree: inv.treeseed > 0 && !!nearestStump() && (!treeLessonDone() || standing === 0),
      chop: inv.wood <= 5,
      mine: tools.has('pickaxe') && inv.stone <= 3,
    };
    const wallTodo = !!nextWallCell(world, plan);
    const g = (m: Mode, detail: string) => ({ id: m, icon: ICON[m], label: ACTION_NAME[m], detail, why: blockedFor(m), current: cur(m), attn: !!ATTN[m] && !blockedFor(m) });
    if (!nightActive()) tabs.push({ name: 'Gather', icon: '🪓', items: [
      g('chop', 'Walk to a tree and type to chop. +1 wood per word.'),
      g('mine', 'Walk to a rock and type to mine. +1 stone per rock.'),
      ...(area === 'forest' && world.bushes.length ? [g('pick', 'Walk to a berry bush and type to pick. +2 berries.')] : []),
    ] });
    const forestThing = (id: string) => ((id === 'jam' || id === 'elder') && area !== 'forest' && !(id === 'jam' && inv.berries > 0))
      || (id === 'roast' && area !== 'meadow')
      || ((id === 'timber' || id === 'stone') && area !== 'meadow') // each area builds its own wall
      || (!!RECIPES.find((rc) => rc.id === id)?.area && RECIPES.find((rc) => rc.id === id)!.area !== area)
      || (tools.has(id) && !!RECIPES.find((rc) => rc.id === id)?.tool); // made it already: hide
    tabs.push({ name: 'Craft', icon: '🔨', items: RECIPES.map((rc, i) => ({
      id: `craft:${rc.id}`, icon: rc.heal ? '🍠' : '🔨', label: rc.name, detail: `${cost(rc.cost)} · ${rc.detail}`, why: blockedFor('craft', i), current: cur('craft') && recipeIdx === i,
      need: (rc.needs ?? []).every((t) => tools.has(t)) ? missing(rc.cost) : undefined,
      attn: !blockedFor('craft', i) && ((!!rc.heal && hp < MAX_HP) || (['bench', 'pickaxe', 'sword'].includes(rc.id) && !tools.has(rc.id))),
    })).filter((it) => !forestThing(it.id.slice(6))) }); // only what this area offers
    tabs.push({ name: 'Build', icon: '🧱', note: `Camp wall ${builtCount(world, plan)}/${plan.length}. The gate goes up first.`, items: MATERIALS.map((m, i) => ({
      id: `build:${m.id}`, icon: '🧱', label: m.name, detail: m.id === 'stone' ? `${cost(m.cost)} · turns a timber section into strong stone` : `${cost(m.cost)} per section · ${m.id === 'elder' ? 'strong' : 'cheap'}`, why: blockedFor('build', recipeIdx, i), current: cur('build') && matIdx === i,
      need: tools.has('bench') ? missing(m.cost) : undefined,
      attn: wallTodo && !blockedFor('build', recipeIdx, i),
    })).filter((it) => !forestThing(it.id.slice(6))) });
    const farmHere = area === 'meadow'; // each area gets its own farm in a later step
    if (!nightActive() && farmHere) tabs.push({ name: 'Farm', icon: '🌱', items: [
      { ...g('plant', `Till a plot by the fire and plant a Sunroot seed (${inv.seeds} left).`), need: inv.seeds <= 0 ? 'Sunroot seeds' : undefined },
      g('water', 'Water a thirsty crop so it keeps growing.'),
      g('harvest', 'Pick ripe Sunroot (2–3 each).'),
      { ...g('tree', `Plant a tree seed where a tree was felled (${inv.treeseed} left).`), need: inv.treeseed <= 0 ? 'tree seeds' : undefined },
    ] });
    if (!nightActive()) tabs.push({ name: 'Camp', icon: '🔥', items: [
      { id: 'fuel', icon: '🪵', label: 'Add wood to the fire', detail: `Fire ${Math.round(fuel)}/${FUEL_MAX} · 1 wood each · keeps creature markers showing`, why: blockedFor('fuel'), current: cur('fuel'),
        attn: fuel <= FUEL_WARN[difficulty] && !blockedFor('fuel'), need: inv.wood < 1 ? 'wood' : undefined },
      { id: 'idle', icon: '🔥', label: 'Go back to the campfire', detail: area === 'meadow' ? 'Stand by the fire with Wren, Brannoc and Pip.' : 'Stand by your camp fire.', current: cur('idle') },
      ...AREA_ORDER.filter((a) => unlocked.has(a) && AREA_ORDER.indexOf(a) > AREA_ORDER.indexOf(area)).map((a) => ({ // forward only
        id: `travel:${a}`, icon: AREAS[a].icon, label: `Travel to ${AREAS[a].name}`, detail: AREAS[a].blurb,
        why: cycle.isNight ? 'Not at night.' : null, attn: quests.current?.id === 'forest' && a === 'forest',
      })),
    ] });
    if (!nightActive() && !tut) {
      const todo = todoItems();
      tabs.push({ name: 'To-do', icon: '📋', note: todo.every((x) => x.done) ? 'All done! Gather more and tend your crops.' : 'Pick a line to start that job.', items: todo.map((x) => ({
        id: x.act, icon: x.done ? '☑' : '☐', label: x.label, detail: x.done ? 'Done!' : 'Press ENTER to do this now.', why: x.done ? 'Done!' : null, current: false, attn: !x.done,
      })) });
    }
    return tabs;
  }

  async function openMenu(guide?: GuideStep[]): Promise<void> {
    const tabs = menuTabs();
    const startTab = fighting() ? 0 : Math.max(0, tabs.findIndex((t) => t.items.some((i) => i.current)));
    const startItem = Math.max(0, tabs[startTab].items.findIndex((i) => i.current));
    menuOpen = true;
    menuFreeze = !!guide || settings.menuPauses;
    syncClock();
    const choice = await openActionMenu(hudRoot, tabs, guide ? 0 : startTab, guide ? 0 : startItem, guide, menuFreeze);
    menuOpen = false;
    menuFreeze = false;
    syncClock();
    if (!choice) return;
    await applyChoice(choice);
  }
  async function applyChoice(choice: string): Promise<void> {
    if (choice.startsWith('need:')) {
      const r = choice.slice(5);
      announce(r.includes('seed') ? 'Pip' : 'Brannoc', `You need more ${r} before you can do that!`);
      return;
    }
    if (nightActive() && fireOut() && !['fight', 'fuel', 'idle'].includes(choice)) { npcSay('We can’t see to do that. Light the fire!'); return; }
    quests.emit('menu');
    if (choice.startsWith('travel:')) { await runJourney(choice.slice(7) as AreaId); return; } // walk there
    if (choice === 'fight') nightCraft = false;
    else {
      const [m, arg] = choice.split(':');
      const same = m === mode && (m !== 'craft' || RECIPES[recipeIdx].id === arg) && (m !== 'build' || MATERIALS[matIdx].id === arg);
      if (same && !(cycle.isNight && !nightCraft)) { notice = ''; render(); return; } // same job: keep the same words
      if (m === 'craft') recipeIdx = Math.max(0, RECIPES.findIndex((rc) => rc.id === arg));
      if (m === 'build') matIdx = Math.max(0, MATERIALS.findIndex((mt) => mt.id === arg));
      mode = m as Mode;
      if (cycle.isNight) nightCraft = m !== 'idle'; // back to the fire = keep fighting
    }
    notice = '';
    newSession();
  }

  const pauseEl = document.createElement('div');
  pauseEl.className = 'paused';
  pauseEl.innerHTML = `
    <div class="pausebox">
      <h2>Paused</h2>
      <div class="pausestats"></div>
      <label><input type="checkbox" data-k="promptMiddle"> Show the words to type near the middle of the screen
        <small>Off puts them at the bottom.</small></label>
      <label><input type="checkbox" data-k="menuPauses"> The action menu (Tab) pauses the game</label>
      <label><input type="checkbox" data-k="autoTarget"> Auto-target nearest creature
        <small>Locks onto the closest creature between words. Never switches mid-word.</small></label>
      <label>Camera <select data-cam><option value="still">🏕️ Still camera</option><option value="follow">🎥 Follow character</option></select>
        <small>Still shows your camp and zooms in when you work. Follow stays behind you.</small></label>
      <label>Follow tightness <input type="range" min="1" max="10" step="1" data-r="camTightness">
        <small>How closely the follow camera keeps up with turns. Low = smooth and lazy, high = snappy.</small></label>
      <label><input type="checkbox" data-k="cameraFollow"> Camera follows target
        <small>Gently turns the view toward the creature you are fighting.</small></label>
      <div class="pauselinks"><button data-p="acct">${signedIn ? 'Account' : 'Log in / Create account'}</button><button data-p="boards">Leaderboards</button></div>
      <p><small>Press Esc to resume</small></p>
    </div>`;
  pauseEl.querySelectorAll<HTMLInputElement>('input[data-k]').forEach((cb) => {
    const k = cb.dataset.k as 'autoTarget' | 'cameraFollow' | 'menuPauses' | 'promptMiddle';
    cb.checked = settings[k];
    cb.addEventListener('change', () => {
      settings[k] = cb.checked;
      mobs.autoTarget = settings.autoTarget;
      document.body.classList.toggle('prompt-mid', settings.promptMiddle);
      saveSettings(settings);
      syncCamBtn();
      applyFollowMode();
      cb.blur();
    });
  });
  pauseEl.hidden = true;
  const slider = pauseEl.querySelector<HTMLInputElement>('input[data-r=camTightness]')!;
  slider.value = String(settings.camTightness);
  slider.addEventListener('input', () => { settings.camTightness = Number(slider.value); saveSettings(settings); });
  slider.addEventListener('change', () => slider.blur());
  pauseEl.querySelector('[data-p=acct]')!.addEventListener('click', () => showAccount(hudRoot, () => { persist(true); location.reload(); }));
  pauseEl.querySelector('[data-p=boards]')!.addEventListener('click', () => showLeaderboard(hudRoot, difficulty));

  // 3rd-person follow toggle button (also in the pause settings).
  const camBtn = document.createElement('button');
  camBtn.className = 'cambtn';
  hudRoot.appendChild(camBtn);
  camBtn.hidden = true; // camera choice lives in the pause menu (and the tutorial's chooser)
  function syncCamBtn(): void {
    camBtn.textContent = settings.camMode === 'follow' ? '🎥 Camera: Follow' : '🏕️ Camera: Still';
    const sel = pauseEl.querySelector<HTMLSelectElement>('select[data-cam]');
    if (sel) sel.value = settings.camMode;
  }
  camBtn.addEventListener('click', () => {
    settings.camMode = settings.camMode === 'follow' ? 'still' : 'follow';
    saveSettings(settings);
    syncCamBtn();
    applyFollowMode();
    camBtn.blur();
  });
  pauseEl.querySelector<HTMLSelectElement>('select[data-cam]')!.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    settings.camMode = sel.value === 'follow' ? 'follow' : 'still';
    saveSettings(settings); syncCamBtn(); applyFollowMode(); sel.blur();
  });
  syncCamBtn();
  const followGoal = new THREE.Vector3();
  const followStep = new THREE.Vector3();
  const CAM_PITCH = 0.42; // ~24° above the shoulder
  let camDist = 8;
  let camYaw = 0;
  let camYawGoal = 0;
  let viewDist = 8;           // distance actually used (eases toward camDist or autoDist)
  let autoDist: number | null = null; // set while auto-zoom is avoiding a blocked view
  let userOverride = false;   // player zoomed by hand: respect it until the next block
  let losTimer = 0, clearFor = 0;
  const losDir = new THREE.Vector3();
  /** Is the view from the character's head out to distance d clear of blocks? */
  function clearAt(yaw: number, d: number, pitch = CAM_PITCH): boolean {
    losDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    for (let s = 0.6; s <= d + 0.8; s += 0.3) { // +0.8: room around the camera itself
      const x = followGoal.x + losDir.x * s, y = followGoal.y + losDir.y * s, z = followGoal.z + losDir.z * s;
      if (world.get(Math.floor(x), Math.floor(y), Math.floor(z)) !== Block.Air) return false;
    }
    return true;
  }
  function updateAutoZoom(yaw: number): void {
    if (autoDist === null) {
      if (clearAt(yaw, camDist)) { userOverride = false; return; } // clear: nothing to do (and hand-zoom is fine)
      if (userOverride) return; // they chose this spot; wait for the next block
      for (let d = camDist - 0.5; d >= 2.5; d -= 0.5) if (clearAt(yaw, d)) { autoDist = d; return; } // try closer
      for (let d = camDist + 1; d <= 30; d += 1) if (clearAt(yaw, d)) { autoDist = d; return; }    // then farther
      return; // nothing helps: leave it alone rather than make it worse
    }
    if (!clearAt(yaw, autoDist)) { autoDist = null; clearFor = 0; return; } // re-decide next tick
    if (clearAt(yaw, camDist)) { clearFor += 0.25; if (clearFor >= 1) { autoDist = null; clearFor = 0; } } else clearFor = 0;
  }
  // ----- Still camera. Rules (see PROJECT_NOTES): a shot changes only by a fade or a small re-aim (≤ 15°);
  // no view lasts under ~2 s; re-aims finish as the hero arrives; no turning while working; menus/pause hold still.
  const wideCenter = new THREE.Vector3();
  let wideYaw = 0;
  // Every still-camera shot starts from the player's own mouse-wheel zoom (and stays as near it as a clear view allows).
  const zk = () => THREE.MathUtils.clamp(settings.zoom ?? 1, 0.45, 2);
  const closeWant = () => THREE.MathUtils.clamp(6 * zk(), 3, 12);
  const wideWant = () => THREE.MathUtils.clamp(22 * zk(), 10, 44);
  /** Distances to try, nearest the wanted one first. */
  const nearFirst = (want: number, lo: number, hi: number, step: number) => {
    const out: number[] = [];
    for (let d = lo; d <= hi + 1e-6; d += step) out.push(d);
    return out.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
  };
  type Shot = 'wide' | 'close' | 'night';
  let shot: Shot = 'wide', wantFor = 0, camFading = false, shotStart = 0, holdEdge = false;
  const HERO_SPEED = 4; // blocks per second (player.ts)
  const MAX_AIM = 0.26; // ~15°
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), anchorAt = new THREE.Vector3();
  const aim = new THREE.Vector3(), aimTo = new THREE.Vector3();
  let aimEnd = 0;
  const camTmp = new THREE.Vector3(), camTmp2 = new THREE.Vector3(), camTmp3 = new THREE.Vector3();
  const qTmp = new THREE.Quaternion(), qId = new THREE.Quaternion();
  const camFadeEl = document.createElement('div');
  camFadeEl.className = 'camfade';
  hudRoot.prepend(camFadeEl);
  function wideGoal(out: THREE.Vector3, dist = wideWant(), pitch = 0.8, center = wideCenter): THREE.Vector3 {
    return out.set(-Math.sin(wideYaw) * dist * Math.cos(pitch), Math.sin(pitch) * dist, -Math.cos(wideYaw) * dist * Math.cos(pitch)).add(center);
  }
  /** Where the hero will be working: where they stand, or the end of the walk they are on. */
  function workSpot(out: THREE.Vector3): number {
    const p = player.root.position;
    if (player.arrived) { out.copy(p); return player.root.rotation.y; }
    const d = player.destination;
    out.set(d.x, world.heightAt(Math.floor(d.x), Math.floor(d.z)) + 1, d.z);
    return d.yaw;
  }
  /** Close shot for a spot: tries angles (closest to the current camera first, so it turns as little as possible)
   *  and lower heights under tree tops. False when every view is blocked (then the overview is used). */
  function closeFor(spot: THREE.Vector3, yaw: number, outPos: THREE.Vector3, outLook: THREE.Vector3, keepNear = true): boolean {
    followGoal.copy(spot).y += 1.5;
    const curYaw = Math.atan2(-(camera.position.x - spot.x), -(camera.position.z - spot.z));
    const offs = [0.6, -0.6, 1.1, -1.1, 1.6, -1.6, 0.25, -0.25, 2.2, -2.2];
    const wrap = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    if (keepNear) offs.sort((p, q) => wrap(yaw + p - curYaw) - wrap(yaw + q - curYaw));
    for (const d of nearFirst(closeWant(), 3, 12, 0.5)) { // as close to the player's zoom as a clear view allows
      for (const pitch of [CAM_PITCH, 0.3]) {
        for (const off of offs) {
          if (!clearAt(yaw + off, d, pitch)) continue;
          const cy = yaw + off;
          outPos.set(-Math.sin(cy) * d * Math.cos(pitch), Math.sin(pitch) * d, -Math.cos(cy) * d * Math.cos(pitch)).add(followGoal);
          if (!framedClear(outPos, spot, cy)) continue; // leaves or logs would fill the picture
          outLook.set(spot.x + Math.sin(yaw) * 1.3, spot.y + 0.9, spot.z + Math.cos(yaw) * 1.3);
          return true;
        }
      }
    }
    return false;
  }
  /** Rays from the camera to the hero's head, feet, sides and work spot must all be open. */
  function framedClear(from: THREE.Vector3, spot: THREE.Vector3, cy: number): boolean {
    const sx = Math.cos(cy), sz = -Math.sin(cy); // sideways
    const pts: [number, number, number][] = [[0, 1.6, 0], [0, 0.4, 0], [sx * 1.2, 1, sz * 1.2], [-sx * 1.2, 1, -sz * 1.2]];
    for (const [ox, oy, oz] of pts) {
      const tx = spot.x + ox, ty = spot.y + oy, tz = spot.z + oz;
      const dx = tx - from.x, dy = ty - from.y, dz = tz - from.z, len = Math.hypot(dx, dy, dz);
      for (let s = 0; s < len - 0.7; s += 0.25) {
        const b = world.get(Math.floor(from.x + (dx * s) / len), Math.floor(from.y + (dy * s) / len), Math.floor(from.z + (dz * s) / len));
        if (b !== Block.Air && b !== Block.Door) return false;
      }
    }
    return true;
  }
  /** Is the straight line from a to b open (no leaves or logs)? */
  function rayClear(a: THREE.Vector3, b: THREE.Vector3, skipEnd = 0.8): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.hypot(dx, dy, dz);
    for (let s = 0; s < len - skipEnd; s += 0.3) {
      const blk = world.get(Math.floor(a.x + (dx * s) / len), Math.floor(a.y + (dy * s) / len), Math.floor(a.z + (dz * s) / len));
      if (blk !== Block.Air && blk !== Block.Door) return false;
    }
    return true;
  }
  /** Overview with a clear view of `center` and the hero: tries other sides and higher angles before giving up. */
  function clearOverview(center: THREE.Vector3, dist: number, pitches: number[]): void {
    const hero = camTmp2.copy(player.root.position); hero.y += 1.2;
    const base = wideYaw;
    for (const d of [dist, dist * 0.85, dist * 1.15, dist * 0.7, dist * 1.3]) for (const pitch of pitches) for (const off of [0, 0.8, -0.8, 1.6, -1.6, Math.PI]) {
      wideYaw = base + off;
      wideGoal(camPos, d, pitch, center);
      if (rayClear(camPos, center.clone().setY(center.y + 1)) && rayClear(camPos, hero)) return;
    }
    wideYaw = base; wideGoal(camPos, dist, pitches[pitches.length - 1], center); // nothing clear: look straight down-ish
  }
  function placeShot(kind: Shot): void {
    shotStart = performance.now();
    if (kind === 'close') {
      const yaw = workSpot(anchorAt);
      if (!closeFor(anchorAt, yaw, camPos, camLook)) { kind = 'wide'; }
    }
    if (kind === 'night') {
      // Night: high and wide, centered on camp, so creatures can be seen coming from every side.
      camLook.set(camp.x + 0.5, camp.y, camp.z + 0.5);
      clearOverview(camLook, THREE.MathUtils.clamp(30 * zk(), 14, 45), [1.05, 1.25, 1.45]);
    } else if (kind === 'wide') {
      wideCenter.copy(player.root.position);
      if (Math.hypot(wideCenter.x - camp.x, wideCenter.z - camp.z) < 9) wideCenter.set(camp.x + 0.5, camp.y, camp.z + 0.5);
      camLook.copy(wideCenter);
      clearOverview(wideCenter, wideWant(), [0.8, 1.05, 1.3]);
    }
    shot = kind;
    testLog('shot', kind);
    aim.copy(camLook); aimTo.copy(camLook); aimEnd = 0;
    // Apply now, so on-screen checks next frame use the new view (stale matrices caused back-to-back black cuts).
    camera.position.copy(camPos); camera.lookAt(aim); camera.updateMatrixWorld();
  }
  /** Point the camera toward p (without moving it), at most MAX_AIM away from the shot's own direction. */
  function aimToward(p: THREE.Vector3, seconds: number): void {
    const base = camTmp.copy(camLook).sub(camPos);
    const len = base.length(); base.normalize();
    // Turn sideways only: keep the shot's up/down angle so the view never tips down (or up) as the hero walks.
    const want = camTmp3.copy(p).sub(camPos);
    const flat = Math.hypot(want.x, want.z) || 1;
    const baseFlat = Math.hypot(base.x, base.z) || 1;
    want.set((want.x / flat) * baseFlat, base.y, (want.z / flat) * baseFlat).normalize();
    qTmp.setFromUnitVectors(base, want);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(qTmp.w)));
    if (ang > MAX_AIM) qTmp.copy(qId).slerp(qTmp, MAX_AIM / ang);
    aimTo.copy(base.applyQuaternion(qTmp).multiplyScalar(len)).add(camPos);
    aimEnd = performance.now() + Math.max(0.3, seconds) * 1000;
  }
  /** Is a point near the edge of (or off) the screen? */
  function nearEdge(p: THREE.Vector3, m = 0.85): boolean { const v = camTmp3.copy(p).project(camera); return v.z > 1 || Math.abs(v.x) > m || Math.abs(v.y) > m; }
  const nearFire = () => Math.hypot(player.root.position.x - camp.x - 0.5, player.root.position.z - camp.z - 0.5) < 3.5;
  /** Close shot while working, the last steps of the walk to work, and standing at the fire. */
  const wantsClose = () => (mode !== 'idle' && !blocked() && (player.arrived ? !!session.target : player.travel.remaining < 1.6))
    || (mode === 'idle' && player.arrived && nearFire());
  function cutTo(kind: Shot): void {
    camFading = true; wantFor = 0;
    holdEdge = !player.arrived; // hero still walking into the new shot: no more edge fades until they arrive
    testLog('cut', kind);
    camFadeEl.classList.add('on');
    setTimeout(() => { placeShot(kind); camFadeEl.classList.remove('on'); camFading = false; }, 260);
  }
  function stillCamStep(fdt: number): void {
    if (!paused && !menuOpen && !camFading) {
      const now = performance.now();
      if (player.arrived) holdEdge = false;
      if (holdEdge) { const d = player.destination; if (Math.hypot(d.x - anchorAt.x, d.z - anchorAt.z) > 1.5) holdEdge = false; } // shot isn't where they're going
      const dwellOk = now - shotStart > 2000; // every view stays at least ~2 s
      const settled = now - shotStart > 800;  // never cut again right after a cut
      const eta = player.arrived ? 0 : player.travel.remaining / HERO_SPEED;
      const head = camTmp2.copy(player.root.position); head.y += 1;
      let want: Shot = fighting() ? 'night' : wantsClose() ? 'close' : 'wide';
      if (want === 'close' && shot !== 'close') { const y = workSpot(camTmp3); if (!closeFor(camTmp3.clone(), y, camTmp.clone(), camTmp.clone())) want = 'wide'; }
      if (shot === 'close' && want === 'wide' && !player.arrived) {
        // Heading to the next job (or back to the fire) soon: skip the in-between overview.
        const spot = new THREE.Vector3(); workSpot(spot);
        const destClose = (mode !== 'idle' && !blocked()) || (mode === 'idle' && Math.hypot(spot.x - camp.x - 0.5, spot.z - camp.z - 0.5) < 3.5);
        if (destClose && eta < 3.5) want = 'close';
      }
      if (want === 'night' && shot !== 'night') { if (dwellOk || mobs.alive.some((m) => mobs.distTo(m) < 10)) cutTo('night'); }
      else if (want === shot) {
        wantFor = 0;
        const spot = new THREE.Vector3(); workSpot(spot);
        if (shot === 'close' && spot.distanceTo(anchorAt) > 1.5) {
          // Next job: re-aim a little (finishing as the hero arrives) if it stays in view, else one fade.
          const look = spot.clone(); look.y += 0.9;
          if (!nearEdge(look, 0.7)) { aimToward(look, eta || 0.8); anchorAt.copy(spot); }
          else if (settled && (dwellOk || nearEdge(head))) cutTo('close');
        } else if (shot === 'wide' && !player.arrived) {
          aimToward(spot, eta); // overview: a slow turn toward where the hero is going, done when they get there
        }
        if (settled && !holdEdge && shot !== 'night' && nearEdge(head) && (dwellOk || nearEdge(head, 1))) cutTo(shot); // about to leave the frame
      } else if (settled && (dwellOk || nearEdge(head, 1) || (want === 'wide' && eta >= 3.5))) {
        wantFor += fdt;
        if (wantFor >= (want === 'close' ? 0.15 : eta >= 3.5 ? 0.3 : 0.8)) cutTo(want); // long walk: show the overview right away
      }
      // Ease the aim so it lands exactly at aimEnd (never crawling on after the hero arrives).
      const left = (aimEnd - now) / 1000;
      if (left > 0) aim.lerp(aimTo, Math.min(1, fdt / left)); else aim.copy(aimTo);
    }
    camera.position.copy(camPos);
    env.controls.target.copy(aim);
    camera.lookAt(aim);
  }
  /** Dev only (F6): save a picture of each camera style into public/cams/ for the setup screen. */
  let shotSet = 0;
  async function captureCamShots(): Promise<void> {
    shotSet = Date.now() % 100000;
    const yaw = player.root.rotation.y;
    const eye = player.root.position.clone(); eye.y += 1.6;
    const shots: [string, () => void][] = [
      ['still', () => { camera.position.copy(wideGoal(camTmp)); camera.lookAt(wideCenter); }],
      ['follow', () => {
        followGoal.copy(player.root.position).y += 1.5;
        camera.position.set(-Math.sin(yaw) * 7 * Math.cos(CAM_PITCH), Math.sin(CAM_PITCH) * 7, -Math.cos(yaw) * 7 * Math.cos(CAM_PITCH)).add(followGoal);
        camera.lookAt(followGoal);
      }],
      ['pov', () => { player.root.visible = false; camera.position.copy(eye); camera.lookAt(eye.x + Math.sin(yaw) * 10, eye.y - 1.2, eye.z + Math.cos(yaw) * 10); }],
    ];
    const keep = camera.position.clone();
    for (const [name, set] of shots) {
      set();
      camera.updateMatrixWorld();
      env.renderer.render(scene, camera);
      const src = env.renderer.domElement;
      const c = document.createElement('canvas'); c.width = 640; c.height = 400;
      let w = src.width, h = src.width / 1.6;
      if (h > src.height) { h = src.height; w = h * 1.6; }
      c.getContext('2d')!.drawImage(src, (src.width - w) / 2, (src.height - h) / 2, w, h, 0, 0, 640, 400);
      player.root.visible = true;
      await fetch(`/__shot?name=${name}_${shotSet}`, { method: 'POST', body: c.toDataURL('image/jpeg', 0.85) });
    }
    camera.position.copy(keep);
    hud.toast(`📸 Saved camera pictures set ${shotSet} to public/cams/`, 3000);
  }
  function applyFollowMode(): void {
    env.controls.enabled = false; // the game drives the camera in both styles
    if (settings.camMode !== 'follow') {
      // Still camera: start on the overview, looking at camp from where the camera already is.
      wideCenter.set(camp.x + 0.5, camp.y, camp.z + 0.5);
      wideYaw = Math.atan2(-(camera.position.x - wideCenter.x), -(camera.position.z - wideCenter.z));
      placeShot(wantsClose() ? 'close' : 'wide'); // start right on the shot, no cut
      return;
    }
    {
      const head = player.root.position.clone().add(new THREE.Vector3(0, 1.5, 0));
      camDist = THREE.MathUtils.clamp(camera.position.distanceTo(head), 3, 30); // keep current zoom
      camYaw = camYawGoal = player.root.rotation.y;
      viewDist = camDist;
    }
  }
  canvas.addEventListener('wheel', () => { wheelCount++; });
  let dragFrom: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => { dragFrom = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', () => { dragFrom = null; });
  window.addEventListener('pointermove', (e) => {
    if (dragFrom) { dragDist += Math.hypot(e.clientX - dragFrom.x, e.clientY - dragFrom.y); dragFrom = { x: e.clientX, y: e.clientY }; }
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (settings.camMode !== 'follow') {
      const k = e.deltaY > 0 ? 1.1 : 0.9;
      settings.zoom = THREE.MathUtils.clamp(zk() * k, 0.45, 2); saveSettings(settings); // every later shot uses it
      // Zoom straight in/out along the view (no slide, no re-aim).
      const off = camTmp.copy(camPos).sub(aim);
      const nd = THREE.MathUtils.clamp(off.length() * k, 3, 45);
      camPos.copy(aim).add(off.setLength(nd)); camLook.copy(aim).add(camTmp2.copy(camLook).sub(aim));
      return;
    }
    camDist = THREE.MathUtils.clamp((autoDist ?? camDist) * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, 30);
    if (autoDist !== null) { autoDist = null; userOverride = true; } // hand zoom wins until the next block
  }, { passive: false });
  applyFollowMode();
  hudRoot.appendChild(pauseEl);

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('.modal') || menuOpen || frozen > 0) return; // dialog, prompt or menu has the keyboard
    clock.input();
    if (e.key === 'Escape') {
      paused = !paused;
      syncClock();
      pauseEl.hidden = !paused;
      if (paused) {
        const st = pauseEl.querySelector('.pausestats')!;
        const rows: [string, string][] = [
          ['Creatures', DIFFICULTIES.find((d) => d.id === difficulty)!.label],
          ['Typing', `${learning ? `Learning: ${stage.label}` : 'Challenge mode'}${lettersOnly ? ' · Sentences only' : ''}`],
          ['Points', String(totalPoints)], ['Stars', tasks ? `${(starsEarned / tasks).toFixed(1)} avg` : '—'],
          ['Typing level', TIERS[skill.tier].name], ['Speed', `${skill.wpm.toFixed(0)} WPM`], ['Accuracy', `${(skill.accuracy * 100).toFixed(0)}%`],
          ['Practice keys', skill.weakKeys().join(' ').toUpperCase() || '—'], ['Play time', tut ? 'starts on Day 2' : clock.format()],
          ['Creatures defeated', String(kills)],
        ];
        st.innerHTML = rows.map(([a, b]) => `<span>${a}</span><b>${b.replace(/[<>&]/g, '')}</b>`).join('');
      }
      if (paused) persist(true);
      return;
    }
    if (paused) return;
    if (journey) { journeyKey(e); return; }
    if (import.meta.env.DEV && e.key === 'F4') { // dev only: unlock the forest and go there
      e.preventDefault();
      if (!unlocked.has('forest')) unlockArea('forest');
      enterArea(area === 'forest' ? 'meadow' : 'forest', true);
      return;
    }
    if (import.meta.env.DEV && e.key === 'F6') { e.preventDefault(); captureCamShots(); return; } // dev only: camera pictures
    if (import.meta.env.DEV && e.key === 'F2') { // dev only: jump to dusk
      e.preventDefault();
      cycle.t = Math.max(cycle.t, 180_000 - 16_000);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (tut) { hud.toast('Listen for the next step first!', 2000); return; }
      if (wallLock && !cycle.isNight) { hud.toast('💬 Wren: Build some more wall before going off!', 3500); return; }
      openMenu();
      return;
    }
    // At night you can only fight once you're back at camp (creatures keep coming while you walk).
    if (fighting() && !player.arrived && e.key.length === 1) {
      e.preventDefault();
      if (campFirstDay !== cycle.day) { campFirstDay = cycle.day; hud.toast('🔥 Get back to the fire first, then fight!', 3500); } // once per night
      return;
    }
    const fightKeys = fighting();
    if (!fightKeys) {
      // Change target with the arrow keys (before the first letter is typed).
      const arrows: Record<string, 'f' | 'b' | 'l' | 'r'> = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
      const dir = arrows[e.key];
      if (dir) {
        e.preventDefault();
        if (session.pos === 0) retarget(dir);
        return;
      }
      if (!player.arrived && e.key.length === 1) { e.preventDefault(); return; } // walk first, then type
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    e.preventDefault();
    if (!tut) keystrokes++;

    if (fightKeys) {
      const { mob, result } = mobs.input(e.key);
      if (result === 'wrong') { hud.slip(); momentum = 0; slipStreak++; } else if (result !== 'none') slipStreak = 0;
      if (result === 'done' && mob) {
        const st = mob.session.stats();
        finishWord(st, mob.session.missedKeys);
        const speed = Math.min(1.5, Math.max(0.5, st.netWpm / TIERS[skill.tier].targetWpm));
        const dmg = (tools.has('sword2') && area === 'forest' ? 3 : tools.has('sword') ? 2 : 1) * st.accuracy ** 2 * speed * (1 + momentum * 0.1);
        fx.burst(mob.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), mob.kind === 'gloomling' ? 0x6a4f9a : 0x6b7a3c, 10);
        player.swing(1);
        score(BASE.hit, st);
        if (mobs.hit(mob, dmg, () => mobWord(mob.kind))) { kills++; quests.emit('kill', 1, mob.kind); if (!tut && !lessons.has('firstseeds') && inv.seeds === 0 && !farm.plots.length) { lessons.add('firstseeds'); inv.seeds += 3; hud.toast('🌱 The creature dropped 3 Sunroot seeds!', 6000, true); } else if (!tut && area === 'meadow' && inv.seeds + farm.plots.length < farm.cells.length && Math.random() < 0.25) { inv.seeds++; hud.toast('🌱 The creature dropped a Sunroot seed!', 6000); } if (!tut && !pointsPaused()) totalPoints += Math.round(BASE[mob.kind] * DIFF_MULT[difficulty] * (skill.assist ? 0.75 : 1)); }
      } else if (result === 'correct') player.swing(0.4);
      placePlayer();
      render();
      return;
    }

    const r = session.input(e.key);
    if (r === 'wrong') { hud.slip(); momentum = 0; slipStreak++; } else slipStreak = 0;
    if (r === 'correct') player.swing(0.45);
    if (r === 'done') {
      player.swing(1);
      score(mode === 'craft' || mode === 'build' ? BASE.craft : BASE.gather, session.stats());
      finishWord(session.stats(), session.missedKeys);
      complete();
      newSession();
      return;
    }
    render();
  });

  setInterval(() => { if (!paused) persist(); }, 15_000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(true); });
  window.addEventListener('pagehide', () => persist(true));

  if (cycle.isNight) startNight();
  newSession();
  if (!tut) questTick();
  if (area !== 'meadow') { const a = area; area = 'meadow'; areaEdits.meadow = [...world.edits]; enterArea(a, false); }
  berries.build(world);
  if (TEST) Object.assign(TEST, {
    get: () => ({
      tut, day: cycle.day, night: cycle.isNight, phaseLeft: cycle.phaseLeftS, mode, area, hp, kills, points: totalPoints,
      inv: { ...inv }, tools: [...tools], quest: quests.current?.id ?? null, questStarted: quests.started, questIdx: quests.idx,
      word: fighting() ? (mobs.locked ? mobs.locked.session.target.slice(mobs.locked.session.pos) : '') : session.done ? '' : session.target.slice(session.pos),
      typeable: fighting() ? !!mobs.locked : player.arrived && !blocked() && !!session.target && !session.done,
      fighting: fighting(), mobs: mobs.alive.length, frozen, paused, menuOpen, wallLock, shot, camMode: settings.camMode, tier: skill.tier,
      built: builtCount(world, plan), plan: plan.length, todo: todoItems(), blocked: blocked(), arrived: player.arrived, unlocked: [...unlocked],
      plots: farm.plots.length, ripe: farm.ripeCount, fuel, bushes: world.bushes.length, pickedN: picked.size, rocksWhole: world.rocks.filter((r) => world.get(r.x, r.base + r.height - 1, r.z) !== Block.Air).length, rocks: world.rocks.length, ptsPaused: pointsPaused(),
    }),
    act: (id: string) => applyChoice(id),
    goArea: async (a: AreaId) => { unlockArea(a); await enterArea(a, false); },
    unlock: (a: AreaId) => unlockArea(a),
    jget: () => journey ? {
      p: journeyProgress(), ws: journey.ws, cur: journey.cur?.kind ?? null, chestOn: !!journey.chestOn,
      word: journeyActive()?.target.slice(journeyActive()!.pos) ?? '',
      chest: nearChest()?.word ?? null, z: player.root.position.z, letters: journey.letters,
    } : null,
    dawn: () => regrowAtDawn(),
    say: () => [...(TEST?.events ?? [])].filter((e) => e.kind === 'say').slice(-5),
  });
  if (tut) setTimeout(() => runTutorial(), 800);
  else if (!save) { // skipped the tutorial: start at the fire, then chop wood as the first job
    mode = 'idle'; newSession();
    tools.add('axe');
    hud.toast('💬 Wren: Welcome! Here is an axe. Press Tab to pick something to do.', 7000);
    setTimeout(() => quests.start(), 1200); // first quest (was unreachable)
  }
  cycle.apply({ scene, sun, hemi, fire });

  // ================= Day 1 tutorial (scripted; nothing counts until Day 2) =================
  const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
  const waitFor = (test: () => boolean) => new Promise<void>((resolve) => { if (test()) resolve(); else waiters.push({ test, resolve }); });
  const count = (e: string) => evt[e] ?? 0;
  async function talk(who: Giver, text: string): Promise<void> { await announce(who, text); }
  function job(who: Giver, text: string, log = text): void {
    hud.task(`${who}:`, text, voiceColor(who));
    hud.setQuest(`📜 ${log}`);
  }
  async function backToFire(who: Giver): Promise<void> {
    hud.clearTask();
    idleFace = who;
    mode = 'idle';
    newSession(); // start walking back; the next line shows right away while they walk
  }
  /** Freeze, big TAB key, guided menu. Repeats if skipped so the lesson can't be missed. */
  async function menuStep(guide: GuideStep[]): Promise<void> {
    const want = guide[guide.length - 1].item;
    for (let tries = 0; tries < 5; tries++) {
      await waitFor(() => !paused && !menuOpen && frozen === 0 && !midWord());
      frozen++; syncClock();
      await bigKeyPrompt(hudRoot, 'TAB', 'Press TAB to open your menu', ['Tab']);
      frozen--; syncClock();
      await openMenu(guide);
      const picked = mode === 'craft' ? `craft:${RECIPES[recipeIdx].id}` : mode;
      if (!want || picked === want) return;
    }
  }
  async function fade(toNight: boolean): Promise<void> {
    const from = toNight ? DAY_MS - 15_000 : CYCLE_MS - 10_000;
    const to = toNight ? DAY_MS + 500 : CYCLE_MS - 1;
    const t0 = performance.now();
    await waitFor(() => {
      const k = Math.min(1, (performance.now() - t0) / 4000);
      cycle.t = from + (to - from) * k;
      return k >= 1;
    });
  }
  /** Creature that appears on the side of camp you are looking at. */
  function tutSpawn(offscreen = false, noTarget = false): Mob {
    const away = Math.atan2(camp.z - camera.position.z, camp.x - camera.position.x); // direction the camera looks
    let a = away + (Math.random() - 0.5) * 0.4;
    if (offscreen) {
      // Try angles from the side toward the back until the spot is outside the view.
      const v = new THREE.Vector3();
      for (const da of [1.6, -1.6, 2.0, -2.0, 2.4, -2.4, Math.PI]) {
        v.set(camp.x + Math.cos(away + da) * 13 + 0.5, camp.y + 1, camp.z + Math.sin(away + da) * 13 + 0.5).project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) { a = away + da; break; }
        a = away + Math.PI;
      }
    }
    const tm = mobs.spawn('gloomling', mobs.uniqueWord(combatWord), 0.8, { r: 13, angle: a, noTarget });
    tm.reach = TUT_REACH;
    return tm;
  }
  const gone = (m: Mob) => m.dying > 0 || !mobs.mobs.includes(m);

  async function runTutorial(): Promise<void> {
    tut = true; syncClock();
    cycle.day = 1; cycle.t = 30_000;
    // 1) Type to act: the first tree, before any menu. Start at the fire; chopping begins when Wren says so.
    mode = 'idle'; newSession();
    await talk('Wren', 'Welcome to the meadow, traveler! I am Wren, and this is our camp.');
    await talk('Wren', 'Let’s start by chopping down a tree.');
    await talk('Wren', 'Here, take this axe. It’s not very sharp, but it should do.');
    tools.add('axe');
    mode = 'chop'; target = null; newSession();
    tutCoach = true;
    job('Wren', 'See the word at the bottom? Type its letters to chop down the tree!', 'Chop down your first tree');
    let f0 = count('fell');
    await waitFor(() => count('fell') > f0);
    tutCoach = false;
    await backToFire('Wren');
    await talk('Wren', 'Timber! Great job. Come back to the fire after each job.');

    // 2) Camera.
    await talk('Wren', "First, let's learn the camera.");
    const w0 = wheelCount;
    hud.setQuest('📜 Zoom with the mouse wheel');
    const tipOff = hud.bigTip('🖱️ Scroll the mouse wheel to zoom in and out');
    await waitFor(() => wheelCount - w0 >= 4);
    tipOff();
    await cameraChooser();

    // 3) Action menu: gathering.
    await talk('Wren', 'Your menu has everything you can do. Let’s open it!');
    await menuStep([{ tab: 'Gather', item: 'chop', say: '🪓 Chop wood is picked. Press ENTER!' }]);
    job('Wren', 'Chop down another tree.');
    f0 = count('fell');
    await waitFor(() => count('fell') > f0);
    mode = 'idle'; target = null; newSession(); // head back to camp, not to the next tree
    await talk('Wren', 'That is plenty of wood for now. Brannoc wants a word. Come back to the fire!');
    await backToFire('Brannoc');

    // 4) Crafting.
    if (!tools.has('bench')) {
      await talk('Brannoc', 'I am Brannoc, the smith. Tools are made at a Workbench. Let’s build one!');
      await menuStep([{ tab: 'Craft', say: '🔨 Craft: make things!' }, { tab: 'Craft', item: 'craft:bench', say: '🔨 Workbench' }]);
      job('Brannoc', 'Type to build your Workbench.', 'Build a Workbench');
      await waitFor(() => tools.has('bench'));
      await backToFire('Brannoc');
    }
    if (!tools.has('pickaxe')) {
      await talk('Brannoc', 'A fine bench! Now make a Timber Pick, so you can mine stone.');
      await menuStep([{ tab: 'Craft', item: 'craft:pickaxe', say: '⛏️ Timber Pick' }]);
      job('Brannoc', 'Walk to the bench and type to craft your Timber Pick.', 'Craft a Timber Pick');
      await waitFor(() => tools.has('pickaxe'));
      await backToFire('Brannoc');
    }

    // 5) Mining, with the arrow-key target lesson after the first stone.
    await talk('Brannoc', 'Now bring me 3 stones from the grey rocks.');
    await menuStep([{ tab: 'Gather', item: 'mine', say: '⛏️ Mine stone' }]);
    const s0 = count('stone');
    const stoneLog = () => { hud.setQuest(`📜 Mine 3 stones <b>${Math.min(3, count('stone') - s0)}/3</b>`); };
    job('Brannoc', 'Mine 3 stones.', 'Mine 3 stones');
    await waitFor(() => { stoneLog(); return count('stone') > s0; });
    frozen++; syncClock();
    await bigKeyPrompt(hudRoot, ['←', '↑', '→', '↓'], 'Press an arrow key to pick a different rock', ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
    frozen--; syncClock();
    const dirs: Record<string, 'f' | 'b' | 'l' | 'r'> = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
    retarget(dirs[lastBigKey] ?? 'r');
    await talk('Brannoc', 'See? Arrow keys pick a different rock or tree.');
    job('Brannoc', 'Mine 3 stones.', 'Mine 3 stones');
    await waitFor(() => { stoneLog(); return count('stone') - s0 >= 3; });
    await backToFire('Brannoc');
    await talk('Brannoc', 'Good, solid stone!');

    // 6) One more tree, chosen from the menu.
    await talk('Wren', 'Open your menu and pick Chop wood again. Fell one more tree!');
    await menuStep([{ tab: 'Gather', item: 'chop', say: '🪓 Chop wood' }]);
    job('Wren', 'Chop down one more tree.');
    f0 = count('fell');
    await waitFor(() => count('fell') > f0);
    hud.clearTask();
    await talk('Wren', 'Great! This time, come back to the fire on your own. The Camp tab takes you home.');
    idleFace = 'Wren';
    await menuStep([{ tab: 'Camp', item: 'idle', say: '🔥 Go back to the campfire' }]);
    await sleep(60);
    await waitFor(() => player.arrived);

    // 7) First night (can't be lost).
    await talk('Wren', 'The sun is going down! At night, creatures come for our fire.');
    hud.setQuest('📜 Protect the fire');
    await fade(true);
    nightCraft = false;
    newSession();
    tutCoach = true; tutNoFail = true;
    const m1 = tutSpawn();
    m1.holdOnDefeat = true; // its gold word stays up while Wren explains
    await sleep(900);
    await talk('Wren', 'Here comes a Gloomling! See the word floating above it?');
    job('Wren', 'Type the word above the creature to strike it!', 'Defeat the Gloomling');
    await waitFor(() => !!m1.held || gone(m1));
    await talk('Wren', 'Got it! See the gold border? It shows the creature you are aiming at.');
    fx.burst(m1.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 0x6a4f9a, 14);
    mobs.kill(m1);
    await waitFor(() => gone(m1));
    // Show the edge arrow first (pointing where it will come from), then the creature arrives from there.
    const away = Math.atan2(camp.z - camera.position.z, camp.x - camera.position.x);
    const sideA = away + 1.7;
    const from = new THREE.Vector3(camp.x + Math.cos(sideA) * 13 + 0.5, camp.y + 1, camp.z + Math.sin(sideA) * 13 + 0.5);
    showEdgeArrow(from);
    await talk('Wren', 'Something is coming! See the big marker? It shows where a creature is.');
    showEdgeArrow(null);
    const m2 = mobs.spawn('gloomling', mobs.uniqueWord(combatWord), 1.1, { r: 13, angle: sideA, noTarget: true });
    m2.reach = TUT_REACH;
    m2.ghost = true;
    npcs[1].faceTo(m2.x + 0.5, m2.z + 0.5);
    await talk('Brannoc', 'Leave this one to me! Watch what happens if it reaches the fire.');
    hud.setQuest('📜 Watch Brannoc');
    const hp0 = hp;
    const hurtBy = performance.now() + 20_000;
    await waitFor(() => hp < hp0 - 10 || mobs.distTo(m2) <= TUT_REACH + 0.6 || (m2.stuckT ?? 0) > 0.6 || performance.now() > hurtBy);
    if (hp >= hp0 - 10) hp = hp0 - 16; // it can't get any closer: the hit lands now
    hud.spotHp(true);
    await talk('Wren', 'Ouch! Creatures that reach the fire hurt you. Keep an eye on your health bar!');
    hud.spotHp(false);
    m2.frozen = true;
    npcs[1].faceTo(m2.x + 0.5, m2.z + 0.5);
    await talk('Brannoc', 'HYAH!');
    npcs[1].swing(1);
    fx.burst(m2.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 0x6a4f9a, 14);
    mobs.kill(m2);
    await waitFor(() => gone(m2));
    await sleep(500);
    // Healing lesson: Pip hands over a Sunroot to roast.
    inv.sunroot += 1;
    if (inv.wood < 1) inv.wood = 1;
    await talk('Pip', 'Here, take this Sunroot. Roast it at the fire to recover your health!');
    lessons.add('heal');
    const hpBefore = hp;
    await menuStep([{ tab: 'Fight', item: 'craft:roast', say: '🍠 Roast Sunroot' }]);
    job('Pip', 'Type to roast the Sunroot.', 'Roast the Sunroot');
    await waitFor(() => hp > hpBefore);
    hud.clearTask();
    await talk('Pip', 'All better! Roast Sunroot any time you are hurt.');
    await talk('Brannoc', 'Your turn. Show that one who is boss!');
    nightCraft = false;
    hp = MAX_HP;
    const m3 = tutSpawn();
    job('Wren', 'Type the word to beat the creature!', 'Defeat the creature');
    await waitFor(() => gone(m3));
    await waitFor(() => !mobs.mobs.includes(m3)); // let it vanish completely first
    await sleep(400);
    tutCoach = false; tutNoFail = false;
    await talk('Wren', 'Well done! You kept the fire safe all night. Here comes the dawn.');
    await fade(false);
    mobs.clearAll();
    cycle.morning();
    await backToFire('Wren');

    // 8) Day 2: the clock starts for real.
    tutClockHl = true; render();
    await talk('Wren', 'From now on the sun moves by itself. The timer next to "Day 2" counts down to nightfall.');
    await talk('Wren', 'Gather, build and grow before dark. Your real adventure starts now!');
    tutClockHl = false;
    finishTutorial();
  }

  /** Learning mode: the meadow's step plus one step per extra unlocked area. */
  function areaTier(): TierId { return cap(stage.meadow + (unlocked.size - 1)); }

  function unlockArea(a: AreaId): void {
    unlocked.add(a);
    if (learning && !tut && areaTier() > skill.tier) {
      skill.tier = areaTier();
      announce('Wren', `⬆️ New place, new keys: ${TIERS[skill.tier].name}.`);
    }
    persist();
  }

  const fadeEl = document.createElement('div');
  fadeEl.className = 'fade';
  hudRoot.appendChild(fadeEl);
  /** Swap the world to another area (its own map and saved changes). */
  async function enterArea(to: AreaId, fade = true, keepPos = false): Promise<void> {
    if (to === area) return;
    if (fade) { fadeEl.classList.add('on'); await sleep(450); }
    areaEdits[area] = [...world.edits];
    area = to;
    for (const k of Object.keys(inv)) inv[k] = 0; // supplies stay behind: each place has its own
    tools.delete('pickaxe'); tools.delete('torch');
    fuel = FUEL_MAX; // the new camp's fire starts full
    const A = AREAS[to];
    world.generate(env.seed + A.seedOffset, A.gen);
    world.applyEdits(areaEdits[to] ?? (to === 'meadow' ? save?.edits ?? [] : []));
    env.rebuild();
    env.grass.build(world);
    berries.build(world, isPicked);
    const home = to === 'meadow';
    // Every area has its own camp at the center: campfire, plus a workbench once you own one.
    camp.y = world.heightAt(camp.x, camp.z) + 1;
    fireGroup.position.y = camp.y;
    if (tools.has('bench')) {
      const by = world.heightAt(bench.x, bench.z) + 1;
      if (world.get(bench.x, by, bench.z) !== Block.Bench) { world.edit(bench.x, by, bench.z, Block.Bench); env.rebuild(); }
    }
    for (const n of npcs) n.root.visible = home;
    farm.setVisible(home);
    nursery.setVisible(home);
    (scene.fog as THREE.Fog).near = world.sx * A.fog[0];
    (scene.fog as THREE.Fog).far = world.sx * A.fog[1];
    if (!keepPos) { // arriving on foot (journey) keeps the hero where they walked in
      const spot = grid.nearestStandable(camp.x + 2, camp.z + 1, 4) ?? { x: camp.x + 2, z: camp.z + 1 };
      player.teleport(spot.x + 0.5, spot.z + 0.5);
    }
    target = null; stump = null; goalKey = '';
    mode = 'idle';
    quests.resetTotals(); // only what you do here counts toward this area's quests
    quests.emit('travel', 1, to);
    newSession();
    persist();
    if (fade) { await sleep(150); fadeEl.classList.remove('on'); }
    hud.toast(`${A.icon} ${A.name}`, 3000, true);
    mobs.clearAll();
    if (to === 'forest' && !lessons.has('forestintro')) {
      lessons.add('forestintro');
      npcSay('New place! These forest trees are tall and tough, and the creatures here are stronger.');
      npcSay('You will want better tools. Check your To-do list (Tab → To-do).');
    }
  }

  /** A big arrow at the screen edge pointing toward a world spot (tutorial). Pass null to hide. */
  const edgeEl = document.createElement('div');
  edgeEl.className = 'edgearrow mobpointer big';
  edgeEl.innerHTML = '<i>➤</i><span>!</span>';
  edgeEl.hidden = true;
  hudRoot.appendChild(edgeEl);
  // Big creature arrow that tracks a spot every frame (on screen: hovers over it; off screen: sits on the edge).
  let edgeAt: THREE.Vector3 | null = null;
  function showEdgeArrow(p: THREE.Vector3 | null): void { edgeAt = p ? p.clone() : null; edgeEl.hidden = !p; if (p) placeEdgeArrow(); }
  function placeEdgeArrow(): void {
    if (!edgeAt) return;
    const v = edgeAt.clone().project(camera);
    const behind = v.z > 1;
    let x = behind ? -v.x : v.x, y = behind ? -v.y : v.y;
    const W = window.innerWidth, H = window.innerHeight;
    if (!behind && Math.abs(x) < 0.85 && Math.abs(y) < 0.85) {
      edgeEl.style.transform = `translate(${(x * 0.5 + 0.5) * W}px, ${(-y * 0.5 + 0.5) * H - 70}px) translate(-50%, -50%)`;
      (edgeEl.firstElementChild as HTMLElement).style.display = 'none';
      return;
    }
    if (Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) x = 1;
    const k = 0.85 / Math.max(Math.abs(x), Math.abs(y));
    x *= k; y *= k;
    edgeEl.style.transform = `translate(${(x * 0.5 + 0.5) * W}px, ${(-y * 0.5 + 0.5) * H}px) translate(-50%, -50%)`;
    (edgeEl.firstElementChild as HTMLElement).style.display = '';
    (edgeEl.firstElementChild as HTMLElement).style.transform = `rotate(${Math.atan2(-y, x)}rad)`;
  }

  /** Show a line (queued, never over the pause screen or a menu) and wait for Enter. */
  let dialogChain: Promise<void> = Promise.resolve();
  function announce(who: Giver, text: string): Promise<void> {
    if (area !== 'meadow' && who !== 'Guide Book') who = 'Guide Book'; // the camp crew stayed in the meadow
    testLog('say', `${who}: ${text}`);
    dialogChain = dialogChain.then(async () => {
      await waitFor(() => !paused && !menuOpen && !midWord());
      frozen++; syncClock();
      await hud.dialog(`${who}:`, text, voiceColor(who));
      frozen--; syncClock();
    });
    return dialogChain;
  }

  function finishTutorial(): void {
    tut = false; tutorialDone = true;
    tutCoach = false; tutNoFail = false;
    totalPoints = 0; starsEarned = 0; tasks = 0; keystrokes = 0; kills = 0; momentum = 0;
    clock.activeMs = 0;
    hp = MAX_HP;
    hud.clearTask();
    mode = 'idle'; // stay by the fire until told what to do
    syncClock();
    newSession();
    persist(true);
    if (learning && areaTier() > skill.tier) {
      skill.tier = areaTier();
      announce('Wren', `⬆️ Level up! Now you will practice: ${TIERS[skill.tier].name}.`);
    }
    if (guidesOn && !lessons.has('fire1')) {
      fuel = FUEL_MAX; lessons.add('fire1');
      announce('Brannoc', 'I put wood on the fire for you. See the fire gauge at the top? It burns down during the day.');
      announce('Wren', 'The fire’s light shows where creatures are at night. Add wood from the Camp tab to keep it going!');
    }
    quests.start();
    questTick();
  }

  // Countdown to the next growth stage over growing crops while you're farming (big on the plot you're working).
  const timerBox = document.createElement('div');
  timerBox.className = 'farmtimers';
  hudRoot.appendChild(timerBox);
  const timerEls = new Map<string, HTMLDivElement>();
  const projV = new THREE.Vector3();
  function farmTimers(): void {
    const on = !fighting() && !menuOpen && (mode === 'plant' || mode === 'water' || mode === 'harvest') && area === 'meadow';
    const keep = new Set<string>();
    if (on) for (const p of farm.plots) {
      if (p.stage >= RIPE || !p.watered) continue; // ripe / thirsty plots already show 🧺 / 💧
      const k = `${p.x},${p.z}`;
      projV.set(p.x + 0.5, world.heightAt(p.x, p.z) + 2.1, p.z + 0.5).project(camera);
      if (projV.z > 1 || Math.abs(projV.x) > 1.1 || Math.abs(projV.y) > 1.1) continue;
      keep.add(k);
      let el = timerEls.get(k);
      if (!el) { el = document.createElement('div'); el.className = 'farmtimer'; timerBox.appendChild(el); timerEls.set(k, el); }
      const main = !!farmTask && farmTask.plot.x === p.x && farmTask.plot.z === p.z;
      el.classList.toggle('big', main);
      const txt = `⏳ ${Math.max(1, Math.ceil((GROW_MS - p.growMs) / 1000))}s`;
      if (el.textContent !== txt) el.textContent = txt;
      el.style.transform = `translate(${(projV.x * 0.5 + 0.5) * window.innerWidth}px, ${(-projV.y * 0.5 + 0.5) * window.innerHeight}px) translate(-50%, -100%)`;
    }
    for (const [k, el] of timerEls) if (!keep.has(k)) { el.remove(); timerEls.delete(k); }
  }

  /** An NPC line (Guide Book away from the meadow); a quick message for players who skipped the tutorial. */
  function npcSay(text: string): void { if (guidesOn) announce('Wren', text); else hud.toast(`💬 ${text}`, 6000); }
  let fuelOutDay = -1;
  function fireTick(): void {
    if (fuel <= 0 && !cycle.isNight && fuelOutDay !== cycle.day && !fireLesson) { fuelOutDay = cycle.day; npcSay('The fire went out! Make sure you add more fuel before nightfall!'); }
    if (fuel > FUEL_WARN[difficulty] + 1) fuelWarned = false;
    if (fuel > 0) fuelOutNoted = false;
    if (!fuelWarned && fuel <= FUEL_WARN[difficulty] && fuel > 0 && !fireLesson) {
      fuelWarned = true;
      if (guidesOn) announce('Wren', 'The fire is getting low! Add wood from the Camp tab.');
      else hud.toast('🔥 The fire is getting low! Camp → Add wood.', 6000);
    }
    // Night 2 lesson: let it run out, show what happens, then relight it.
    if (fireLesson && fuel <= 0 && !lessonOut) {
      lessonOut = true;
      (async () => {
        await talk('Wren', 'Oh no! The fire went out. Now we can’t see the creature markers!');
        await talk('Brannoc', 'I’ll light it again!');
        fuel = 6; lessonOut = false; fireLesson = false; lessons.add('fire2');
        await talk('Wren', 'Add wood more often so it never goes out. I’ll keep an eye on it and tell you when it’s low.');
      })();
    }
    if (fuel <= 0 && !fuelOutNoted && !fireLesson && difficulty !== 'beginner') {
      fuelOutNoted = true;
      hud.toast('💨 The fire went out! You can’t see creature markers. Camp → Add wood.', 7000);
    }
  }

  // ======================= Journey between areas =======================
  // One continuous walk: out of this camp's gate, down a straight path that slowly turns from meadow into forest,
  // and straight into the new camp. Land streams in ahead (the world slides back 32 rows at a time, no fades).
  // Every correct letter moves the hero a little. Daylight is measured by distance: it dims step by step, and
  // creatures appear on the path only once it is fully night. Logs and rocks block the way. 🎁 Chests beside the
  // path: their word shows under the walking words; Tab swaps the two. 🪧 Signs face you; their fact pops up at the side.
  type Obstacle = { gz: number; kind: 'log' | 'rock' | 'mob'; cells: [number, number, number][]; placed: boolean; mob?: Mob; done: boolean };
  type Chest = { gz: number; x: number; word: string; session: TypingSession; group: THREE.Group | null; opened: boolean };
  type Sign = { gz: number; x: number; id: VoiceId; mesh: THREE.Group | null; done: boolean };
  let journey: {
    to: AreaId; px: number; startZ: number; L: number; GF: number; ws: number; letters: number; steps: number;
    atStart: boolean; finishing: boolean; t0: number; campShown: boolean;
    path: TypingSession; obst: Obstacle[]; cur: Obstacle | null; obSession: TypingSession | null;
    chests: Chest[]; signs: Sign[]; chestOn: Chest | null; forest: VoxelWorld; done: () => void;
  } | null = null;
  const FACT_IDS = Object.keys(VOICE_LINES).filter((k) => k.startsWith('fact_')) as VoiceId[];
  /** Walking words. Learning keys row by row: drill the newest row (top row only, then bottom-row words). */
  const jWords = () => (learning && (skill.tier === 1 || skill.tier === 2) ? focusWord(skill.tier) : null) ?? promptFor('gather', skill.tier, skill.weakKeys());
  const jText = () => (skill.tier >= 3 ? promptFor('craft', skill.tier, skill.weakKeys(), undefined, 2) : Array.from({ length: 4 }, jWords).join(' '));
  const chestMat = { m: new THREE.MeshLambertMaterial({ color: 0x8a5a2b }), lid: new THREE.MeshLambertMaterial({ color: 0xd9a43a }) };
  /** A proper treasure chest: plank body, iron bands, hinged lid, glowing gold latch, sparkle and glow above. */
  const chestKit = (() => {
    const cv = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
      const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; return t;
    };
    const planks = cv(32, 32, (g) => {
      g.fillStyle = '#9a6430'; g.fillRect(0, 0, 32, 32);
      g.fillStyle = '#7a4a20'; for (let y = 7; y < 32; y += 8) g.fillRect(0, y, 32, 1);
      g.fillStyle = '#b07a3e'; for (let y = 0; y < 32; y += 8) g.fillRect(0, y, 32, 1);
      g.fillStyle = '#5e3816'; g.fillRect(3, 3, 1, 1); g.fillRect(20, 12, 1, 1); g.fillRect(9, 20, 1, 1); g.fillRect(26, 27, 1, 1);
    });
    const wood = new THREE.MeshLambertMaterial({ map: planks });
    const iron = new THREE.MeshLambertMaterial({ color: 0x3b3f46 });
    const gold = new THREE.MeshLambertMaterial({ color: 0xffd24a, emissive: 0xb88a10 });
    const glowTex = cv(64, 64, (g) => {
      const r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
      r.addColorStop(0, 'rgba(255,220,90,0.9)'); r.addColorStop(1, 'rgba(255,200,60,0)');
      g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    });
    const sparkTex = cv(64, 64, (g) => { g.font = '48px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('✨', 32, 34); });
    const glow = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const spark = new THREE.SpriteMaterial({ map: sparkTex, depthWrite: false, transparent: true });
    return (): THREE.Group => {
      const g = new THREE.Group();
      const add = (geo: THREE.BoxGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
      add(new THREE.BoxGeometry(1.1, 0.7, 0.8), wood, 0, 0.35, 0);
      for (const x of [-0.4, 0.4]) add(new THREE.BoxGeometry(0.1, 0.72, 0.82), iron, x, 0.35, 0);
      const lid = new THREE.Group(); lid.name = 'lid'; lid.position.set(0, 0.7, -0.4); g.add(lid); // hinged at the back
      add(new THREE.BoxGeometry(1.12, 0.3, 0.82), wood, 0, 0.15, 0.41, lid);
      for (const x of [-0.4, 0.4]) add(new THREE.BoxGeometry(0.1, 0.32, 0.84), iron, x, 0.15, 0.41, lid);
      add(new THREE.BoxGeometry(0.2, 0.24, 0.06), gold, 0, 0.0, 0.83, lid); // latch
      const halo = new THREE.Sprite(glow); halo.scale.set(2.4, 2.4, 1); halo.position.y = 0.6; halo.name = 'glow'; g.add(halo);
      const sp = new THREE.Sprite(spark); sp.scale.set(0.7, 0.7, 1); sp.position.y = 1.4; sp.name = 'spark'; g.add(sp);
      return g;
    };
  })();
  /** Sign board: wood with dark scribbles, so it reads as "something to read". */
  const signMat = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d9a43a'; g.fillRect(0, 0, 128, 64);
    g.strokeStyle = '#4a3216'; g.lineWidth = 3; g.lineCap = 'round';
    for (let row = 0; row < 4; row++) {
      g.beginPath();
      const y = 12 + row * 13; let x = 12; g.moveTo(x, y);
      while (x < 112 - (row === 3 ? 40 : 0)) { x += 6; g.lineTo(x, y + (Math.sin(x * 0.9 + row) * 3)); }
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter;
    return new THREE.MeshLambertMaterial({ map: tex });
  })();
  const jBar = document.createElement('div'); jBar.className = 'jbar'; jBar.hidden = true;
  jBar.innerHTML = '<span class="lbl"></span><div class="track"><div class="fill"><i>🧍</i></div></div><span class="end">🏕️</span>';
  hudRoot.appendChild(jBar);
  const jBarFill = jBar.querySelector('.fill') as HTMLDivElement, jBarLbl = jBar.querySelector('.lbl') as HTMLSpanElement;
  const signEl = document.createElement('div'); signEl.className = 'jsign'; signEl.hidden = true; hudRoot.appendChild(signEl);
  let signHide = 0, jLastT = 0;

  const heroGZ = () => (journey ? player.root.position.z - 0.5 + journey.ws : 0);
  function journeyProgress(): number { const j = journey; return j ? THREE.MathUtils.clamp((heroGZ() - j.startZ) / j.L, 0, 1) : 0; }
  /** How far the typed letters have earned (global z), and the stop in front of the next obstacle. */
  const earned = (j: NonNullable<typeof journey>) => j.startZ + Math.min(j.L, (j.steps * j.L) / j.letters);
  const nextObst = (j: NonNullable<typeof journey>) => j.obst.find((o) => !o.done) ?? null;
  const nearChest = (): Chest | null => {
    const j = journey; if (!j || j.cur) return null;
    const hz = heroGZ();
    return j.chests.find((c) => !c.opened && c.group && c.gz - hz < 7 && c.gz - hz > -1.5) ?? null;
  };
  const journeyActive = (): TypingSession | null => {
    const j = journey; if (!j) return null;
    if (j.cur?.kind === 'mob') return j.cur.mob?.session ?? null;
    if (j.cur) return j.obSession;
    return j.chestOn ? j.chestOn.session : j.path;
  };

  // ---- The land: heights and trees are pure functions of global position, so streamed rows always line up. ----
  const tOf = (j: NonNullable<typeof journey>, gz: number) => THREE.MathUtils.clamp((gz - 64) / (j.GF - 64), 0, 1); // meadow → forest
  function colH(j: NonNullable<typeof journey>, x: number, gz: number): number {
    const seed = env.seed, hills = 8 + 2 * tOf(j, gz);
    const h = Math.floor(6 + (valueNoise(x / 16, gz / 16, seed) * 0.7 + valueNoise(x / 6, gz / 6, seed + 7) * 0.3) * hills); // same as the meadow's own ground
    const w = (gz - (j.GF - 20)) / 20; // last stretch: ease into the forest camp's ground
    if (w <= 0) return h;
    const s = w * w * (3 - 2 * w);
    return Math.round(h + (j.forest.heightAt(x, 0) - h) * s);
  }
  const treeOk = (j: NonNullable<typeof journey>, x: number, gz: number) => {
    const t = tOf(j, gz);
    return x >= 3 && x < world.sx - 3 && Math.abs(x - j.px) >= 5 && gz >= 66 && gz < j.GF - 2
      && hash3(x, 1, gz, env.seed) < 0.018 + (0.045 - 0.018) * t && colH(j, x, gz) > 7;
  };
  function isTree(j: NonNullable<typeof journey>, x: number, gz: number): boolean {
    if (!treeOk(j, x, gz)) return false;
    const gap = tOf(j, gz) < 0.5 ? 4 : 3, me = hash3(x, 1, gz, env.seed);
    for (let dx = -gap + 1; dx < gap; dx++) for (let dz = -gap + 1; dz < gap; dz++) {
      if ((dx || dz) && treeOk(j, x + dx, gz + dz) && hash3(x + dx, 1, gz + dz, env.seed) < me) return false; // a neighbour wins the spot
    }
    return true;
  }
  /** Fill local rows [z0, z1) of the window from the land (or the new camp's own rows at the end). */
  function genRows(z0: number, z1: number): void {
    const j = journey!;
    const sx = world.sx, sy = world.sy;
    for (let z = z0; z < z1; z++) {
      const gz = j.ws + z;
      if (gz >= j.GF) { for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) world.set(x, y, z, j.forest.get(x, y, gz - j.GF)); continue; }
      for (let x = 0; x < sx; x++) {
        const h = colH(j, x, gz);
        for (let y = 0; y < sy; y++) {
          let b = Block.Air;
          if (y < h) b = y > h - 3 ? Block.Dirt : Block.Stone;
          else if (y === h) b = Math.abs(x - j.px) <= 1 ? Block.Sand : h <= 7 ? Block.Sand : Block.Grass;
          world.set(x, y, z, b);
        }
        // Rocks beside the path.
        const t = tOf(j, gz);
        if (gz >= 64 && x >= 2 && x < sx - 2 && Math.abs(x - j.px) >= 4 && h > 7 && hash3(x, 5, gz, env.seed) < 0.012 + (0.004 - 0.012) * t) {
          const rh = 1 + Math.floor(hash3(x, 6, gz, env.seed) * 2);
          for (let i = 1; i <= rh; i++) world.set(x, h + i, z, Block.Stone);
        }
      }
    }
    // Trees: any whose trunk is within 2 rows can reach in here, so check a little past the edges.
    const inRows = (z: number) => z >= z0 && z < z1;
    for (let z = z0 - 2; z < z1 + 2; z++) {
      const gz = j.ws + z;
      for (let x = 3; x < sx - 3; x++) {
        if (!isTree(j, x, gz)) continue;
        const elder = hash3(x, 3, gz, env.seed) < tOf(j, gz);
        const [lo, hi] = elder ? [6, 8] : [5, 6];
        const th = lo + Math.floor(hash3(x, 2, gz, env.seed) * (hi - lo + 1));
        const log = elder ? Block.ElderLog : Block.Log, leaves = elder ? Block.ElderLeaves : Block.Leaves;
        const y0 = colH(j, x, gz) + 1, top = y0 + th - 1;
        for (let dy = -2; dy <= 1; dy++) {
          const r = dy >= 0 ? 1 : 2;
          for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
            if (!inRows(z + dz)) continue;
            if (Math.abs(dx) === r && Math.abs(dz) === r && hash3(x + dx, top + dy, gz + dz, 3) < 0.5) continue;
            if (world.get(x + dx, top + dy, z + dz) === Block.Air) world.set(x + dx, top + dy, z + dz, leaves);
          }
        }
        if (inRows(z)) for (let i = 0; i < th; i++) world.set(x, y0 + i, z, log);
      }
    }
    placeProps();
  }
  /** Put obstacles, chests and signs into rows that now exist. */
  function placeProps(): void {
    const j = journey!;
    const inWin = (gz: number) => gz - j.ws >= 0 && gz - j.ws < world.sz;
    for (const o of j.obst) {
      if (o.placed || o.kind === 'mob' || !inWin(o.gz)) continue;
      o.placed = true;
      const z = o.gz - j.ws;
      if (o.kind === 'log') for (let x = j.px - 3; x <= j.px + 3; x++) o.cells.push([x, world.heightAt(x, z) + 1, o.gz]);
      else for (let x = j.px - 1; x <= j.px + 1; x++) { const h = world.heightAt(x, z); o.cells.push([x, h + 1, o.gz], [x, h + 2, o.gz]); }
      for (const [x, y] of o.cells) world.set(x, y, z, o.kind === 'log' ? Block.Log : Block.Stone);
    }
    for (const c of j.chests) {
      if (c.group || !inWin(c.gz)) continue;
      const g = chestKit();
      g.position.set(c.x + 0.5, world.heightAt(c.x, c.gz - j.ws) + 1, c.gz - j.ws + 0.5);
      g.rotation.y = -Math.PI / 2 - 0.5; // front faces the path and the walker coming up it
      scene.add(g); c.group = g;
    }
    for (const s of j.signs) {
      if (s.mesh || !inWin(s.gz)) continue;
      const sg = new THREE.Group();
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.4, 0.15), chestMat.m); post.position.y = 0.7;
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.7, 0.1), [chestMat.lid, chestMat.lid, chestMat.lid, chestMat.lid, signMat, signMat]);
      board.position.y = 1.45;
      sg.add(post, board); // the board faces back up the path, toward the walker
      sg.position.set(s.x + 0.5, world.heightAt(s.x, s.gz - j.ws) + 1, s.gz - j.ws + 0.5);
      scene.add(sg); s.mesh = sg;
    }
  }
  /** Slide the world back d rows and stream new land in ahead. Everything moves with it, so nothing jumps. */
  function shiftWorld(d: number): void {
    const j = journey!;
    world.shiftZ(d);
    j.ws += d;
    genRows(world.sz - d, world.sz);
    player.shiftZ(d);
    camera.position.z -= d; env.controls.target.z -= d; jLook.z -= d;
    for (const c of j.chests) if (c.group) c.group.position.z -= d;
    for (const s of j.signs) if (s.mesh) s.mesh.position.z -= d;
    for (const m of mobs.mobs) { m.z -= d; m.group.position.z -= d; }
    if (j.campShown) { // the old camp is far behind now
      j.campShown = false;
      for (const n of npcs) n.root.visible = false;
      farm.setVisible(false); nursery.setVisible(false); fireGroup.visible = false;
    }
    env.rebuild(); env.grass.build(world); berries.build(world, () => false);
  }
  /** Clear trees and rocks off the path (meadow rows: changes are not saved; forest rows: saved as that camp's path). */
  function carvePath(w: VoxelWorld, px: number, z0: number, z1: number, save: boolean): void {
    const put = (x: number, y: number, z: number, b: Block) => (save ? w.edit(x, y, z, b) : w.set(x, y, z, b));
    for (const t of w.trees) {
      if (Math.abs(t.x - px) > 4 || t.z < z0 - 2 || t.z >= z1 + 2) continue;
      for (let y = t.base; y <= t.base + t.height + 1; y++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        if (isTreePart(w.get(t.x + dx, y, t.z + dz))) put(t.x + dx, y, t.z + dz, Block.Air);
      }
    }
    for (const r of w.rocks) {
      if (Math.abs(r.x - px) > 3 || r.z < z0 || r.z >= z1) continue;
      for (let i = 0; i < r.height; i++) if (w.get(r.x, r.base + i, r.z) === Block.Stone) put(r.x, r.base + i, r.z, Block.Air);
    }
    for (let z = z0; z < z1; z++) for (let x = px - 2; x <= px + 2; x++) {
      const h = w.heightAt(x, z);
      if (Math.abs(x - px) <= 1 && w.get(x, h, z) !== Block.Sand) put(x, h, z, Block.Sand);
      for (let y = h + 1; y < Math.min(w.sy, h + 6); y++) if (isTreePart(w.get(x, y, z))) put(x, y, z, Block.Air);
    }
  }

  /** Walk to the next area. Resolves when the new camp is reached. */
  function runJourney(to: AreaId): Promise<void> {
    return new Promise((resolve) => {
      areaEdits[area] = [...world.edits]; // keep this area's changes safe
      persist(true);
      // Every letter is half a square. The trip's length still fits your typing speed (about a day and a night).
      const want = Math.min(900, Math.max(140, (skill.wpm || 10) * 5 * 4.5 * 0.75)) * 0.5;
      const px = camp.x, startZ = camp.z + 5; // just outside the gate
      const GF = THREE.MathUtils.clamp(Math.round((want + 8) / 32) * 32, 96, 448); // where the new camp's land begins (a multiple of 32)
      const L = GF + camp.z - 3 - startZ;     // ends just short of the new campfire
      const letters = L * 2;
      const at = (p: number) => Math.round(startZ + p * L);
      // The new camp's land, with the path already worn into it (kept as that camp's own edits).
      const forest = new VoxelWorld(world.sx, world.sy, world.sz);
      forest.generate(env.seed + AREAS[to].seedOffset, AREAS[to].gen);
      forest.applyEdits(areaEdits[to] ?? []);
      carvePath(forest, px, 0, camp.z - 2, true);
      // Logs and rocks in the daylight part (more for stronger typists); creatures once it is fully night.
      const tier = skill.tier, nBlock = 3 * (1 + Math.floor(tier / 2)), nMob = 2 + Math.floor(tier / 2);
      const obst: Obstacle[] = [];
      for (let k = 0; k < nBlock; k++) obst.push({ gz: at(0.1 + (k + 0.5) * (0.5 / nBlock)), kind: Math.random() < 0.5 ? 'log' : 'rock', cells: [], placed: false, done: false });
      for (let k = 0; k < nMob; k++) obst.push({ gz: at(0.74 + (k + 0.5) * (0.2 / nMob)), kind: 'mob', cells: [], placed: true, done: false });
      obst.sort((a, b) => a.gz - b.gz);
      const facts = [...FACT_IDS].sort(() => Math.random() - 0.5).slice(0, 4);
      journey = {
        to, px, startZ, L, GF, ws: 0, letters, steps: 0, atStart: false, finishing: false, t0: Math.min(cycle.t, DAY_MS * 0.5), campShown: true,
        path: new TypingSession(jText()), obst, cur: null, obSession: null,
        chests: [0.14, 0.5, 0.86].map((p) => ({ gz: at(p), x: px + 3, word: jWords(), session: null as unknown as TypingSession, group: null, opened: false })),
        signs: [0.2, 0.4, 0.6, 0.8].map((p, k) => ({ gz: at(p), x: px - 3, id: facts[k], mesh: null, done: false })),
        chestOn: null, forest, done: resolve,
      };
      for (const c of journey.chests) c.session = new TypingSession(c.word);
      area = 'journey' as AreaId; // edits made on the path are never saved into a real area
      inJourney = true;
      mode = 'idle'; target = null; marker.visible = arrow.visible = false;
      hud.setNotes([]); hud.clearTask();
      carvePath(world, px, startZ, world.sz, false);
      placeProps();
      env.rebuild(); env.grass.build(world);
      // Walk out through the gate first (typing already counts).
      const route = grid.find(player.cell, [{ x: px, z: startZ }]);
      if (route) player.followPath(route, px + 0.5, startZ + 10);
      else player.teleport(px + 0.5, startZ + 0.5);
      hud.toast(`🧭 Journey to the ${AREAS[to].name}`, 3500, true);
    });
  }

  /** After each letter (and each frame): where the hero should be, and what blocks the way. */
  function journeyStep(): void {
    const j = journey!;
    const want = earned(j);
    const next = nextObst(j);
    const stopAt = next ? next.gz - 1.6 : Infinity;
    if (next && want >= stopAt && !j.cur) {
      j.cur = next;
      if (next.kind === 'mob') { spawnPathMob(next); if (next.mob) mobs.lock(next.mob); j.obSession = null; }
      else j.obSession = new TypingSession(jWords());
    }
    if (j.atStart) player.walkTo(j.px + 0.5, Math.min(want, stopAt) - j.ws + 0.5, j.px + 0.5, Math.min(want, stopAt) - j.ws + 12);
  }
  function spawnPathMob(o: Obstacle): void {
    if (o.mob) return;
    const j = journey!;
    const kind: MobKind = skill.tier >= 2 && Math.random() < 0.4 ? 'thornsprite' : 'gloomling';
    const m = mobs.spawn(kind, mobs.uniqueWord(() => mobWord(kind)), 1, { r: 30, angle: 0, hp: 1 });
    m.x = j.px + 1.8; m.z = o.gz - j.ws + 0.5; // beside the path, so the hero never hides it
    m.frozen = true; m.reach = 0; m.size = 2.4; m.hideLabel = true; // big, and its word goes in the main typing box
    m.group.scale.setScalar(m.size);
    o.mob = m;
  }

  async function finishJourney(): Promise<void> {
    const j = journey!;
    if (j.finishing) return;
    j.finishing = true;
    for (const c of j.chests) if (c.group) scene.remove(c.group);
    for (const s of j.signs) if (s.mesh) scene.remove(s.mesh);
    hud.setAlt(null); showEdgeArrow(null); signEl.classList.remove('on'); jBar.hidden = true;
    mobs.clearAll();
    const to = j.to;
    areaEdits[to] = [...j.forest.edits]; // the worn path stays part of the new camp
    journey = null; inJourney = false;
    fireGroup.visible = true;
    cycle.lightOverride = null;
    cycle.morning(); // a day and a night have passed
    await enterArea(to, false, true); // same land you are standing on: nothing visibly changes
    delete areaEdits.journey;
    for (const [k, n] of Object.entries(pendingStart)) { inv[k] = (inv[k] ?? 0) + n; delete pendingStart[k]; } // chest head start
    persist(true);
    j.done();
  }

  function openChest(c: Chest): void {
    const j = journey!;
    c.opened = true; j.chestOn = null;
    if (c.group) {
      (c.group.getObjectByName('lid') as THREE.Object3D).rotation.x = -1.9;
      for (const n of ['glow', 'spark']) { const o = c.group.getObjectByName(n); if (o) o.visible = false; }
      fx.burst(c.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 0xffd84a, 24);
    }
    if (Math.random() < 0.5) { starsEarned += 3; hud.toast('🎁 Treasure! +3 ⭐', 4000, true); }
    else { pendingStart.wood = (pendingStart.wood ?? 0) + 3; hud.toast('🎁 Treasure! 3 wood for your new camp', 4000, true); }
  }

  function journeyKey(e: KeyboardEvent): void {
    const j = journey!;
    if (e.key === 'Tab') {
      e.preventDefault();
      const c = nearChest();
      if (c || j.chestOn) { j.chestOn = j.chestOn ? null : c; lessons.add('chesttab'); showEdgeArrow(null); } // swap the two lines
      else hud.toast('Keep walking! Menus are back at camp.', 2000);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    e.preventDefault();
    keystrokes++;
    // A creature on the path: its word.
    if (j.cur?.kind === 'mob' && j.cur.mob) {
      if (!mobs.locked) mobs.lock(j.cur.mob);
      const { mob, result } = mobs.input(e.key);
      if (result === 'wrong') { hud.slip(); momentum = 0; }
      if (result === 'done' && mob) {
        finishWord(mob.session.stats(), mob.session.missedKeys);
        score(BASE.hit, mob.session.stats());
        player.swing(1);
        fx.burst(mob.group.position.clone().add(new THREE.Vector3(0, 1.2, 0)), 0x6a4f9a, 18);
        mobs.kill(mob); kills++;
        j.cur.done = true; j.cur = null;
        journeyStep(); // the way is clear
      } else if (result === 'correct') player.swing(0.4);
      return;
    }
    // A log or rock across the path.
    if (j.cur && j.obSession) {
      const r = j.obSession.input(e.key);
      if (r === 'wrong') { hud.slip(); momentum = 0; }
      else player.swing(r === 'done' ? 1 : 0.45);
      if (r === 'done') {
        finishWord(j.obSession.stats(), j.obSession.missedKeys);
        score(BASE.gather, j.obSession.stats());
        const z = j.cur.gz - j.ws;
        for (const [x, y] of j.cur.cells) world.set(x, y, z, Block.Air);
        fx.burst(new THREE.Vector3(j.px + 0.5, world.heightAt(j.px, z) + 1.5, z + 0.5), j.cur.kind === 'log' ? 0x6b4a2b : 0x8b9095, 20);
        env.rebuild();
        j.cur.done = true; j.cur = null; j.obSession = null;
        journeyStep();
      }
      return;
    }
    // The chest word (after Tab).
    if (j.chestOn) {
      const r = j.chestOn.session.input(e.key);
      if (r === 'wrong') { hud.slip(); return; }
      if (r === 'done') openChest(j.chestOn);
      return;
    }
    // The walking words: every correct letter is a step.
    const r = j.path.input(e.key);
    if (r === 'wrong') { hud.slip(); momentum = 0; slipStreak++; return; }
    if (r === 'ignored') return;
    slipStreak = 0;
    j.steps++;
    if (r === 'done') {
      finishWord(j.path.stats(), j.path.missedKeys);
      score(BASE.gather, j.path.stats());
      j.path = new TypingSession(jText());
    }
    journeyStep();
  }
  const pendingStart: Record<string, number> = {};

  const esc2 = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const altWords = (s: TypingSession) => `<span class="done">${esc2(s.target.slice(0, s.pos))}</span>${esc2(s.target.slice(s.pos))}`;

  function journeyFrame(t: number): void {
    const j = journey!;
    clock.tick(); // trip time counts as play time
    // Out through the gate first, then the typed steps take over.
    if (!j.atStart && player.arrived) { j.atStart = true; journeyStep(); }
    // Stream new land in ahead.
    if (player.root.position.z > 48 && j.ws < j.GF) shiftWorld(32);
    // Daylight by distance: it dims a little with every step; fully night for the last third.
    const p = journeyProgress();
    cycle.t = p < 0.65 ? j.t0 + (p / 0.65) * (DAY_MS * 0.98 - j.t0) : DAY_MS + ((p - 0.65) / 0.35) * NIGHT_MS * 0.98;
    const dim = Math.min(1, p / 0.65), dawn = THREE.MathUtils.clamp((p - 0.95) / 0.05, 0, 1);
    cycle.lightOverride = p < 0.65 ? 1 - dim * dim * (3 - 2 * dim) * 0.999 : dawn * 0.6; // every step a bit dimmer; first light as you reach camp
    cycle.apply({ scene, sun, hemi, fire });
    // Creatures come into view ahead once it is night.
    const hz = heroGZ();
    if (p >= 0.66) for (const o of j.obst) if (o.kind === 'mob' && !o.done && !o.mob && o.gz - hz < 22 && o.gz - j.ws < world.sz - 1) spawnPathMob(o);
    mobs.hidePointers = true;
    const now = performance.now(), jdt = Math.min(0.1, (now - (jLastT || now)) / 1000); jLastT = now;
    for (const m of mobs.mobs) m.faceTo = { x: player.root.position.x, z: player.root.position.z }; // always looking at you
    mobs.update(jdt, t, camera, 0); // real time, so a defeated creature finishes shrinking away
    // Fact signs: pop up at the side of the screen as you pass.
    for (const s of j.signs) if (!s.done && s.mesh && hz >= s.gz - 1) {
      s.done = true;
      signEl.innerHTML = `🪧 ${esc2(VOICE_LINES[s.id as keyof typeof VOICE_LINES])}`;
      signEl.hidden = false; void signEl.offsetWidth; signEl.classList.add('on');
      say(s.id);
      signHide = performance.now() + 7000;
    }
    if (signHide && performance.now() > signHide) { signHide = 0; signEl.classList.remove('on'); }
    // Chests: the word shows under the walking words; Tab swaps them. First time: arrow to the chest + pulsing Tab.
    for (const ch of j.chests) if (ch.group && !ch.opened) { const sp = ch.group.getObjectByName('spark'); if (sp) sp.position.y = 1.4 + Math.sin(t / 300) * 0.12; }
    const c = nearChest();
    if (j.chestOn && j.chestOn !== c) j.chestOn = null;
    const first = !!c && !lessons.has('chesttab');
    showEdgeArrow(first && c?.group ? c.group.position.clone().setY(c.group.position.y + 0.5) : null);
    if (j.cur?.kind === 'mob') {
      const s = j.cur.mob?.session;
      hud.showSession(s ?? new TypingSession(''), '👾 Type the creature’s word!', false, false, false, '🧭 Night');
      hud.setAlt(null);
    } else if (j.cur) {
      hud.showSession(j.obSession ?? new TypingSession(''), j.cur.kind === 'log' ? '🪓 Chop the fallen log!' : '⛏️ Break the rock!', false, false, false, '🧭 Blocked!');
      hud.setAlt(null);
    } else if (c && j.chestOn) {
      hud.showSession(c.session, '🎁 Type to open the chest!', false, false, false, '🎁 Treasure');
      hud.setAlt(`<span class="tabkey">Tab</span> 🧭 ${altWords(j.path)}`, 'walk');
    } else {
      hud.showSession(j.path, '🧭 Type to walk', skill.tier <= 1 && !c, false, false, '🧭 Journey');
      hud.setAlt(c ? `<span class="tabkey">Tab</span> 🎁 ${altWords(c.session)}` : null, first ? 'hl' : '');
    }
    hud.setQuest(`🧭 To the ${AREAS[j.to].name} <b>${Math.round(p * 100)}%</b>`);
    jBar.hidden = false; jBarFill.style.width = `${(p * 100).toFixed(1)}%`; jBarLbl.textContent = `${AREAS.meadow.icon} → ${AREAS[j.to].icon} ${AREAS[j.to].name}`;
    hud.setDay(`🧭 <b>Journey</b> · ${p >= 0.65 ? '🌙 Night' : '☀️ Day'}`);
    // Arrived: the new camp is right here.
    if (!j.cur && j.atStart && earned(j) >= j.startZ + j.L && !nextObst(j) && player.arrived) void finishJourney();
  }

  /** Journey camera: behind the hero, looking down the path (Follow style). */
  const jCamPos = new THREE.Vector3(), jLook = new THREE.Vector3();
  function journeyCam(fdt: number): void {
    const h = player.root.position;
    jCamPos.set(h.x + 1.2, h.y + 3.6, h.z - 6.5);
    jLook.set(h.x, h.y + 1.2, h.z + 5);
    camera.position.lerp(jCamPos, Math.min(1, fdt * 3));
    env.controls.target.lerp(jLook, Math.min(1, fdt * 3));
    camera.lookAt(env.controls.target);
  }

  let lastHud = 0;
  let lastFrame = performance.now();
  const capsEl = document.createElement('div');
  capsEl.className = 'capswarn';
  capsEl.innerHTML = '<span class="keycap huge">⇪ CAPS</span>Caps Lock is on!<small>Press Caps Lock to turn it off and keep playing.</small>';
  capsEl.hidden = true;
  hudRoot.appendChild(capsEl);
  let capsOn = false;
  const capsCheck = (e: KeyboardEvent) => {
    const on = !!e.getModifierState?.('CapsLock');
    if (on !== capsOn) {
      capsOn = on;
      capsEl.hidden = !on;
      frozen += on ? 1 : -1;
      syncClock();
    }
    if (capsOn && e.type === 'keydown' && e.key !== 'CapsLock') { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  window.addEventListener('keydown', capsCheck, true);
  window.addEventListener('keyup', capsCheck, true);
  // Any key or click (even ones a menu swallows) resets the idle timer. Registered first, so it always runs.
  window.addEventListener('keydown', () => { idleMs = 0; }, true);
  window.addEventListener('pointerdown', () => { idleMs = 0; }, true);
  let lastArrived = true;
  const seeV = new THREE.Vector3(), seeV2 = new THREE.Vector3();
  env.onFrame = (t) => {
    const fdt = Math.min(0.1, (t - lastFrame) / 1000) * (TEST?.timeScale ?? 1);
    lastFrame = t;
    {
      // Update the see-through hole around the character.
      const head = seeV.copy(player.root.position); head.y += 1;
      const depth = -head.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const pr = env.renderer.getPixelRatio();
      const W = window.innerWidth * pr, H = window.innerHeight * pr;
      const feet = seeV2.copy(player.root.position).project(camera);
      head.project(camera);
      const sx = (head.x * 0.5 + 0.5) * W, sy = (head.y * 0.5 + 0.5) * H;
      const heightPx = Math.abs(head.y - feet.y) * 0.5 * H;
      const onScreen = head.z < 1 && depth > 0;
      env.seeThrough.uCenter.value.set(sx, sy);
      env.seeThrough.uRadius.value = onScreen ? Math.max(40 * pr, heightPx * 1.6) : 0;
      env.seeThrough.uDepth.value = depth;
    }
    for (const w of [...waiters]) if (w.test()) { waiters.splice(waiters.indexOf(w), 1); w.resolve(); }
    if (!still() && !menuOpen && frozen === 0) idleMs += fdt * 1000;
    // Characters keep walking during dialogs; the pause menu and a pausing action menu stop them.
    if (!paused && !menuFreeze) {
      for (const n of npcs) n.update(fdt);
      player.update(fdt);
      if (player.arrived !== lastArrived) { lastArrived = player.arrived; render(); }
    }
    fx.update(fdt); // effects keep playing even while paused
    farmTimers();
    placeEdgeArrow();
    fireflies.update(t, cycle.daylight);
    farm.animate(t);
    if (journey) journeyCam(fdt);
    else if (settings.camMode !== 'follow') stillCamStep(fdt);
    else {
      // Third person. The camera only turns when the character walks somewhere (not when it just turns to face
      // something or shuffles a step), always the short way round, gently — less motion, less dizziness.
      const tight = settings.camTightness;
      const tr = player.travel;
      if (tr.remaining > 2.5) camYawGoal = tr.heading;
      else if (settings.cameraFollow && fighting() && mobs.locked) {
        // Turn toward the creature you're fighting (camera behind you, looking at it).
        camYawGoal = Math.atan2(mobs.locked.x + 0.5 - player.root.position.x, mobs.locked.z + 0.5 - player.root.position.z);
      } else if (tr.remaining < 0.1) camYawGoal = camYaw; // stopped: the camera stops turning too
      let dYaw = camYawGoal - camYaw;
      dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
      if (Math.abs(dYaw) > 0.02) camYaw += dYaw * Math.min(1, fdt * (0.3 + tight * 0.2));
      followGoal.copy(player.root.position).y += 1.5;
      // Line of sight: decide once (every 0.25 s), with hysteresis, instead of bobbing in and out every frame.
      losTimer -= fdt;
      if (losTimer <= 0) { losTimer = 0.25; updateAutoZoom(camYaw); }
      viewDist += ((autoDist ?? camDist) - viewDist) * Math.min(1, fdt * 2);
      followStep.set(-Math.sin(camYaw) * viewDist * Math.cos(CAM_PITCH), Math.sin(CAM_PITCH) * viewDist, -Math.cos(camYaw) * viewDist * Math.cos(CAM_PITCH)).add(followGoal);
      camera.position.lerp(followStep, Math.min(1, fdt * (1 + tight * 0.5)));
      env.controls.target.copy(followGoal);
      camera.lookAt(followGoal);
    }
    if (journey) { journeyFrame(t); return; } // the trip runs its own day, night and typing
    const activeMs = clock.tick() * (TEST?.timeScale ?? 1);
    const wasNight = cycle.isNight;
    if (tut) {
      // Tutorial: time of day is scripted; creatures move on real frame time, never fail.
      if (!still()) {
        if (tutNoFail) for (const m of mobs.alive) if (!m.held) m.frozen = !m.noTarget && mobs.distTo(m) < 6;
        hp = Math.max(1, hp - mobs.update(fdt, t, camera, 1));
      } else mobs.update(0, t, camera, 0);
    } else if (activeMs > 0) {
      const hIdx = quests.list.findIndex((q) => q.id === 'harvest');
      const holdRipe = cycle.day < 3 // nothing ripens before the 2nd night is over
        || (guidesOn && hIdx >= quests.idx && !(quests.current?.id === 'harvest' && quests.ready()));
      farm.grow(activeMs, holdRipe);
      for (const sp of area === 'meadow' ? nursery.grow(activeMs) : []) { // saplings live at camp
        const t = world.trees.find((q) => q.x === sp.x && q.z === sp.z);
        if (t) { world.regrow(t); env.rebuild(); goalKey = ''; }
      }
      fuel = Math.max(0, fuel - (activeMs * FUEL_MAX) / DAY_MS);
      fireTick();
      if (cycle.advance(activeMs)) startNight();
      if (!cycle.isNight && cycle.phaseLeftS <= 30 && warned30 !== cycle.day) {
        warned30 = cycle.day;
        if (!lessons.has('nightwarn')) { lessons.add('nightwarn'); announce('Wren', '🌙 Only 30 seconds until nightfall! Get back to camp soon.'); }
        else hud.centerNote('🌙 30 seconds until nightfall!', 3500);
        if (fuel <= 0.5) npcSay('The fire is out! Add wood to the fire before dark (Camp → Add wood).');
        if (area === 'forest' && !lessons.has('zigzag')) { lessons.add('zigzag'); npcSay('Watch out for Thornsprites tonight: they zigzag!'); }
      }
      if (wasNight && !cycle.isNight) { if (!nightOver) endNight(); nightOver = false; }
      const dt = activeMs / 1000;
      if (cycle.isNight) {
        spawnTimer -= dt;
        if (toSpawn.length && !mobs.alive.length) spawnTimer = Math.min(spawnTimer, 1.5); // no idle waiting
        if (toSpawn.length && spawnTimer <= 0) { spawnGroup(); spawnTimer = spawnGap; }
        // Everything defeated: dawn arrives early instead of waiting out the night.
        if (!toSpawn.length && !mobs.alive.length && !nightOver) {
          // Last creature down: the sun rises and you can pick a day action right away.
          endNight();
          nightOver = true;
          cycle.t = Math.max(cycle.t, CYCLE_MS - 10_000);
          notice = '☀️ The sun is rising! Pick something to do.';
        }
        hp -= mobs.update(dt, t, camera, 1 - momentum * 0.1);
        if (hp <= 0) knockedOut();
      } else {
        hp = Math.min(MAX_HP, hp + dt / 3);
      }
    } else {
      mobs.update(0, t, camera, 0); // keep labels placed while idle/paused
    }
    cycle.apply({ scene, sun, hemi, fire });
    { const k = fireOut() ? 0.06 : fuel <= 0 ? 0.3 : 0.35 + 0.65 * Math.min(1, fuel / 4); fire.intensity *= k; flame.scale.setScalar(Math.max(0.15, k)); }
    mobs.hidePointers = fireOut();
    if (t - lastHud > 500) {
      lastHud = t;
      hintCoach();
      if (!tut && area === 'meadow' && !lessons.has('upgradetip') && builtCount(world, plan) >= plan.length && nextUpgradeCell(world, plan)
        && plan.every((c) => world.get(c.x, world.heightAt(c.x, c.z) + 1, c.z) !== Block.Brick)) {
        lessons.add('upgradetip');
        announce('Brannoc', 'The wall is done! You can make it stronger: Build → Upgrade to Stone.');
      }
      farm.showEmpty(inv.seeds > 0 && area === 'meadow' && !cycle.isNight);
      // A crop needs attention while the farm prompt is idle: offer the new task.
      if (!fighting() && session.target === '' && !blockedFor(mode)) newSession(); // action became possible
      // Roasting at full health is pointless: drop back to the fire (or the fight at night).
      if (!fighting() && mode === 'craft' && RECIPES[recipeIdx].heal && hp >= MAX_HP && !tut) {
        if (nightActive()) nightCraft = false; else mode = 'idle';
        notice = 'Your health is full.';
        newSession();
      }
      if (!tut) questTick();
      render(); if (cycle.isNight) placePlayer(); }
    flame.scale.y = 1 + Math.sin(t / 90) * 0.15 + Math.sin(t / 37) * 0.08;
    const pulse = 0.5 + 0.5 * Math.sin(t / 220);
    glowMat.opacity = 0.3 + pulse * 0.35;
    arrow.position.y = arrowBaseY + pulse * 0.6;
    arrow.rotation.y = t / 600;
  };
}

boot();
