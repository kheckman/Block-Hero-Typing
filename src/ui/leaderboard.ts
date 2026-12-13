// Leaderboards: points or completion time, per difficulty, filter All / Standard / Letters only.
import { fetchBoard, online, type Board, type BoardFilter } from '../net/account';
import { DIFFICULTIES, type Difficulty } from '../game/save';
import { openModal, esc } from './modal';

function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function showLeaderboard(root: HTMLElement, start: Difficulty = 'beginner'): void {
  if (!online()) {
    openModal(root, `<h2>Leaderboards</h2><p>Online features aren't set up in this build.</p>`);
    return;
  }
  let board: Board = 'points', diff: Difficulty = start, filter: BoardFilter = 'all';
  const m = openModal(root, `
    <h2>Leaderboards</h2>
    <div class="tabs" data-g="board"><button data-v="points">Points</button><button data-v="time">Completion time</button></div>
    <div class="tabs" data-g="diff">${DIFFICULTIES.map((d) => `<button data-v="${d.id}">${d.label}</button>`).join('')}</div>
    <div class="tabs" data-g="filter"><button data-v="all">All</button><button data-v="standard">Standard</button><button data-v="letters">Letters &amp; Punctuation</button></div>
    <div class="board">Loading…</div>
    <p class="small">Only players who opted in are shown. Suspicious scores are hidden for review.</p>`);
  const out = m.el.querySelector<HTMLDivElement>('.board')!;
  const sync = () => m.el.querySelectorAll<HTMLDivElement>('.tabs').forEach((t) => {
    const cur = t.dataset.g === 'board' ? board : t.dataset.g === 'diff' ? diff : filter;
    t.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.v === cur));
  });
  const load = async () => {
    sync();
    out.textContent = 'Loading…';
    const rows = await fetchBoard(board, diff, filter);
    if (!rows) { out.textContent = 'Could not load the leaderboard.'; return; }
    if (!rows.length) { out.textContent = board === 'time' ? 'No completed runs yet.' : 'No scores yet. Be the first!'; return; }
    out.innerHTML = `<table>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.display_name)}${r.letters_only ? ' <span class="badge">L&amp;P</span>' : ''}</td><td class="num">${board === 'time' ? fmtTime(r.value) : r.value}</td></tr>`).join('')}</table>`;
  };
  m.el.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => {
    const g = (b.parentElement as HTMLDivElement).dataset.g;
    if (g === 'board') board = b.dataset.v as Board;
    else if (g === 'diff') diff = b.dataset.v as Difficulty;
    else filter = b.dataset.v as BoardFilter;
    load();
  }));
  load();
}
