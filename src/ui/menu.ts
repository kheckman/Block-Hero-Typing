// Start screen: New Game (three big picture screens a young reader can follow, with read-aloud) / Continue.
import { DIFFICULTIES, type Difficulty, type SaveData } from '../game/save';
import { loadSettings, saveSettings, type CamMode, type Settings } from '../game/settings';
import type { TierId } from '../typing/adaptive';
import { bindSpeak, hush, say, speakBtn, type VoiceId } from './voice';

export interface RunSetup {
  difficulty: Difficulty;          // monster difficulty (leaderboards are grouped by this)
  lettersOnly: boolean;            // "Sentences only": no numbers or symbols
  skipTutorial: boolean;
  typingMode: 'learn' | 'adaptive';
  learnStage: number;              // index into LEARN_STAGES
  startTier: TierId;               // adaptive start
  placement: boolean;              // adaptive: run the placement check first
}
export type MenuChoice = { kind: 'continue' } | { kind: 'new'; setup: RunSetup };
export interface MenuExtras { who: string | null; onAccount: () => void; onBoards: () => void }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Skill = 'learn' | 'assess' | 'master';
const KID_DIFF: Record<Difficulty, { v: VoiceId; text: string }> = {
  beginner: { v: 'gentle', text: 'A few easy monsters' },
  intermediate: { v: 'normal', text: 'A fair fight' },
  advanced: { v: 'hard', text: 'Tougher monsters' },
  expert: { v: 'fierce', text: 'Lots of monsters!' },
};
const CAMS: { id: CamMode; icon: string; label: string; text: string; v: VoiceId; soon?: boolean }[] = [
  { id: 'still', icon: '🏕️', label: 'Still Camera', text: 'See your camp. Zooms in when you work.', v: 'still' },
  { id: 'follow', icon: '🎥', label: 'Follow Character', text: 'The camera stays behind you.', v: 'follow' },
  { id: 'pov', icon: '👀', label: "Hero's Eyes", text: 'See like your hero.', v: 'pov', soon: true },
];

export function showStartMenu(root: HTMLElement, save: SaveData | null, extras: MenuExtras): Promise<MenuChoice> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'menu';
    root.appendChild(el);
    const st: Settings = loadSettings();
    const setup: RunSetup = { difficulty: 'beginner', lettersOnly: false, skipTutorial: false, typingMode: 'learn', learnStage: 0, startTier: 0, placement: false };
    let skill: Skill = 'learn';
    const finish = (c: MenuChoice) => { hush(); saveSettings(st); window.removeEventListener('keydown', onKey); el.remove(); resolve(c); };
    let onEnter: (() => void) | null = null;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal')) return;
      // Arrow keys move between the big buttons; ENTER presses the one with the yellow ring.
      if (e.key.startsWith('Arrow')) {
        const pop = el.querySelector('.campop');
        const btns = [...(pop ?? el).querySelectorAll<HTMLButtonElement>('button.kc:not([disabled]), button.go')];
        if (!btns.length) return;
        e.preventDefault();
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        btns[(i + d + btns.length) % btns.length].focus();
        return;
      }
      if (e.key === 'Enter' && onEnter && !(document.activeElement instanceof HTMLButtonElement)) onEnter();
    };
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
      bind('[data-a=new]', () => step(0));
      bind('[data-a=cont]', () => finish({ kind: 'continue' }));
      bind('[data-x=acct]', () => extras.onAccount());
      bind('[data-x=boards]', () => extras.onBoards());
      onEnter = save ? () => finish({ kind: 'continue' }) : () => step(0);
    };

    // ---------- Three picture screens ----------
    const kc = (attr: string, icon: string, label: string, text: string, v: VoiceId, on: boolean, extra = '') =>
      `<button class="kc ${on ? 'on' : ''}" ${attr}>${speakBtn(v)}<span class="ki">${icon}</span><b>${esc(label)}</b><small>${esc(text)}</small>${extra}</button>`;
    const head = (text: string, v: VoiceId) => `<h2 class="kh">${esc(text)} ${speakBtn(v)}</h2>`;

    const screens: { v: VoiceId; render: () => string; after: () => void }[] = [
      { v: 'skill', render: () => `${head('How do you type?', 'skill')}<div class="kcards">
          ${kc('data-skill="learn"', '🐣', 'Just Learning', 'Start with the home row.', 'learn', skill === 'learn')}
          ${kc('data-skill="assess"', '📝', 'Take a Skill Test', 'Type for 1 minute. We pick your level.', 'assess', skill === 'assess')}
          ${kc('data-skill="master"', '👑', 'Master Typer', 'The hardest words from the start.', 'master', skill === 'master')}
        </div>
        <label class="kcheck"><input type="checkbox" ${setup.lettersOnly ? 'checked' : ''}> ✏️ Sentences Only <small>No numbers or symbols</small> ${speakBtn('sentences')}</label>`,
        after: () => {
          const c = el.querySelector<HTMLInputElement>('.kcheck input')!;
          c.addEventListener('change', () => { setup.lettersOnly = c.checked; });
          bind('[data-skill]', (b) => {
            skill = b.dataset.skill as Skill;
            setup.typingMode = skill === 'learn' ? 'learn' : 'adaptive';
            setup.learnStage = 0;
            setup.placement = skill === 'assess';
            setup.startTier = (skill === 'master' ? 5 : 0) as TierId;
            step(1);
          });
        } },
      { v: 'monsters', render: () => `${head('How tough are the monsters?', 'monsters')}<div class="kcards">
          ${DIFFICULTIES.map((d) => kc(`data-diff="${d.id}"`, d.icon, d.label, KID_DIFF[d.id].text, KID_DIFF[d.id].v, setup.difficulty === d.id)).join('')}
        </div>`,
        after: () => bind('[data-diff]', (b) => { setup.difficulty = b.dataset.diff as Difficulty; step(2); }) },
      { v: 'ready', render: () => {
          const cam = CAMS.find((c) => c.id === st.camMode) ?? CAMS[0];
          return `${head('Ready to play?', 'ready')}<div class="kcards">
          ${kc('data-tut="1"', '📖', 'Start Tutorial', 'We show you how to play.', 'tutorial', !setup.skipTutorial)}
          ${kc('data-tut="0"', '⏩', 'Skip Tutorial', 'I know how to play.', 'skip', setup.skipTutorial)}
        </div>
        <button class="go cambig" data-a="cam">${cam.icon} Camera: <b>${esc(cam.label)}</b> ▸</button>`;
        },
        after: () => {
          bind('[data-tut]', (b) => { setup.skipTutorial = b.dataset.tut === '0'; finish({ kind: 'new', setup }); });
          bind('[data-a=cam]', () => cameraPop());
        } },
    ];

    let at = 0;
    const step = (i: number) => {
      at = i;
      const s = screens[at];
      onEnter = null;
      el.innerHTML = `<div class="wiz kid">
        <div class="wiztop"><button class="ghost back" data-a="back">◀ Back</button>
          <span class="dots">${screens.map((_, k) => `<i class="${k === at ? 'on' : k < at ? 'done' : ''}"></i>`).join('')}</span><span></span></div>
        ${s.render()}</div>`;
      bind('[data-a=back]', () => (at === 0 ? title() : step(at - 1)));
      bindSpeak(el);
      s.after();
      (el.querySelector<HTMLButtonElement>('button.kc.on') ?? el.querySelector<HTMLButtonElement>('button.kc'))?.focus();
    };

    // ---------- Camera choice (a pop-up with a real game picture for each) ----------
    const cameraPop = () => {
      const pop = document.createElement('div');
      pop.className = 'campop';
      pop.innerHTML = `<div class="campanel">${head('Pick your camera', 'camera')}<div class="kcards">
        ${CAMS.map((c) => kc(`data-cam="${c.id}" ${c.soon ? 'disabled' : ''}`, c.icon, c.label, c.text, c.v, st.camMode === c.id,
          `<img class="shot" src="${import.meta.env.BASE_URL}cams/${c.id}.jpg" alt="" onerror="this.remove()">${c.soon ? '<i class="soon">Coming soon</i>' : ''}`)).join('')}
        </div></div>`;
      el.appendChild(pop);
      bindSpeak(pop);
      const close = () => { pop.remove(); step(2); };
      pop.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((b) => b.addEventListener('click', () => { st.camMode = b.dataset.cam as CamMode; close(); }));
      pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
      pop.querySelector<HTMLButtonElement>('button.kc.on')?.focus();
      say('camera');
    };

    title();
  });
}
