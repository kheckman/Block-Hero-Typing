// Player settings, stored on this device.
export interface Settings {
  autoTarget: boolean;   // lock onto the nearest creature between words
  cameraFollow: boolean; // gently turn the camera toward the current target
  followPlayer: boolean; // keep the camera centered on the character (3rd person)
}

const KEY = 'bht.settings.v2';
const DEFAULTS: Settings = { autoTarget: true, cameraFollow: false, followPlayer: false };

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}
