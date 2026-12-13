// Account modal: sign up / log in, then profile controls.
import * as acct from '../net/account';
import { openModal, esc } from './modal';

export async function showAccount(root: HTMLElement, onChange: () => void): Promise<void> {
  if (!acct.online()) {
    openModal(root, `<h2>Account</h2><p>Online features aren't set up in this build. You can keep playing as a guest; progress saves on this device.</p>`);
    return;
  }
  const user = await acct.currentUser();
  if (user) return showProfile(root, user.username, onChange);

  const m = openModal(root, `
    <h2>Optional account</h2>
    <p class="small">Save progress online and appear on leaderboards. Guests can skip this.</p>
    <label>Username <input name="u" autocomplete="username" maxlength="20"></label>
    <label>Password <input name="p" type="password" autocomplete="current-password"></label>
    <p class="small">Don't use your real name. Your username stays private — leaderboards show a random name like <b>SwiftOtter42</b>. No email needed, so <b>write your password down</b>: it can't be reset.</p>
    <p class="err"></p>
    <div class="row"><button data-a="in" class="primary">Log in</button><button data-a="up">Create account</button></div>`);
  const u = m.el.querySelector<HTMLInputElement>('input[name=u]')!;
  const p = m.el.querySelector<HTMLInputElement>('input[name=p]')!;
  const err = m.el.querySelector<HTMLParagraphElement>('.err')!;
  u.focus();
  m.el.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => b.addEventListener('click', async () => {
    err.textContent = 'Working…';
    const e = b.dataset.a === 'up' ? await acct.signUp(u.value, p.value) : await acct.signIn(u.value, p.value);
    if (e) { err.textContent = e; return; }
    m.close();
    onChange();
  }));
  p.addEventListener('keydown', (e) => { if (e.key === 'Enter') m.el.querySelector<HTMLButtonElement>('button[data-a=in]')!.click(); });
}

async function showProfile(root: HTMLElement, username: string, onChange: () => void): Promise<void> {
  const prof = await acct.getProfile();
  const m = openModal(root, `
    <h2>Account</h2>
    <p>Signed in as <b>${esc(username)}</b> <span class="small">(private)</span></p>
    <p>Public name: <b class="dn">${esc(prof?.display_name ?? '—')}</b> <button data-a="reroll" class="ghost">New random name</button></p>
    <label class="check"><input type="checkbox" data-a="opt" ${prof?.public_opt_in ? 'checked' : ''}> Show me on public leaderboards</label>
    <p class="small">Off by default. When off, your scores are kept but only you can see them.</p>
    <p class="err"></p>
    <div class="row"><button data-a="out">Sign out</button><button data-a="del" class="danger">Delete account</button></div>`);
  const err = m.el.querySelector<HTMLParagraphElement>('.err')!;
  m.el.querySelector<HTMLInputElement>('input[data-a=opt]')!.addEventListener('change', (e) => acct.setOptIn((e.target as HTMLInputElement).checked));
  m.el.querySelector('button[data-a=reroll]')!.addEventListener('click', async () => {
    const n = await acct.rerollName();
    if (n) m.el.querySelector('.dn')!.textContent = n;
  });
  m.el.querySelector('button[data-a=out]')!.addEventListener('click', async () => { await acct.signOut(); m.close(); onChange(); });
  let armed = false;
  m.el.querySelector<HTMLButtonElement>('button[data-a=del]')!.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    if (!armed) { armed = true; b.textContent = 'Click again to permanently delete'; return; }
    const r = await acct.deleteAccount();
    if (r) { err.textContent = r; return; }
    m.close();
    onChange();
  });
}
