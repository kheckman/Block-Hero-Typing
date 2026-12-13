import type { TypingSession } from '../typing/engine';

const HOME_ROW = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
}

export class Hud {
  private prompt: HTMLDivElement;
  private label: HTMLDivElement;
  private stats: HTMLDivElement;
  private keys: HTMLDivElement;
  private panel: HTMLDivElement;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="stats"></div>
      <div class="temp">PROTOTYPE · placeholder colors · no audio yet</div>
      <div class="label"></div>
      <div class="prompt"></div>
      <div class="keys"></div>
      <div class="panel" hidden></div>`;
    this.stats = root.querySelector('.stats')!;
    this.label = root.querySelector('.label')!;
    this.prompt = root.querySelector('.prompt')!;
    this.keys = root.querySelector('.keys')!;
    this.panel = root.querySelector('.panel')!;
  }

  /** Raw HTML panel (callers escape user-facing text). Pass null to hide. */
  setPanel(html: string | null): void {
    this.panel.hidden = html === null;
    if (html !== null) this.panel.innerHTML = html;
  }

  showSession(s: TypingSession, label: string, showHomeRow: boolean): void {
    this.label.textContent = label;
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
  }

  setStats(lines: string[]): void {
    this.stats.innerHTML = lines.join('<br>');
  }
}
