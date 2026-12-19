// Player settings, stored on this device.
export type CamMode = 'still' | 'follow' | 'pov';
export interface Settings {
  autoTarget: boolean;   // lock onto the nearest creature between words
  cameraFollow: boolean; // follow camera: turn toward the creature you are fighting
  camMode: CamMode;      // still overview (zooms in on actions) / 3rd-person follow / hero's eyes (not built yet)
  camTightness: number;  // 1 (loose, lazy turns) .. 10 (tight, snappy)
  menuPauses: boolean;   // Tab menu pauses the game
  promptMiddle: boolean; // words to type near the middle of the screen (else at the bottom)
  zoom: number;          // still camera: the player's mouse-wheel zoom (1 = normal), used for every later shot
}

const KEY = 'bht.settings.v3';
const DEFAULTS: Settings = { autoTarget: true, cameraFollow: false, camMode: 'still', camTightness: 1, menuPauses: true, promptMiddle: true, zoom: 1 };

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings> & { followPlayer?: boolean };
    if (!raw.camMode) raw.camMode = raw.followPlayer ? 'follow' : 'still'; // older saves
    if (raw.camMode === 'pov') raw.camMode = 'still';                     // not built yet
    delete raw.followPlayer;
    return { ...DEFAULTS, ...raw };
  } catch { return { ...DEFAULTS }; }
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}
