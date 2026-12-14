import { DIFFICULTIES, type Difficulty, type SaveData } from '../game/save';
import { loadSettings, saveSettings } from '../game/settings';

export type MenuChoice = { kind: 'continue' } | { kind: 'new'; difficulty: Difficulty; lettersOnly: boolean; skipTutorial: boolean } | { kind: 'placement'; lettersOnly: boolean; skipTutorial: boolean };

/** Start screen. Resolves with 'continue' or a new-game setup. */
export interface MenuExtras { who: string | null; onAccount: () => void; onBoards: () => void }

export function showStartMenu(root: HTMLElement, save: SaveData | null, extras: MenuExtras): Promise<MenuChoice> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'menu';
    const cont = save
      ? `<button class="primary" data-v="continue">Continue <small>[Enter] · ${DIFFICULTIES.find((d) => d.id === save.difficulty)?.label}${save.lettersOnly ? ' · Letters &amp; Punctuation Only' : ''}</small></button>
         <p class="warn">Starting a new game replaces your current save.</p>`
      : '';
    el.innerHTML = `
      <h1>Block Hero Typing</h1>
      <p class="sub">Type to gather, craft and survive.</p>
      ${cont}
      <div class="diffs">${DIFFICULTIES.map((d, i) =>
        `<button data-v="${d.id}"><b>${i + 1}</b> ${d.label}<small>${d.blurb}</small></button>`).join('')}</div>
      <button class="ghost" data-v="placement">Not sure? Take a 60-second placement check [P]</button>
      <label class="lo"><input type="checkbox"> Letters &amp; Punctuation Only
        <small>No numbers or symbols. Only letters and ? . , " ' ! : ; — shown on leaderboards. [L]</small></label>
      <label class="skip mp"><input type="checkbox"> The action menu (Tab) pauses the game</label>
      <label class="skip"><input type="checkbox"> Skip the tutorial (I know how to play) [K]</label>
      <div class="extras"><button class="ghost" data-x="acct">${extras.who ? 'Account: ' + extras.who.replace(/[<>&"]/g, '') : 'Log in / Create account (optional)'}</button><button class="ghost" data-x="boards">Leaderboards</button></div>
      <p class="note">${extras.who ? 'Progress saves on this device and online.' : 'Playing as a guest: progress saves on this device only.'}</p>`;
    root.appendChild(el);
    const lo = el.querySelector<HTMLInputElement>('.lo input')!;
    const sk = el.querySelector<HTMLInputElement>('.skip:not(.mp) input')!;
    const mp = el.querySelector<HTMLInputElement>('.mp input')!;
    const st = loadSettings();
    mp.checked = st.menuPauses;
    mp.addEventListener('change', () => { st.menuPauses = mp.checked; saveSettings(st); mp.blur(); });
    const done = (v: Difficulty | 'continue' | 'placement') => {
      window.removeEventListener('keydown', onKey);
      el.remove();
      resolve(v === 'continue' ? { kind: 'continue' }
        : v === 'placement' ? { kind: 'placement', lettersOnly: lo.checked, skipTutorial: sk.checked }
        : { kind: 'new', difficulty: v, lettersOnly: lo.checked, skipTutorial: sk.checked });
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal')) return; // typing in a dialog
      if (e.key === 'Enter' && save) done('continue');
      if (e.key.toLowerCase() === 'l') lo.checked = !lo.checked;
      if (e.key.toLowerCase() === 'k') sk.checked = !sk.checked;
      if (e.key.toLowerCase() === 'p') done('placement');
      const i = Number(e.key) - 1;
      if (i >= 0 && i < DIFFICULTIES.length) done(DIFFICULTIES[i].id);
    };
    window.addEventListener('keydown', onKey);
    el.querySelector('[data-x=acct]')!.addEventListener('click', extras.onAccount);
    el.querySelector('[data-x=boards]')!.addEventListener('click', extras.onBoards);
    el.querySelectorAll<HTMLButtonElement>('button[data-v]').forEach((b) =>
      b.addEventListener('click', () => done(b.dataset.v as Difficulty | 'continue' | 'placement')));
  });
}
