// Tabbed action menu. A/D or ←/→ switch tabs, W/S or ↑/↓ choose, Tab/Enter confirm, Esc cancel.
// Guided mode: big floating key caps show the one key to press next; other keys are ignored.
import { esc } from './modal';

export interface MenuItem { id: string; label: string; detail: string; icon?: string; why?: string | null; current?: boolean; attn?: boolean; need?: string }
export interface MenuTab { name: string; icon?: string; items: MenuItem[]; note?: string }
/** A guide waypoint: reach this tab (and item, if given). The last waypoint is confirmed with Enter. */
export interface GuideStep { tab: string; item?: string; say?: string }

const KEY_ALT: Record<string, string> = { D: '→', A: '←', S: '↓', W: '↑' };

export function keycaps(keys: string[], caption = ''): string {
  return `<div class="guidekeys">${keys.map((k, n) => `${n ? '<span class="kor">or</span>' : ''}<span class="keycap">${esc(k)}</span>`).join('')}
    ${caption ? `<div class="kcap">${esc(caption)}</div>` : ''}</div>`;
}

export function openActionMenu(root: HTMLElement, tabs: MenuTab[], startTab: number, startItem: number, guide?: GuideStep[], pausesGame = true): Promise<string | null> {
  return new Promise((resolve) => {
    let t = Math.min(startTab, tabs.length - 1), i = startItem;
    let g = 0; // guide waypoint index
    const el = document.createElement('div');
    el.className = 'actionmenu';
    root.appendChild(el);
    let flash = '';

    const tabIdx = (name: string) => tabs.findIndex((x) => x.name === name);
    // Safety: if a guide names the wrong tab for its item, use the tab that actually has the item.
    for (const st of guide ?? []) {
      if (st.item && !tabs[tabIdx(st.tab)]?.items.some((x) => x.id === st.item)) {
        const real = tabs.find((x) => x.items.some((it) => it.id === st.item));
        if (real) st.tab = real.name;
      }
    }
    /** What the guide wants next: a key group plus the waypoint. */
    const need = (): { key: 'D' | 'A' | 'S' | 'W' | 'ENTER'; step: GuideStep } | null => {
      if (!guide) return null;
      while (g < guide.length) {
        const st = guide[g], ti = tabIdx(st.tab);
        if (ti >= 0 && t !== ti) {
          return { key: ti > t ? 'D' : 'A', step: st }; // no wrap-around: teaches both directions
        }
        const ii = st.item ? tabs[t].items.findIndex((x) => x.id === st.item) : -1;
        if (ii >= 0 && i !== ii) return { key: ii > i ? 'S' : 'W', step: st };
        if (g === guide.length - 1) return { key: 'ENTER', step: st };
        g++;
      }
      return null;
    };

    const draw = () => {
      const tab = tabs[t];
      i = Math.max(0, Math.min(i, tab.items.length - 1));
      const n = need();
      const targetTab = n ? tabIdx(n.step.tab) : -1;
      const targetItem = n && n.step.item ? tabs[targetTab]?.items.findIndex((x) => x.id === n.step.item) : -1;
      el.innerHTML = `${n ? keycaps(n.key === 'ENTER' ? ['ENTER'] : [n.key, KEY_ALT[n.key]], n.step.say ?? '') : ''}
      <div class="ambox ${n ? 'guided' : ''}">
        <div class="amtabs">${tabs.map((x, k) => `<span data-t="${k}" class="${k === t ? 'on' : ''} ${k === targetTab && k !== t ? 'goal' : ''}">${!n && x.items.some((it) => it.attn) ? '<i class="tabchev">▼</i>' : ''}${x.icon ?? ''} ${esc(x.name)}</span>`).join('')}</div>
        ${tab.note ? `<p class="amnote">${esc(tab.note)}</p>` : ''}
        <div class="amitems">${tab.items.map((it, k) => `
          <div data-i="${k}" class="amitem ${k === i ? 'sel' : ''} ${it.why ? 'off' : ''} ${it.current ? 'current' : ''} ${t === targetTab && k === targetItem ? 'goal' : ''}">
            <b>${!n && it.attn ? '<span class="chev">❯</span>' : ''}<span class="amicon">${it.icon ?? ''}</span>${esc(it.label)}</b>
            <small>${esc(it.why ?? it.detail)}</small>
            ${it.current ? '<span class="check" title="Selected now">✓</span>' : ''}
          </div>`).join('')}</div>
        <p class="amerr">${esc(flash)}</p>
        <p class="amhelp">${n ? 'Press the key shown above (or click it) · Esc to skip' : `Click, or A/D ←/→ tabs · W/S ↑/↓ choose · Tab or Enter to do it · Esc to close${pausesGame ? ' · Game paused' : ' · Game keeps running!'}`}</p>
      </div>`;
      // Mouse: click a tab to open it; click an action to do it. Guided: only the highlighted step responds.
      el.querySelectorAll<HTMLElement>('[data-t]').forEach((s) => s.addEventListener('click', () => {
        const k = Number(s.dataset.t);
        if (n && k !== targetTab) return;
        t = k; i = 0; flash = ''; draw();
      }));
      el.querySelectorAll<HTMLElement>('[data-i]').forEach((d) => d.addEventListener('click', () => {
        const k = Number(d.dataset.i);
        if (n && !(t === targetTab && k === targetItem)) return;
        i = k;
        const it = tabs[t].items[i];
        if (it.why && !n && it.need) return close(`need:${it.need}`);
        if (it.why && !n) { flash = `Can't do that yet: ${it.why}`; draw(); return; }
        close(it.id);
      }));
      el.querySelector('.ambox')?.addEventListener('click', (e) => e.stopPropagation());
    };
    const close = (v: string | null) => {
      window.removeEventListener('keydown', onKey, true);
      el.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      flash = '';
      if (k === 'Escape') return close(null);
      const group = k === 'a' || k === 'ArrowLeft' ? 'A' : k === 'd' || k === 'ArrowRight' ? 'D'
        : k === 'w' || k === 'ArrowUp' ? 'W' : k === 's' || k === 'ArrowDown' ? 'S' : k === 'Tab' || k === 'Enter' ? 'ENTER' : null;
      if (!group) return;
      const n = need();
      if (n && group !== n.key) return; // guided: only the shown key works
      if (group === 'A') { t = (t + tabs.length - 1) % tabs.length; i = 0; }
      else if (group === 'D') { t = (t + 1) % tabs.length; i = 0; }
      else if (group === 'W') i--;
      else if (group === 'S') i++;
      else {
        const it = tabs[t].items[i];
        if (!it) return;
        if (it.why && !n && it.need) return close(`need:${it.need}`); // the NPC explains what's missing
        if (it.why && !n) { flash = `Can't do that yet: ${it.why}`; draw(); return; }
        return close(it.id);
      }
      draw();
    };
    window.addEventListener('keydown', onKey, true);
    draw();
  });
}

/** The key that closed the last big-key prompt. */
export let lastBigKey = '';

/** Freeze-frame prompt: a giant key the player must press to continue. */
export function bigKeyPrompt(root: HTMLElement, key: string | string[], caption: string, accept: string[]): Promise<boolean> {
  const keys = Array.isArray(key) ? key : [key];
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'bigkey';
    el.innerHTML = `<div class="bigkeys">${keys.map((k) => `<span class="keycap ${keys.length > 1 ? '' : 'huge'}">${esc(k)}</span>`).join('')}</div><div class="kcap">${esc(caption)}</div><small>Esc to skip</small>`;
    root.appendChild(el);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' || accept.includes(e.key)) {
        window.removeEventListener('keydown', onKey, true);
        el.remove();
        lastBigKey = e.key;
        resolve(e.key !== 'Escape');
      }
    };
    window.addEventListener('keydown', onKey, true);
  });
}
