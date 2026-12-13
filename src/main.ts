// Phase 2: start menu over a live world, save/resume, chop/mine/craft by day, typed combat by night.
import * as THREE from 'three';
import { VoxelWorld, Block, type Tree } from './world/voxel';
import { createScene } from './world/scene';
import { TypingSession, type SessionStats } from './typing/engine';
import { SkillModel, TIERS, type TierId } from './typing/adaptive';
import { promptFor, type Activity } from './typing/content';
import { Hud } from './ui/hud';
import { showStartMenu } from './ui/menu';
import { DIFFICULTIES, loadSave, writeSave, type Difficulty, type SaveData } from './game/save';
import { ActiveClock } from './game/clock';
import { RECIPES, canCraft } from './game/recipes';
import { DayNight, NIGHT_MS } from './game/daynight';
import { MobManager, type MobKind } from './game/mobs';
import { loadSettings, saveSettings } from './game/settings';
import { createAtlas } from './world/textures';
import { createWater, GrassField, Fireflies } from './world/decor';
import { Player, Particles } from './game/player';
import { runPlacement } from './ui/placement';
import { currentUser, loadCloudSave, pushCloudSave, submitRun } from './net/account';
import { showAccount } from './ui/account';
import { showLeaderboard } from './ui/leaderboard';
import { BASE, DIFF_MULT, points as taskPoints, stars as taskStars } from './game/scoring';

type Mode = 'chop' | 'mine' | 'craft';
const MODES: Mode[] = ['chop', 'mine', 'craft'];
const MODE_LABEL: Record<Mode, string> = { chop: 'Chop', mine: 'Mine', craft: 'Craft' };
const ACTIVITY: Record<Mode, Activity> = { chop: 'gather', mine: 'gather', craft: 'craft' };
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
  const mesh = new THREE.Mesh(world.buildGeometry(), new THREE.MeshLambertMaterial({ map: createAtlas(), vertexColors: true }));
  mesh.castShadow = mesh.receiveShadow = true;
  parts.scene.add(mesh);
  createWater(parts.scene, world);
  const grass = new GrassField(parts.scene);
  grass.build(world);
  const env = {
    ...parts, world, mesh, seed,
    onFrame: (_t: number) => {},
    rebuild() { mesh.geometry.dispose(); mesh.geometry = world.buildGeometry(); },
    reset(s: number) { env.seed = s; world.generate(s); env.rebuild(); grass.build(world); },
  };
  parts.renderer.setAnimationLoop((t) => {
    env.onFrame(t);
    grass.update(t);
    parts.controls.update();
    parts.renderer.render(parts.scene, parts.camera);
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
  if (choice.kind === 'continue' && existing) startGame(env, existing.difficulty, !!existing.lettersOnly, existing);
  else if (choice.kind === 'new') startGame(env, choice.difficulty, choice.lettersOnly, null);
  else if (choice.kind === 'placement') {
    const r = await runPlacement(hudRoot, choice.lettersOnly ? 3 : 5);
    startGame(env, r.difficulty, choice.lettersOnly, null, r.tier,
      `Placement: ${TIERS[r.tier].name} · ${r.wpm.toFixed(0)} WPM · ${(r.accuracy * 100).toFixed(0)}% accuracy`);
  }
}

function startGame(env: Env, difficulty: Difficulty, lettersOnly: boolean, save: SaveData | null, placedTier?: TierId, intro = ''): void {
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

  /** Position the character for the current activity. */
  function placePlayer(): void {
    if (cycle.isNight || mode === 'craft' || !target) {
      const m = cycle.isNight ? mobs.locked : null;
      player.moveTo(camp.x + 2.2, camp.z + 1.2, m ? m.x + 0.5 : camp.x + 0.5, m ? m.z + 0.5 : camp.z + 0.5);
    } else {
      // Stand on the side of the target that faces camp.
      const dx = camp.x - target.x, dz = camp.z - target.z;
      const sx = Math.abs(dx) >= Math.abs(dz) ? Math.sign(dx) || 1 : 0;
      const sz = sx === 0 ? Math.sign(dz) || 1 : 0;
      player.moveTo(target.x + 0.5 + sx * 1.1, target.z + 0.5 + sz * 1.1, target.x + 0.5, target.z + 0.5);
    }
    player.setTool(cycle.isNight ? (tools.has('sword') ? 'blade' : 'none') : mode === 'mine' ? 'pick' : 'none');
  }

  const hud = new Hud(hudRoot);
  const labels = document.createElement('div');
  hudRoot.appendChild(labels);
  const mobs = new MobManager(scene, world, labels, camp);
  const settings = loadSettings();
  mobs.autoTarget = settings.autoTarget;

  const maxTier: TierId = lettersOnly ? 3 : 5;
  const startTier = Math.min(placedTier ?? DIFFICULTIES.find((d) => d.id === difficulty)!.startTier, maxTier) as TierId;
  const skill = save ? SkillModel.fromJSON(save.skill) : new SkillModel(startTier);
  skill.maxTier = maxTier;
  if (skill.tier > maxTier) skill.tier = maxTier;
  const inv: Record<string, number> = { wood: 0, stone: 0, torch: 0, ...(save?.inventory ?? {}) };
  const tools = new Set<string>(save?.tools ?? []);
  const clock = new ActiveClock(save?.activeMs ?? 0);
  const cycle = new DayNight(save?.dayT ?? 0, save?.day ?? 1);
  let hp = save?.hp ?? MAX_HP;
  let momentum = 0; // error-free word streak, capped at 5
  let kills = 0;
  const runId = save?.runId ?? crypto.randomUUID();
  let keystrokes = save?.keystrokes ?? 0;
  let lastCloud = 0;
  let totalPoints = save?.points ?? 0;
  let starsEarned = save?.starsEarned ?? 0;
  let tasks = save?.tasks ?? 0;

  /** Score one finished task: stars popup + points. */
  function score(base: number, st: SessionStats): void {
    const target = TIERS[skill.tier].targetWpm;
    const s = taskStars(st, target);
    const p = taskPoints(base, st, target, difficulty, skill.assist);
    starsEarned += s; tasks++; totalPoints += p;
    hud.pop(`${'★'.repeat(s)}${'☆'.repeat(3 - s)}`, `+${p}`);
  }

  let mode: Mode = 'chop';
  let recipeIdx = 0;
  let target: Tree | null = null;
  let session = new TypingSession('');
  let notice = intro;
  let paused = false;

  // Night spawning state.
  let toSpawn: MobKind[] = [];
  let spawnTimer = 0;
  let spawnGap = 0;

  const blockFor = (m: Mode) => (m === 'mine' ? Block.Stone : Block.Log);
  const nodesFor = (m: Mode) => (m === 'mine' ? world.rocks : world.trees);
  const combatWord = () => promptFor('combat', skill.tier, skill.weakKeys());

  function topOf(t: Tree, b: Block): number {
    for (let y = t.base + t.height; y >= t.base; y--) if (world.get(t.x, y, t.z) === b) return y;
    return -1;
  }

  function nearest(m: Mode): Tree | null {
    const b = blockFor(m);
    const d = (t: Tree) => (t.x - camera.position.x) ** 2 + (t.z - camera.position.z) ** 2;
    return nodesFor(m).filter((t) => topOf(t, b) >= 0).sort((a, c) => d(a) - d(c))[0] ?? null;
  }

  function persist(force = false): void {
    const data: SaveData = {
      version: 1, runId, keystrokes, seed: env.seed, difficulty, lettersOnly, edits: [...world.edits], inventory: inv, tools: [...tools],
      activeMs: clock.activeMs, points: totalPoints, starsEarned, tasks, skill: skill.toJSON(), savedAt: Date.now(), day: cycle.day, dayT: cycle.t, hp,
    };
    writeSave(data);
    // Online: push the save and report the run at most once a minute (or when pausing/leaving).
    if (signedIn && (force || performance.now() - lastCloud > 60_000)) {
      lastCloud = performance.now();
      pushCloudSave(data).catch(() => {});
      submitRun({ runId, difficulty, lettersOnly, points: totalPoints, activeMs: clock.activeMs, tasks, stars: starsEarned, keystrokes }).catch(() => {});
    }
  }

  function blocked(): string | null {
    if (cycle.isNight) return null;
    if (mode === 'mine' && !tools.has('pickaxe')) return 'You need a Timber Pick to mine stone. Craft one (3 wood).';
    if (mode === 'craft' && !canCraft(RECIPES[recipeIdx], inv, tools)) return 'Not enough materials for this recipe. Use ↑ ↓ to choose another.';
    if (mode !== 'craft' && !nearest(mode)) return mode === 'chop' ? 'No trees left.' : 'No rocks left.';
    return null;
  }

  function newSession(): void {
    if (cycle.isNight) {
      session = new TypingSession('');
      marker.visible = arrow.visible = false;
      placePlayer();
      render();
      return;
    }
    target = mode === 'craft' ? null
      : target && nodesFor(mode).includes(target) && topOf(target, blockFor(mode)) >= 0 ? target : nearest(mode);
    session = blocked() ? new TypingSession('') : new TypingSession(promptFor(ACTIVITY[mode], skill.tier, skill.weakKeys(), session.target));
    if (target) {
      marker.position.set(target.x + 0.5, topOf(target, blockFor(mode)) + 0.5, target.z + 0.5);
      arrowBaseY = target.base + target.height + (mode === 'chop' ? 2.5 : 1.5);
      arrow.position.set(target.x + 0.5, arrowBaseY, target.z + 0.5);
    }
    marker.visible = arrow.visible = !!target && !blocked();
    placePlayer();
    render();
  }

  function finishWord(stats: SessionStats, missed: Map<string, number>): void {
    skill.record(stats, missed, true);
    momentum = missed.size === 0 ? Math.min(5, momentum + 1) : 0;
  }

  function complete(): void {
    if (mode === 'craft') {
      const r = RECIPES[recipeIdx];
      for (const [k, n] of Object.entries(r.cost)) inv[k] -= n;
      for (const [k, n] of Object.entries(r.gives)) inv[k] = (inv[k] ?? 0) + n;
      if (r.tool) tools.add(r.id);
      notice = `Crafted ${r.name}!`;
    } else if (target) {
      const ty = topOf(target, blockFor(mode));
      fx.burst(new THREE.Vector3(target.x + 0.5, ty + 0.5, target.z + 0.5), mode === 'chop' ? 0x6b4a2b : 0x8b9095, 12);
      world.edit(target.x, ty, target.z, Block.Air);
      inv[mode === 'chop' ? 'wood' : 'stone'] += momentum >= 3 ? 2 : 1; // momentum bonus
      if (mode === 'chop' && topOf(target, Block.Log) < 0) {
        const top = target.base + target.height - 1;
        fx.burst(new THREE.Vector3(target.x + 0.5, top + 0.5, target.z + 0.5), 0x4b8f3f, 24);
        for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
          if (world.get(target.x + dx, top + dy, target.z + dz) === Block.Leaves) world.edit(target.x + dx, top + dy, target.z + dz, Block.Air);
        }
      }
      env.rebuild();
      notice = '';
    }
    persist();
  }

  function startNight(): void {
    const n = Math.min(15, 3 + 2 * (cycle.day - 1));
    const brambles = Math.max(1, Math.floor(n / 3));
    toSpawn = Array.from({ length: n }, (_, i) => (i < brambles ? 'bramblback' : 'gloomling') as MobKind)
      .sort(() => Math.random() - 0.5);
    spawnGap = (NIGHT_MS * 0.65) / n / 1000;
    spawnTimer = 2;
    notice = '';
    newSession();
  }

  function endNight(): void {
    mobs.clearAll();
    toSpawn = [];
    notice = cycle.day > 1 ? `Day ${cycle.day} — you survived the night!` : '';
    newSession();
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
    if (cycle.isNight) {
      if (mobs.locked) return 'Finish the word to strike!';
      return mobs.alive.length ? 'Night! Type a word above a creature to attack it.' : 'Night falls... creatures are coming. Watch the edges.';
    }
    const why = blocked();
    if (why) return why;
    if (notice) return notice;
    if (mode === 'craft') return `Type to craft: ${RECIPES[recipeIdx].name}`;
    return mode === 'chop' ? 'Type to chop the marked log' : 'Type to mine the marked stone';
  }

  function render(): void {
    const shown = cycle.isNight ? (mobs.locked?.session ?? session) : session;
    hud.showSession(shown, label(), skill.tier <= 1);
    const modes = MODES.map((m) => `<span class="${m === mode ? 'on' : ''}">${MODE_LABEL[m]}</span>`).join(' ');
    hud.setStats([
      `${DIFFICULTIES.find((d) => d.id === difficulty)!.label}${lettersOnly ? ' · <span class="badge">Letters &amp; Punctuation</span>' : ''}`,
      `<b>Day ${cycle.day}</b> · ${cycle.isNight ? '🌙 Night' : '☀ Day'} <span class="phase">${cycle.phaseLeftS}s</span>`,
      `HP <span class="hpbar"><i style="width:${(hp / MAX_HP) * 100}%"></i></span> ${Math.ceil(hp)}`,
      `Momentum ${'◆'.repeat(momentum)}${'◇'.repeat(5 - momentum)}`,
      cycle.isNight ? `Creatures defeated: ${kills}` : `<span class="modes">${modes}</span> <small>[Tab]</small>`,
      `Points ${totalPoints} · Stars ${tasks ? (starsEarned / tasks).toFixed(1) : '—'} avg`,
      `Wood ${inv.wood} · Stone ${inv.stone} · Torches ${inv.torch}`,
      `Tools: ${[...tools].map((t) => RECIPES.find((r) => r.id === t)?.name).join(', ') || 'none'}`,
      `Level: ${TIERS[skill.tier].name} · WPM ${skill.wpm.toFixed(0)} · Acc ${(skill.accuracy * 100).toFixed(0)}%`,
      `Practice keys: ${skill.weakKeys().join(' ').toUpperCase().replace(/[<>&]/g, '') || '—'}`,
      `Play time: <span class="clock">${clock.format()}</span> <small>[Esc] pause</small>`,
    ]);
    hud.setPanel(cycle.isNight || mode !== 'craft' ? null : RECIPES.map((r, i) => {
      const cost = Object.entries(r.cost).map(([k, n]) => `${n} ${k}`).join(', ');
      const owned = r.tool && tools.has(r.id);
      const cls = i === recipeIdx ? 'sel' : canCraft(r, inv, tools) ? '' : 'off';
      return `<div class="${cls}">${i === recipeIdx ? '▶ ' : '&nbsp;&nbsp;'}${r.name} — ${owned ? 'owned' : cost}</div>`;
    }).join('') + '<small>↑ ↓ choose · type the phrase to craft</small>');
  }

  const pauseEl = document.createElement('div');
  pauseEl.className = 'paused';
  pauseEl.innerHTML = `
    <div class="pausebox">
      <h2>Paused</h2>
      <label><input type="checkbox" data-k="autoTarget"> Auto-target nearest creature
        <small>Locks onto the closest creature between words. Never switches mid-word.</small></label>
      <label><input type="checkbox" data-k="followPlayer"> Follow character
        <small>Third-person view behind your character. Scroll to zoom. Also on the 🎥 button.</small></label>
      <label><input type="checkbox" data-k="cameraFollow"> Camera follows target
        <small>Gently turns the view toward the creature you are fighting.</small></label>
      <div class="pauselinks"><button data-p="acct">${signedIn ? 'Account' : 'Log in / Create account'}</button><button data-p="boards">Leaderboards</button></div>
      <p><small>Press Esc to resume</small></p>
    </div>`;
  pauseEl.querySelectorAll<HTMLInputElement>('input[data-k]').forEach((cb) => {
    const k = cb.dataset.k as 'autoTarget' | 'cameraFollow' | 'followPlayer';
    cb.checked = settings[k];
    cb.addEventListener('change', () => {
      settings[k] = cb.checked;
      mobs.autoTarget = settings.autoTarget;
      saveSettings(settings);
      syncCamBtn();
      applyFollowMode();
      cb.blur();
    });
  });
  pauseEl.hidden = true;
  pauseEl.querySelector('[data-p=acct]')!.addEventListener('click', () => showAccount(hudRoot, () => { persist(true); location.reload(); }));
  pauseEl.querySelector('[data-p=boards]')!.addEventListener('click', () => showLeaderboard(hudRoot, difficulty));

  // 3rd-person follow toggle button (also in the pause settings).
  const camBtn = document.createElement('button');
  camBtn.className = 'cambtn';
  hudRoot.appendChild(camBtn);
  function syncCamBtn(): void {
    camBtn.textContent = `🎥 Follow: ${settings.followPlayer ? 'On' : 'Off'}`;
    camBtn.classList.toggle('on', settings.followPlayer);
    const cb = pauseEl.querySelector<HTMLInputElement>('input[data-k="followPlayer"]');
    if (cb) cb.checked = settings.followPlayer;
  }
  camBtn.addEventListener('click', () => {
    settings.followPlayer = !settings.followPlayer;
    saveSettings(settings);
    syncCamBtn();
    applyFollowMode();
    camBtn.blur();
  });
  syncCamBtn();
  const followGoal = new THREE.Vector3();
  const followStep = new THREE.Vector3();
  const CAM_PITCH = 0.42; // ~24° above the shoulder
  let camDist = 8;
  function applyFollowMode(): void {
    env.controls.enabled = !settings.followPlayer; // orbit controls off while in 3rd person
    if (settings.followPlayer) {
      const head = player.root.position.clone().add(new THREE.Vector3(0, 1.5, 0));
      camDist = THREE.MathUtils.clamp(camera.position.distanceTo(head), 3, 30); // keep current zoom
    }
  }
  canvas.addEventListener('wheel', (e) => {
    if (!settings.followPlayer) return;
    e.preventDefault();
    camDist = THREE.MathUtils.clamp(camDist * (e.deltaY > 0 ? 1.1 : 0.9), 3, 30);
  }, { passive: false });
  applyFollowMode();
  hudRoot.appendChild(pauseEl);

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('.modal')) return; // typing in a dialog
    clock.input();
    if (e.key === 'Escape') {
      paused = !paused;
      clock.paused = paused;
      pauseEl.hidden = !paused;
      if (paused) persist(true);
      return;
    }
    if (paused) return;
    if (import.meta.env.DEV && e.key === 'F2') { // dev only: jump to dusk
      e.preventDefault();
      cycle.t = Math.max(cycle.t, 180_000 - 16_000);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (cycle.isNight) return;
      mode = MODES[(MODES.indexOf(mode) + (e.shiftKey ? MODES.length - 1 : 1)) % MODES.length];
      notice = '';
      newSession();
      return;
    }
    if (mode === 'craft' && !cycle.isNight && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      recipeIdx = (recipeIdx + (e.key === 'ArrowUp' ? RECIPES.length - 1 : 1)) % RECIPES.length;
      notice = '';
      newSession();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    e.preventDefault();
    keystrokes++;

    if (cycle.isNight) {
      const { mob, result } = mobs.input(e.key);
      if (result === 'wrong') { hud.slip(); momentum = 0; }
      if (result === 'done' && mob) {
        const st = mob.session.stats();
        finishWord(st, mob.session.missedKeys);
        const speed = Math.min(1.5, Math.max(0.5, st.netWpm / TIERS[skill.tier].targetWpm));
        const dmg = (tools.has('sword') ? 2 : 1) * st.accuracy ** 2 * speed * (1 + momentum * 0.1);
        fx.burst(mob.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), mob.kind === 'gloomling' ? 0x6a4f9a : 0x6b7a3c, 10);
        player.swing(1);
        score(BASE.hit, st);
        if (mobs.hit(mob, dmg, combatWord)) { kills++; totalPoints += Math.round(BASE[mob.kind] * DIFF_MULT[difficulty] * (skill.assist ? 0.75 : 1)); }
      } else if (result === 'correct') player.swing(0.4);
      placePlayer();
      render();
      return;
    }

    const r = session.input(e.key);
    if (r === 'wrong') { hud.slip(); momentum = 0; }
    if (r === 'correct') player.swing(0.45);
    if (r === 'done') {
      player.swing(1);
      score(mode === 'craft' ? BASE.craft : BASE.gather, session.stats());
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
  cycle.apply({ scene, sun, hemi, fire });

  // Swing the orbit camera so the target sits in front of it (shortest turn, eased).
  const off = new THREE.Vector3();
  const sph = new THREE.Spherical();
  function followTarget(mx: number, mz: number, dt: number): void {
    const c = env.controls.target;
    off.copy(camera.position).sub(c);
    sph.setFromVector3(off);
    const want = Math.atan2(c.x - mx, c.z - mz);
    let diff = want - sph.theta;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    sph.theta += diff * Math.min(1, dt * 1.5);
    off.setFromSpherical(sph);
    camera.position.copy(c).add(off);
  }

  let lastHud = 0;
  let lastFrame = performance.now();
  env.onFrame = (t) => {
    const fdt = Math.min(0.1, (t - lastFrame) / 1000);
    lastFrame = t;
    if (!paused) {
      player.update(fdt);
      fx.update(fdt);
      fireflies.update(t, cycle.daylight);
    }
    if (settings.followPlayer) {
      // Third person: camera behind the character, looking where they face. Scroll = distance.
      const yaw = player.root.rotation.y;
      followGoal.copy(player.root.position).y += 1.5;
      followStep.set(-Math.sin(yaw) * camDist * Math.cos(CAM_PITCH), Math.sin(CAM_PITCH) * camDist, -Math.cos(yaw) * camDist * Math.cos(CAM_PITCH)).add(followGoal);
      camera.position.lerp(followStep, Math.min(1, fdt * 5));
      env.controls.target.copy(followGoal);
      camera.lookAt(followGoal);
    }
    const activeMs = clock.tick();
    const wasNight = cycle.isNight;
    if (activeMs > 0) {
      if (cycle.advance(activeMs)) startNight();
      if (wasNight && !cycle.isNight) endNight();
      const dt = activeMs / 1000;
      if (cycle.isNight) {
        spawnTimer -= dt;
        if (toSpawn.length && spawnTimer <= 0) {
          const kind = toSpawn.pop()!;
          const speedScale = Math.min(1.3, Math.max(0.6, skill.speedFactor)) * (skill.assist ? 0.6 : 1);
          mobs.spawn(kind, mobs.uniqueWord(combatWord), speedScale);
          spawnTimer = spawnGap;
        }
        hp -= mobs.update(dt, t, camera, 1 - momentum * 0.1);
        if (settings.cameraFollow && !settings.followPlayer && mobs.locked) followTarget(mobs.locked.x + 0.5, mobs.locked.z + 0.5, dt);
        if (hp <= 0) knockedOut();
      } else {
        hp = Math.min(MAX_HP, hp + dt / 3);
      }
    } else {
      mobs.update(0, t, camera, 0); // keep labels placed while idle/paused
    }
    cycle.apply({ scene, sun, hemi, fire });
    if (t - lastHud > 500) { lastHud = t; render(); if (cycle.isNight) placePlayer(); }
    flame.scale.y = 1 + Math.sin(t / 90) * 0.15 + Math.sin(t / 37) * 0.08;
    const pulse = 0.5 + 0.5 * Math.sin(t / 220);
    glowMat.opacity = 0.3 + pulse * 0.35;
    arrow.position.y = arrowBaseY + pulse * 0.6;
    arrow.rotation.y = t / 600;
  };
}

boot();
