// Start screen: New Game (guided "Choose your experience" wizard, or a single settings page) / Continue.
import { DIFFICULTIES, LEARN_STAGES, ADAPTIVE_STARTS, type Difficulty, type SaveData } from '../game/save';
import { loadSettings, saveSettings, type Settings } from '../game/settings';
import type { TierId } from '../typing/adaptive';

export interface RunSetup {
  difficulty: Difficulty;          // monster difficulty (leaderboards are grouped by this)
  lettersOnly: boolean;
  skipTutorial: boolean;
  typingMode: 'learn' | 'adaptive';
  learnStage: number;              // index into LEARN_STAGES
  startTier: TierId;               // adaptive start
  placement: boolean;              // adaptive: run the placement check first
}
export type MenuChoice = { kind: 'continue' } | { kind: 'new'; setup: RunSetup };
export interface MenuExtras { who: string | null; onAccount: () => void; onBoards: () => void }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function showStartMenu(root: HTMLElement, save: SaveData | null, extras: MenuExtras): Promise<MenuChoice> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'menu';
    root.appendChild(el);
    const st: Settings = loadSettings();
    const setup: RunSetup = { difficulty: 'beginner', lettersOnly: false, skipTutorial: false, typingMode: 'learn', learnStage: 0, startTier: 2, placement: false };
    const finish = (c: MenuChoice) => { saveSettings(st); window.removeEventListener('keydown', onKey); el.remove(); resolve(c); };
    let onEnter: (() => void) | null = null;
    const onKey = (e: KeyboardEvent) => { if (!document.querySelector('.modal') && e.key === 'Enter' && onEnter) onEnter(); };
    window.addEventListener('keydown', onKey);

    const bind = (sel: string, fn: (b: HTMLElement) => void) => el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => fn(b)));

    // ---------- Title ----------
    const title = () => {
      el.innerHTML = `
        <h1>Block Hero Typing</h1>
        <p class="sub">Type to gather, craft and survive.</p>
        <div class="bigbtns">
          <button class="primary huge" data-a="new">🌱 New Game</button>
          ${save ? `<button class="huge" data-a="cont">▶ Continue <small>Day ${save.day ?? 1} · ${esc(DIFFICULTIES.find((d) => d.id === save.difficulty)?.label ?? '')}</small></button>` : ''}
        </div>
        ${save ? '<p class="warn">A new game replaces your current save.</p>' : ''}
        <div class="extras"><button class="ghost" data-x="acct">${extras.who ? 'Account: ' + esc(extras.who) : 'Log in / Create account (optional)'}</button><button class="ghost" data-x="boards">Leaderboards</button></div>
        <p class="note">${extras.who ? 'Progress saves on this device and online.' : 'Playing as a guest: progress saves on this device only.'}</p>`;
      bind('[data-a=new]', () => wizard(0));
      bind('[data-a=cont]', () => finish({ kind: 'continue' }));
      bind('[data-x=acct]', () => extras.onAccount());
      bind('[data-x=boards]', () => extras.onBoards());
      onEnter = save ? () => finish({ kind: 'continue' }) : () => wizard(0);
    };

    // ---------- Wizard ----------
    type Step = { id: string; when?: () => boolean; render: () => string; after?: () => void };
    const card = (attr: string, icon: string, label: string, small: string, on: boolean, example = '') =>
      `<button class="card ${on ? 'on' : ''}" ${attr}><span class="ci">${icon}</span><b>${esc(label)}</b><small>${esc(small)}</small>${example}</button>`;
    const mini = (inner: string) => `<div class="mini">${inner}</div>`;
    const steps: Step[] = [
      { id: 'why', render: () => `<h2>What brings you here?</h2><div class="cards">
          ${card('data-mode="learn"', '🌱', "I'm learning to type", 'The game teaches you, step by step. Each new area adds new keys.', setup.typingMode === 'learn')}
          ${card('data-mode="adaptive"', '🎯', 'I can type. Challenge me!', 'Words get harder as you get faster and more accurate.', setup.typingMode === 'adaptive')}
        </div>`,
        after: () => bind('[data-mode]', (b) => { setup.typingMode = b.dataset.mode as RunSetup['typingMode']; next(); }) },
      { id: 'stage', when: () => setup.typingMode === 'learn', render: () => `<h2>How much do you know already?</h2><div class="cards list">
          ${LEARN_STAGES.map((s, i) => card(`data-stage="${i}"`, s.icon, s.label, s.blurb, setup.learnStage === i)).join('')}
        </div>${lettersBox()}`,
        after: () => { bindLetters(); bind('[data-stage]', (b) => { setup.learnStage = Number(b.dataset.stage); next(); }); } },
      { id: 'start', when: () => setup.typingMode === 'adaptive', render: () => `<h2>Where should we start?</h2><div class="cards">
          ${ADAPTIVE_STARTS.map((s) => card(`data-tier="${s.tier}"`, s.icon, s.label, s.blurb, !setup.placement && setup.startTier === s.tier)).join('')}
          ${card('data-place="1"', '⏱️', 'Not sure? Test me', 'A 60-second check picks the level for you.', setup.placement)}
        </div>${lettersBox()}`,
        after: () => {
          bindLetters();
          bind('[data-tier]', (b) => { setup.startTier = Number(b.dataset.tier) as TierId; setup.placement = false; next(); });
          bind('[data-place]', () => { setup.placement = true; next(); });
        } },
      { id: 'monsters', render: () => `<h2>How tough should the night creatures be?</h2><p class="sub">They start easy on every setting and get tougher night by night, so you have time to make a blade and build walls.</p><div class="cards">
          ${DIFFICULTIES.map((d) => card(`data-diff="${d.id}"`, d.icon, d.label, d.blurb, setup.difficulty === d.id)).join('')}
        </div>`,
        after: () => bind('[data-diff]', (b) => { setup.difficulty = b.dataset.diff as Difficulty; next(); }) },
      { id: 'follow', render: () => `<h2>Camera</h2><div class="cards">
          ${card('data-follow="1"', '🎥', 'Follow my character', 'The camera stays behind you. Scroll to zoom.', st.followPlayer, mini('<span class="mc">🧍</span><span class="mcam">🎥</span><i class="trail">← walks</i>'))}
          ${card('data-follow="0"', '🖱️', 'Free camera', 'Drag with the mouse to look around. Scroll to zoom.', !st.followPlayer, mini('<span class="mc">🗺️</span><span class="drag">↻ drag</span>'))}
        </div>`,
        after: () => bind('[data-follow]', (b) => { st.followPlayer = b.dataset.follow === '1'; next(); }) },
      { id: 'tight', when: () => st.followPlayer, render: () => `<h2>How closely should the camera follow?</h2>
          <div class="tightdemo">${mini('<span class="orbit"><span class="mc">🧍</span></span><span class="mcam spin" style="--spd:' + (7 - st.camTightness * 0.55) + 's">🎥</span>')}</div>
          <label class="slider">🐢 Smooth &amp; calm <input type="range" min="1" max="10" value="${st.camTightness}"> Snappy 🐇</label>
          <p class="sub">Calm is easier on tummies. You can change this later in the pause menu (Esc).</p>
          <button class="primary" data-a="ok">Next ▸</button>`,
        after: () => {
          const r = el.querySelector<HTMLInputElement>('input[type=range]')!;
          r.addEventListener('input', () => { st.camTightness = Number(r.value); (el.querySelector('.spin') as HTMLElement).style.setProperty('--spd', `${7 - st.camTightness * 0.55}s`); });
          bind('[data-a=ok]', () => next());
        } },
      { id: 'auto', render: () => `<h2>Aiming at creatures</h2><div class="cards">
          ${card('data-auto="1"', '🎯', 'Aim for me', 'Your target is always the closest creature. It never switches in the middle of a word.', st.autoTarget, mini('<span class="mob gold">👾<i>oak</i></span><span class="mob">👾<i>fir</i></span>'))}
          ${card('data-auto="0"', '⌨️', 'I will choose', 'Type the first letter of a word to pick that creature.', !st.autoTarget, mini('<span class="mob">👾<i>oak</i></span><span class="mob">👾<i>fir</i></span>'))}
        </div>`,
        after: () => bind('[data-auto]', (b) => { st.autoTarget = b.dataset.auto === '1'; next(); }) },
      { id: 'turn', render: () => `<h2>Turn toward the creature you are fighting?</h2><div class="cards">
          ${card('data-turn="1"', '↪️', 'Yes, turn the camera', 'The view swings toward your target.', st.cameraFollow, mini('<span class="mcam">🎥</span><span class="arrow">➜</span><span class="mob gold">👾</span>'))}
          ${card('data-turn="0"', '⏸️', 'No, keep it still', 'Less camera movement. Edge arrows still point to creatures.', !st.cameraFollow, mini('<span class="mcam">🎥</span><span class="mob">👾</span><span class="edge">➤</span>'))}
        </div>`,
        after: () => bind('[data-turn]', (b) => { st.cameraFollow = b.dataset.turn === '1'; next(); }) },
      { id: 'words', render: () => `<h2>Where should the words to type go?</h2><div class="cards">
          ${card('data-mid="1"', '🎯', 'Near the middle', 'Easy to see while you watch the action.', st.promptMiddle, '<div class="screen"><span class="w" style="top:58%">oak</span></div>')}
          ${card('data-mid="0"', '⬇️', 'At the bottom', 'Out of the way of the world.', !st.promptMiddle, '<div class="screen"><span class="w" style="top:82%">oak</span></div>')}
        </div>`,
        after: () => bind('[data-mid]', (b) => { st.promptMiddle = b.dataset.mid === '1'; next(); }) },
      { id: 'pause', render: () => `<h2>Should the action menu (Tab) pause the game?</h2><div class="cards">
          ${card('data-mp="1"', '⏸️', 'Yes, pause it', 'Take your time choosing. Recommended.', st.menuPauses)}
          ${card('data-mp="0"', '⏩', 'No, keep playing', 'Creatures keep coming while you choose.', !st.menuPauses)}
        </div>`,
        after: () => bind('[data-mp]', (b) => { st.menuPauses = b.dataset.mp === '1'; next(); }) },
      { id: 'ready', render: () => `<h2>Ready for adventure!</h2>
          <ul class="summary">
            <li>⌨️ ${setup.typingMode === 'learn' ? `Learning: ${esc(LEARN_STAGES[setup.learnStage].label)}` : setup.placement ? 'Challenge me (placement check first)' : `Challenge me, starting at ${esc(ADAPTIVE_STARTS.find((s) => s.tier === setup.startTier)?.label ?? '')}`}${setup.lettersOnly ? ' · Letters &amp; Punctuation only' : ''}</li>
            <li>👾 Creatures: ${esc(DIFFICULTIES.find((d) => d.id === setup.difficulty)!.label)}</li>
            <li>🎥 ${st.followPlayer ? 'Follow camera' : 'Free camera'} · ${st.autoTarget ? 'auto-aim' : 'choose targets'} · words ${st.promptMiddle ? 'in the middle' : 'at the bottom'}</li>
          </ul>
          <label class="skip"><input type="checkbox" ${setup.skipTutorial ? 'checked' : ''}> Skip the tutorial (I already know how to play)</label>
          <button class="primary huge" data-a="go">Start! ▸</button>`,
        after: () => {
          const sk = el.querySelector<HTMLInputElement>('.skip input')!;
          sk.addEventListener('change', () => { setup.skipTutorial = sk.checked; });
          bind('[data-a=go]', () => finish({ kind: 'new', setup }));
          onEnter = () => finish({ kind: 'new', setup });
        } },
    ];
    const lettersBox = () => `<label class="skip lo"><input type="checkbox" ${setup.lettersOnly ? 'checked' : ''}> Letters &amp; Punctuation only <small>(no numbers or symbols, shown on leaderboards)</small></label>`;
    const bindLetters = () => { const c = el.querySelector<HTMLInputElement>('.lo input'); c?.addEventListener('change', () => { setup.lettersOnly = c.checked; }); };

    let at = 0;
    const live = () => steps.filter((s) => !s.when || s.when());
    const wizard = (i: number) => {
      at = i;
      const list = live();
      const s = list[at];
      onEnter = null;
      el.innerHTML = `<div class="wiz">
        <div class="wiztop"><button class="ghost" data-a="back">◀ Back</button>
          <span class="dots">${list.map((_, k) => `<i class="${k === at ? 'on' : k < at ? 'done' : ''}"></i>`).join('')}</span>
          <button class="ghost" data-a="settings">Just take me to settings ⚙️</button></div>
        ${s.render()}</div>`;
      bind('[data-a=back]', () => (at === 0 ? title() : wizard(at - 1)));
      bind('[data-a=settings]', () => settingsPage());
      s.after?.();
    };
    const next = () => wizard(Math.min(at + 1, live().length - 1));

    // ---------- Everything on one page ----------
    const settingsPage = () => {
      const opt = (v: string, label: string, on: boolean) => `<option value="${v}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
      el.innerHTML = `<div class="wiz settingspage">
        <div class="wiztop"><button class="ghost" data-a="back">◀ Back</button><h2>Settings</h2><span></span></div>
        <div class="sgrid">
          <label>Typing<select data-s="typing">
            ${LEARN_STAGES.map((s, i) => opt(`learn:${i}`, `Learning: ${s.label}`, setup.typingMode === 'learn' && setup.learnStage === i)).join('')}
            ${ADAPTIVE_STARTS.map((s) => opt(`adapt:${s.tier}`, `Challenge me: start at ${s.label}`, setup.typingMode === 'adaptive' && !setup.placement && setup.startTier === s.tier)).join('')}
            ${opt('place', 'Challenge me: placement check first', setup.typingMode === 'adaptive' && setup.placement)}
          </select></label>
          <label>Night creatures<select data-s="diff">${DIFFICULTIES.map((d) => opt(d.id, `${d.label}: ${d.blurb}`, setup.difficulty === d.id)).join('')}</select></label>
          <label class="ck"><input type="checkbox" data-c="lettersOnly" ${setup.lettersOnly ? 'checked' : ''}> Letters &amp; Punctuation only</label>
          <label class="ck"><input type="checkbox" data-c="followPlayer" ${st.followPlayer ? 'checked' : ''}> Camera follows my character</label>
          <label>Follow tightness <input type="range" min="1" max="10" data-r="camTightness" value="${st.camTightness}"></label>
          <label class="ck"><input type="checkbox" data-c="autoTarget" ${st.autoTarget ? 'checked' : ''}> Auto-aim at the closest creature</label>
          <label class="ck"><input type="checkbox" data-c="cameraFollow" ${st.cameraFollow ? 'checked' : ''}> Turn the camera toward my target</label>
          <label class="ck"><input type="checkbox" data-c="promptMiddle" ${st.promptMiddle ? 'checked' : ''}> Words to type near the middle of the screen</label>
          <label class="ck"><input type="checkbox" data-c="menuPauses" ${st.menuPauses ? 'checked' : ''}> Action menu (Tab) pauses the game</label>
          <label class="ck"><input type="checkbox" data-c="skipTutorial" ${setup.skipTutorial ? 'checked' : ''}> Skip the tutorial</label>
        </div>
        <button class="primary huge" data-a="go">Start! ▸</button></div>`;
      el.querySelector<HTMLSelectElement>('[data-s=typing]')!.addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v === 'place') { setup.typingMode = 'adaptive'; setup.placement = true; }
        else if (v.startsWith('learn:')) { setup.typingMode = 'learn'; setup.learnStage = Number(v.slice(6)); }
        else { setup.typingMode = 'adaptive'; setup.placement = false; setup.startTier = Number(v.slice(6)) as TierId; }
      });
      el.querySelector<HTMLSelectElement>('[data-s=diff]')!.addEventListener('change', (e) => { setup.difficulty = (e.target as HTMLSelectElement).value as Difficulty; });
      el.querySelectorAll<HTMLInputElement>('[data-c]').forEach((c) => c.addEventListener('change', () => {
        const k = c.dataset.c!;
        if (k === 'lettersOnly' || k === 'skipTutorial') setup[k] = c.checked;
        else (st as unknown as Record<string, boolean>)[k] = c.checked;
      }));
      const r = el.querySelector<HTMLInputElement>('[data-r]')!;
      r.addEventListener('input', () => { st.camTightness = Number(r.value); });
      bind('[data-a=back]', () => wizard(0));
      bind('[data-a=go]', () => finish({ kind: 'new', setup }));
      onEnter = () => finish({ kind: 'new', setup });
    };

    title();
  });
}
