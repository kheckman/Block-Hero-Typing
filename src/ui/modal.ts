export function openModal(root: HTMLElement, html: string, onClose?: () => void): { el: HTMLDivElement; close: () => void } {
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.innerHTML = `<div class="modalbox"><button class="x" aria-label="Close">✕</button>${html}</div>`;
  root.appendChild(wrap);
  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); onClose?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  wrap.querySelector('.x')!.addEventListener('click', close);
  return { el: wrap.querySelector('.modalbox') as HTMLDivElement, close };
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
