// Read-aloud lines for the setup screens. Pre-recorded with Kokoro TTS (Apache-2.0, voice af_heart);
// regenerate with scripts/gen-voice.py after editing content/voice-lines.json.
import LINES from '../../content/voice-lines.json';

export type VoiceId = keyof typeof LINES;
let current: HTMLAudioElement | null = null;

export function say(id: VoiceId): void {
  current?.pause();
  current = new Audio(`${import.meta.env.BASE_URL}voice/${id}.mp3`);
  current.play().catch(() => { /* blocked or missing: stay quiet */ });
}
export function hush(): void { current?.pause(); current = null; }
/** A small 🔊 button; clicks never reach the card underneath. */
export const speakBtn = (id: VoiceId) => `<span class="say" role="button" tabindex="-1" data-say="${id}" title="Read it to me">🔊</span>`;
export function bindSpeak(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-say]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation(); say(b.dataset.say as VoiceId);
  }));
}
