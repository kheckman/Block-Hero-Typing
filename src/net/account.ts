// Optional accounts: username + password only. The username maps to a private,
// non-deliverable address because Supabase Auth requires an email field.
import { supabase } from './supabase';
import type { SaveData, Difficulty } from '../game/save';

const DOMAIN = 'players.typing.heckman.party';
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export interface Profile { display_name: string; public_opt_in: boolean }

const toEmail = (u: string) => `${u.trim().toLowerCase()}@${DOMAIN}`;

export function online(): boolean { return !!supabase; }

export async function currentUser(): Promise<{ username: string } | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  const email = data.session?.user.email;
  return email ? { username: email.split('@')[0] } : null;
}

function friendly(msg: string): string {
  if (/already registered|already exists/i.test(msg)) return 'That username is taken. Try another.';
  if (/invalid login/i.test(msg)) return 'Username or password is wrong.';
  if (/email not confirmed/i.test(msg)) return 'Accounts are not enabled on the server yet.';
  return msg;
}

export async function signUp(username: string, password: string): Promise<string | null> {
  if (!supabase) return 'Online features are not configured.';
  const u = username.trim().toLowerCase();
  if (!USERNAME_RE.test(u)) return 'Username: 3–20 letters, numbers or _.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  const { data, error } = await supabase.auth.signUp({ email: toEmail(u), password });
  if (error) return friendly(error.message);
  if (!data.session) return 'Accounts are not enabled on the server yet.';
  await supabase.rpc('bht_ensure_profile');
  return null;
}

export async function signIn(username: string, password: string): Promise<string | null> {
  if (!supabase) return 'Online features are not configured.';
  const { error } = await supabase.auth.signInWithPassword({ email: toEmail(username), password });
  if (error) return friendly(error.message);
  await supabase.rpc('bht_ensure_profile');
  return null;
}

export async function signOut(): Promise<void> { await supabase?.auth.signOut(); }

export async function getProfile(): Promise<Profile | null> {
  if (!supabase) return null;
  const { data } = await supabase.rpc('bht_ensure_profile');
  return (data as Profile) ?? null;
}

export async function setOptIn(v: boolean): Promise<void> { await supabase?.rpc('bht_set_opt_in', { p_opt_in: v }); }
export async function rerollName(): Promise<string | null> {
  const r = await supabase?.rpc('bht_reroll_name');
  return (r?.data as string) ?? null;
}
export async function deleteAccount(): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.rpc('bht_delete_account');
  if (error) return error.message;
  await supabase.auth.signOut();
  return null;
}

// ---------- Cloud save ----------
export async function loadCloudSave(): Promise<SaveData | null> {
  if (!supabase || !(await currentUser())) return null;
  const { data } = await supabase.from('bht_saves').select('data').maybeSingle();
  return (data?.data as SaveData) ?? null;
}

export async function pushCloudSave(save: SaveData): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) return;
  const { error } = await supabase.from('bht_saves').upsert({ user_id: uid, data: save, saved_at: new Date().toISOString() });
  if (error) console.warn('[bht] cloud save failed:', error.message);
}

// ---------- Leaderboards ----------
export interface RunReport {
  runId: string; difficulty: Difficulty; lettersOnly: boolean;
  points: number; activeMs: number; tasks: number; stars: number; keystrokes: number; completed?: boolean;
}

export async function submitRun(r: RunReport): Promise<string | null> {
  if (!supabase || !(await currentUser())) return null;
  const { data, error } = await supabase.rpc('bht_submit_run', {
    p_run_id: r.runId, p_difficulty: r.difficulty, p_letters_only: r.lettersOnly, p_points: r.points,
    p_active_ms: Math.floor(r.activeMs), p_tasks: r.tasks, p_stars: r.stars, p_keystrokes: r.keystrokes,
    p_completed: !!r.completed,
  });
  if (error) console.warn('[bht] run submit failed:', error.message);
  return error ? error.message : (data as string);
}

export type Board = 'points' | 'time';
export type BoardFilter = 'all' | 'standard' | 'letters';
export interface BoardRow { display_name: string; value: number; letters_only: boolean; at: string }

export async function fetchBoard(board: Board, difficulty: Difficulty, filter: BoardFilter): Promise<BoardRow[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('bht_leaderboard', { p_board: board, p_difficulty: difficulty, p_filter: filter, p_limit: 50 });
  return error ? null : (data as BoardRow[]);
}
