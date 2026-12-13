import { DIFFICULTIES, type Difficulty, type SaveData } from '../game/save';

export type MenuChoice = { kind: 'continue' } | { kind: 'new'; difficulty: Difficulty; lettersOnly: boolean } | { kind: 'placement'; lettersOnly: boolean };

/** Start screen. Resolves with 'continue' or a new-game setup. */
export function showStartMenu(root: HTMLElement, save: SaveData | null): Promise<MenuChoice> {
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
      <p class="note">Progress saves on this device. Accounts and leaderboards come later.</p>`;
    root.appendChild(el);
    const lo = el.querySelector<HTMLInputElement>('.lo input')!;
    const done = (v: Difficulty | 'continue' | 'placement') => {
      window.removeEventListener('keydown', onKey);
      el.remove();
      resolve(v === 'continue' ? { kind: 'continue' }
        : v === 'placement' ? { kind: 'placement', lettersOnly: lo.checked }
        : { kind: 'new', difficulty: v, lettersOnly: lo.checked });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && save) done('continue');
      if (e.key.toLowerCase() === 'l') lo.checked = !lo.checked;
      if (e.key.toLowerCase() === 'p') done('placement');
      const i = Number(e.key) - 1;
      if (i >= 0 && i < DIFFICULTIES.length) done(DIFFICULTIES[i].id);
    };
    window.addEventListener('keydown', onKey);
    el.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => done(b.dataset.v as Difficulty | 'continue' | 'placement')));
  });
}
