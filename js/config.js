export const ADMIN_PIN = '12345';

const SETTINGS_KEY = 'phantom_lens_settings_v4';
const FIREBASE_KEY = 'phantom_lens_firebase_v1';
const SCORES_KEY = 'kru_deaw_ghost_scores_v1';
const DB_NAME = 'phantom_lens_media_db';
const DB_STORE = 'media';

export function loadLocalScoreBoard() {
  try {
    const raw = localStorage.getItem(SCORES_KEY);
    if (!raw) return { totalScore: 0, ghostsCaught: 0, history: [] };
    const parsed = JSON.parse(raw);
    return {
      totalScore: Number(parsed.totalScore) || 0,
      ghostsCaught: Number(parsed.ghostsCaught) || 0,
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return { totalScore: 0, ghostsCaught: 0, history: [] };
  }
}

export function recordLocalScore({ points, darknessPts = 0, distancePts = 0, penalty = 0, reason, caught = false }) {
  const board = loadLocalScoreBoard();
  board.totalScore = Math.max(0, board.totalScore + points);
  if (caught) board.ghostsCaught += 1;
  board.history.unshift({
    points,
    darknessPts,
    distancePts,
    penalty,
    reason,
    ts: Date.now(),
  });
  // Keep only the latest 50 score entries (no image data stored)
  board.history = board.history.slice(0, 50);
  localStorage.setItem(SCORES_KEY, JSON.stringify(board));
  return board;
}

export const DEFAULT_SETTINGS = {
  volumes: {
    whisper: 0.8,
    laugh: 0.9,
    static: 0.5,
    sfx: 0.85,
  },
  enabledAudio: {
    whisper: true,
    laugh: true,
    static: true,
  },
  lungeDirections: {
    fade: true,
    center: true,
    left: true,
    right: true,
    top: true,
    bottom: true,
  },
  lungeChance: 45, // percentage 0-100
  maxLungeScale: 1.8, // 1.2 - 2.4
  playbackSpeed: 1.0, // 0.25 - 3.0 GIF/video/animation speed
  darkThreshold: 25, // 0-255 strict darkness threshold
  spawnDelayMinutes: 0, // minutes after game start before ghost can appear (0 = 1.5s warmup)
  idleMotion: 'fade', // 'fade' | 'pulse' | 'float' | 'flicker'
  showDefaultShadow: true,
  showDefaultEyes: true,
  selectedGhostId: 'ghost_1',
  ghostProfiles: [
    {
      id: 'ghost_1',
      name: 'ผีตัวที่ 1',
      idleMotion: 'fade',
      lungeDir: 'fade',
      lungeChance: 45,
      maxLungeScale: 1.8,
      shadowIndex: -1,
      eyesIndex: -1,
    },
    {
      id: 'ghost_2',
      name: 'ผีตัวที่ 2',
      idleMotion: 'fade',
      lungeDir: 'center',
      lungeChance: 55,
      maxLungeScale: 2.0,
      shadowIndex: -1,
      eyesIndex: -1,
    },
  ],
  sensorBanner: {
    prefix: 'สว่างเกินไป',
    parenLabel: 'ผีอยู่ห่างจากคุณ',
    suffix: 'ต้องปิดไฟหรืออยู่ในที่มืด',
  },
  multiplayer: {
    targetGhostCount: 4,
    timeLimitSec: 180,
    blindZoneMeters: 4,
  },
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      volumes: { ...DEFAULT_SETTINGS.volumes, ...(parsed.volumes || {}) },
      enabledAudio: { ...DEFAULT_SETTINGS.enabledAudio, ...(parsed.enabledAudio || {}) },
      lungeDirections: { ...DEFAULT_SETTINGS.lungeDirections, ...(parsed.lungeDirections || {}) },
      ghostProfiles:
        Array.isArray(parsed.ghostProfiles) && parsed.ghostProfiles.length > 0
          ? parsed.ghostProfiles
          : structuredClone(DEFAULT_SETTINGS.ghostProfiles),
      sensorBanner: { ...DEFAULT_SETTINGS.sensorBanner, ...(parsed.sensorBanner || {}) },
      multiplayer: { ...DEFAULT_SETTINGS.multiplayer, ...(parsed.multiplayer || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  document.documentElement.style.setProperty('--lunge-scale', String(settings.maxLungeScale));
  document.documentElement.style.setProperty('--ghost-speed', String(settings.playbackSpeed || 1));
}

export function loadFirebaseConfig() {
  try {
    const raw = localStorage.getItem(FIREBASE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveFirebaseConfig(configObj) {
  if (!configObj) {
    localStorage.removeItem(FIREBASE_KEY);
    return;
  }
  localStorage.setItem(FIREBASE_KEY, JSON.stringify(configObj));
}

// ==================== IndexedDB Media Store ====================
function openMediaDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMediaItem(key, value) {
  const db = await openMediaDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadMediaItem(key) {
  const db = await openMediaDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearAllMedia() {
  const db = await openMediaDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let _manifestCache = null;
export async function loadAssetsManifest() {
  if (_manifestCache) return _manifestCache;
  try {
    const res = await fetch('./assets/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return null;
    _manifestCache = await res.json();
    return _manifestCache;
  } catch {
    return null;
  }
}
