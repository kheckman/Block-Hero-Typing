import type { TypingSession } from '../typing/engine';

const HOME_ROW = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
}

/** Slide an element to the middle of the screen (bigger), or back where it belongs. */
export function spotlight(el: HTMLElement, on: boolean, scale = 2, yFrac = 0.5): void {
  if (!on) { el.classList.remove('spot'); return; }
  el.classList.remove('spot');
  const r = el.getBoundingClientRect();
  el.style.setProperty('--dx', `${window.innerWidth / 2 - (r.left + r.width / 2)}px`);
  el.style.setProperty('--dy', `${window.innerHeight * yFrac - (r.top + r.height / 2)}px`);
  el.style.setProperty('--sc', String(scale));
  void el.offsetWidth;
  el.classList.add('spot');
}

export class Hud {
  private prompt: HTMLDivElement;
  private label: HTMLDivElement;
  private stats: HTMLDivElement;
  private day: HTMLDivElement;
  private vitals: HTMLDivElement;
  private toasts: HTMLDivElement;
  private kbd: HTMLDivElement;
  private noteCounts = new Map<string, number>();
  private flashTimer = 0;
  private keys: HTMLDivElement;
  private panel: HTMLDivElement;
  private coach: HTMLDivElement;
  private notes: HTMLDivElement;
  private notesKey = '';
  private quest: HTMLDivElement;
  private speech: HTMLDivElement;
  private speechTimer = 0;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="stats" hidden></div>
      <div class="daypill"></div>
      <div class="vitals"></div>
      <div class="toasts"></div>
      <div class="kbd" hidden></div>
      <div class="wpm"></div>
      <div class="hppoint" hidden>⬅️</div>
      <div class="temp">PROTOTYPE · placeholder colors · no audio yet</div>
      <div class="label"></div>
      <div class="prompt"></div>
      <div class="keys"></div>
      <div class="panel" hidden></div>
      <div class="lettercoach" hidden></div>
      <div class="notes"></div>
      <div class="quest"></div>
      <div class="speech" hidden></div>`;
    this.stats = root.querySelector('.stats')!;
    this.day = root.querySelector('.daypill')!;
    this.vitals = root.querySelector('.vitals')!;
    this.toasts = root.querySelector('.toasts')!;
    this.kbd = root.querySelector('.kbd')!;
    this.label = root.querySelector('.label')!;
    this.prompt = root.querySelector('.prompt')!;
    this.keys = root.querySelector('.keys')!;
    this.panel = root.querySelector('.panel')!;
    this.coach = root.querySelector('.lettercoach')!;
    this.notes = root.querySelector('.notes')!;
    this.quest = root.querySelector('.quest')!;
    this.speech = root.querySelector('.speech')!;
  }

  /** Sticky-note reminders (re-rendered only when the set changes, so they don't re-animate). */
  private noteEls = new Map<string, HTMLDivElement>();
  setNotes(list: { id: string; text: string; n: number }[]): void {
    const key = list.map((x) => x.text).join('|');
    if (key === this.notesKey) return;
    this.notesKey = key;
    let bumped = false;
    const keep = new Set(list.map((x) => x.id));
    for (const [id, el] of this.noteEls) if (!keep.has(id)) { el.remove(); this.noteEls.delete(id); this.noteCounts.delete(id); }
    list.forEach((x, i) => {
      let el = this.noteEls.get(x.id);
      const prev = this.noteCounts.get(x.id);
      const isNew = !el;
      if (!el) { el = document.createElement('div'); el.className = 'note'; this.noteEls.set(x.id, el); }
      if (el.textContent !== x.text) el.textContent = x.text; // update in place
      if (this.notes.children[i] !== el) this.notes.insertBefore(el, this.notes.children[i] ?? null);
      if (isNew || (prev !== undefined && x.n > prev)) {
        bumped = true;
        el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
        if (!isNew) { el.classList.remove('again'); void el.offsetWidth; el.classList.add('again'); }
      }
      this.noteCounts.set(x.id, x.n);
    });
    if (bumped && list.length) {
      this.notes.classList.remove('flash'); void this.notes.offsetWidth; this.notes.classList.add('flash');
      clearTimeout(this.flashTimer);
      this.flashTimer = window.setTimeout(() => this.notes.classList.remove('flash'), 2600);
    }
    if (!list.length) this.notes.classList.remove('flash');
  }

  setWpm(wpm: number): void {
    const html = `${Math.round(wpm)}<small>WORDS / MIN</small>`;
    const el = this.day.parentElement!.querySelector('.wpm')!;
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  /** Big arrow pointing at the health bar (tutorial). */
  /** Slide the health bar to the middle of the screen (it survives HUD redraws). */
  spotHp(on: boolean): void {
    const hpEl = this.vitals.querySelector<HTMLElement>('.hp');
    if (!on || !hpEl) { this.vitals.classList.remove('hpspot'); return; }
    const r = hpEl.getBoundingClientRect();
    this.vitals.style.setProperty('--dx', `${window.innerWidth / 2 - (r.left + r.width / 2)}px`);
    this.vitals.style.setProperty('--dy', `${window.innerHeight * 0.3 - (r.top + r.height / 2)}px`);
    this.vitals.classList.add('hpspot');
  }
  /** Slide one hint note to the top middle, or (null) send it back. */
  spotNote(id: string | null): void {
    for (const [k, el] of this.noteEls) spotlight(el, k === id, 1.6, 0.22);
  }
  /** Big message in the middle of the screen that stays until the returned function is called. */
  bigTip(text: string): () => void {
    const el = document.createElement('div');
    el.className = 'centernote sticky';
    el.textContent = text;
    this.toasts.parentElement!.appendChild(el);
    return () => { el.classList.add('out'); setTimeout(() => el.remove(), 700); };
  }
  /** Big message in the middle of the screen that fades away. */
  centerNote(text: string, ms = 3500): void {
    const el = document.createElement('div');
    el.className = 'centernote';
    el.textContent = text;
    this.toasts.parentElement!.appendChild(el);
    setTimeout(() => el.classList.add('out'), ms - 700);
    setTimeout(() => el.remove(), ms);
  }
  /** A card in the middle of the screen; resolves when ENTER (or the button) closes it. */
  card(html: string): Promise<void> {
    return new Promise((res) => {
      const el = document.createElement('div');
      el.className = 'daycard';
      el.innerHTML = `<div class="daycardbox">${html}<button>OK <span class="keycap">ENTER</span> or <span class="keycap">TAB</span></button></div>`;
      this.toasts.parentElement!.appendChild(el);
      const done = () => { window.removeEventListener('keydown', key, true); el.remove(); res(); };
      const key = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Enter' || e.key === 'Tab') done(); };
      window.addEventListener('keydown', key, true);
      el.querySelector('button')!.addEventListener('click', done);
    });
  }

  pointHp(on: boolean): void { (this.day.parentElement!.querySelector('.hppoint') as HTMLElement).hidden = !on; }

  /** Day / time pill at the top. */
  setDay(html: string): void { if (this.day.innerHTML !== html) this.day.innerHTML = html; }

  /** Bottom-left: inventory squares (stacked), tools, HP bar, momentum. */
  private partCounts = new Map<string, string>();
  private openUntil = new Map<string, number>();
  setVitals(v: { hp: number; max: number; momentum: number; items: { icon: string; name: string; n: number; low?: boolean; parts?: { icon: string; name: string; n: number }[] }[]; tools: { icon: string; name: string }[] }): void {
    const now = performance.now();
    for (const it of v.items) {
      if (!it.parts) continue;
      const key = it.parts.map((p) => p.n).join(',');
      const prev = this.partCounts.get(it.name);
      this.partCounts.set(it.name, key);
      if (prev !== undefined && prev !== key) { // a count changed: open this stack for 2 s
        this.openUntil.set(it.name, now + 2000);
        setTimeout(() => this.vitals.querySelector(`.slot[data-n="${it.name}"]`)?.classList.remove('open'), 2050);
      }
    }
    const html = `
      <div class="inv">${v.items.map((it) => `<div class="slot ${it.low ? 'low' : ''} ${it.parts ? 'stack' : ''} ${(this.openUntil.get(it.name) ?? 0) > now ? 'open' : ''}" data-n="${it.name}" title="${it.name}"><span>${it.icon}</span><b>${it.n}</b>${
        it.parts ? `<div class="parts">${it.parts.map((p) => `<div class="part"><span>${p.icon}</span><b>${p.n}</b><small>${p.n === 1 ? p.name.replace(/ies$/, 'y').replace(/s$/, '') : p.name}</small></div>`).join('')}</div>` : ''}</div>`).join('')}</div>
      <div class="tools">${v.tools.map((t) => `<span class="tool" title="${t.name}">${t.icon}</span>`).join('')}</div>
      <div class="hp"><span>❤️</span><div class="hpbar big"><i style="width:${(v.hp / v.max) * 100}%"></i></div><b>${Math.ceil(v.hp)}</b></div>
      <div class="mom" title="Momentum: type words with no mistakes">${'◆'.repeat(v.momentum)}${'◇'.repeat(5 - v.momentum)}</div>`;
    if (this.vitals.innerHTML !== html) this.vitals.innerHTML = html;
  }

  /** Short message that stays a few seconds, stacked so they never overlap. */
  toast(text: string, ms = 4000, big = false): void {
    const el = document.createElement('div');
    el.className = `toast ${big ? 'big' : ''}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    setTimeout(() => el.classList.add('out'), ms - 400);
    setTimeout(() => el.remove(), ms);
  }

  /** On-screen keyboard with the needed key (and Shift) highlighted. Pass '' to hide. */
  showKey(ch: string): void {
    if (!ch) { this.kbd.hidden = true; return; }
    const rows = ['1234567890-=', 'qwertyuiop[]', "asdfghjkl;'", 'zxcvbnm,./'];
    const SHIFTED: Record<string, string> = { '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0', _: '-', '+': '=',
      '{': '[', '}': ']', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/' };
    const base = SHIFTED[ch] ?? ch.toLowerCase();
    const shift = !!SHIFTED[ch] || ch !== ch.toLowerCase();
    const safe = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const key = (k: string, extra = '') => `<span class="k ${k === base ? 'on' : ''} ${extra}">${safe(k.toUpperCase())}</span>`;
    this.kbd.innerHTML = rows.map((r, i) => `<div class="kr r${i}">${i === 3 ? `<span class="k wide ${shift ? 'on' : ''}">SHIFT</span>` : ''}${[...r].map((k) => key(k)).join('')}${i === 3 ? `<span class="k wide ${shift ? 'on' : ''}">SHIFT</span>` : ''}</div>`).join('')
      + `<div class="kr"><span class="k space ${base === ' ' ? 'on' : ''}">SPACE</span></div>`
      + `<div class="kcap">Find the glowing key${shift ? ' (hold SHIFT too)' : ''}</div>`;
    this.kbd.hidden = false;
  }

  setQuest(html: string): void { if (this.quest.innerHTML !== html) this.quest.innerHTML = html; }

  /** Dialogue that waits for any key (or click). The key is swallowed, not typed. */
  dialog(who: string, text: string, color: string): Promise<void> {
    const safe = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    clearTimeout(this.speechTimer);
    this.speech.classList.remove('task');
    this.speech.classList.add('confirm');
    this.speech.innerHTML = `<b style="color:${color}">${safe(who)}</b> ${safe(text)}<button class="anykey">Press <span class="kc">ENTER</span> ▸</button>`;
    this.speech.hidden = false;
    return new Promise((resolve) => {
      const armedAt = performance.now();
      const finish = () => {
        window.removeEventListener('keydown', onKey, true);
        this.speech.hidden = true;
        resolve();
      };
      // Only Enter/Tab continue (typing letters can't skip a line by accident). Other keys are swallowed.
      const onKey = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (performance.now() - armedAt < 400 || e.repeat) return;
        if (e.key === 'Enter' || e.key === 'Tab') finish();
      };
      window.addEventListener('keydown', onKey, true);
      this.speech.querySelector('.anykey')!.addEventListener('click', finish, { once: true });
    });
  }

  /** A job the player must do: stays up until cleared. */
  task(who: string, text: string, color: string): void {
    const safe = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    clearTimeout(this.speechTimer);
    this.speech.classList.add('task');
    this.speech.classList.remove('confirm');
    this.speech.innerHTML = `<b style="color:${color}">${safe(who)}</b> ${safe(text)}`;
    this.speech.hidden = false;
  }

  clearTask(): void { if (this.speech.classList.contains('task')) this.speech.hidden = true; }

  /** Character dialogue line, shown for a few seconds. */
  say(who: string, text: string, color: string): void {
    const safe = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // keep normal spaces so text wraps
    this.speech.innerHTML = `<b style="color:${color}">${safe(who)}</b> ${safe(text)}`;
    this.speech.hidden = false;
    clearTimeout(this.speechTimer);
    this.speechTimer = window.setTimeout(() => { this.speech.hidden = true; }, 3500 + text.length * 45);
  }

  /** Raw HTML panel (callers escape user-facing text). Pass null to hide. */
  setPanel(html: string | null): void {
    this.panel.hidden = html === null;
    if (html !== null) this.panel.innerHTML = html;
  }

  /** A smaller second line under the words to type (journey: the chest word you can Tab to). */
  private altEl: HTMLDivElement | null = null;
  setAlt(html: string | null, cls = ''): void {
    if (!this.altEl) { this.altEl = document.createElement('div'); this.prompt.parentElement!.appendChild(this.altEl); }
    const c = `jalt ${cls}`.trim();
    if (this.altEl.className !== c) this.altEl.className = c;
    this.altEl.hidden = !html;
    if (html && this.altEl.innerHTML !== html) this.altEl.innerHTML = html;
  }

  showSession(s: TypingSession, label: string, showHomeRow: boolean, waiting = false, coach = false, action = ''): void {
    const safe = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `${action ? `<span class="chip">${safe(action)}</span>` : ''}${safe(label)}`;
    if (this.label.innerHTML !== html) this.label.innerHTML = html;
    this.label.hidden = !label && !action;
    this.prompt.hidden = !s.target;
    this.coach.hidden = !coach || !s.expected;
    if (coach && s.expected) {
      const k = s.expected === ' ' ? 'SPACE' : s.expected.toUpperCase();
      const cap = s.expected !== s.expected.toLowerCase() ? '<div class="kcap">Hold Shift for a capital</div>' : '';
      this.coach.innerHTML = `<span class="keycap">${esc(k)}</span><div class="kcap">Type this!</div>${cap}`;
    }
    this.prompt.classList.toggle('wait', waiting);
    const done = s.target.slice(0, s.pos);
    const cur = s.target.slice(s.pos, s.pos + 1);
    const rest = s.target.slice(s.pos + 1);
    this.prompt.innerHTML = `<span class="done">${esc(done)}</span><span class="cur">${esc(cur)}</span>${esc(rest)}`;
    const next = s.expected.toLowerCase();
    this.keys.innerHTML = showHomeRow
      ? HOME_ROW.map((k) => {
          const cls = k === 'f' || k === 'j' ? 'anchor' : '';
          const style = k === next ? ' style="outline:2px solid #fff"' : '';
          return `<b class="${cls}"${style}>${esc(k.toUpperCase())}</b>`;
        }).join('')
      : '';
  }

  /** Brief floating rating above the prompt. */
  pop(main: string, sub: string): void {
    const el = document.createElement('div');
    el.className = 'starpop';
    el.innerHTML = `${esc(main)}<small>${esc(sub)}</small>`;
    this.prompt.parentElement!.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  slip(): void {
    this.prompt.classList.remove('slip');
    void this.prompt.offsetWidth; // restart animation
    this.prompt.classList.add('slip');
    // Clear it when done, so hiding/showing the box later doesn't replay the shake.
    this.prompt.addEventListener('animationend', () => this.prompt.classList.remove('slip'), { once: true });
  }

  setStats(lines: string[]): void {
    this.stats.innerHTML = lines.join('<br>');
  }
}
