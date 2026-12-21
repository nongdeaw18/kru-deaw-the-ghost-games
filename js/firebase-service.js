import { loadAssetsManifest, loadFirebaseConfig } from './config.js';

const FB_APP_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
const FB_DB_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export function calculateGhostSplit(targetGhostCount, exorcistCount) {
  const target = Math.max(1, Number(targetGhostCount) || 4);
  if (exorcistCount <= 0) {
    return { totalGhosts: target, perExorcist: 0, adjusted: false };
  }
  if (exorcistCount === 1) {
    return { totalGhosts: target, perExorcist: target, adjusted: false };
  }
  if (target % exorcistCount === 0) {
    return { totalGhosts: target, perExorcist: target / exorcistCount, adjusted: false };
  }
  const perExorcist = Math.ceil(target / exorcistCount);
  const totalGhosts = perExorcist * exorcistCount;
  return { totalGhosts, perExorcist, adjusted: true };
}

class FirebaseService {
  constructor() {
    this.sdk = null;
    this.app = null;
    this.db = null;
    this.roomCode = null;
    this.playerId = this._getOrCreatePlayerId();
    this.roomUnsub = null;
    this.lastSyncAt = 0;
  }

  _getOrCreatePlayerId() {
    let id = sessionStorage.getItem('phantom_player_id');
    if (!id) {
      id = 'p_' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('phantom_player_id', id);
    }
    return id;
  }

  isConfigured() {
    const cfg = loadFirebaseConfig();
    return Boolean(cfg && cfg.apiKey && cfg.databaseURL);
  }

  async init() {
    let cfg = loadFirebaseConfig();
    if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
      const manifest = await loadAssetsManifest();
      if (manifest?.firebase?.apiKey && manifest?.firebase?.databaseURL) {
        cfg = manifest.firebase;
      }
    }
    if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
      throw new Error('ยังไม่ได้ตั้งค่า Firebase Config (เข้าไปตั้งค่าได้ที่ไอคอนรูปเฟืองหน้าแรก)');
    }

    if (!this.sdk) {
      const [appMod, dbMod] = await Promise.all([import(FB_APP_URL), import(FB_DB_URL)]);
      this.sdk = { ...appMod, ...dbMod };
    }

    if (!this.app) {
      this.app = this.sdk.initializeApp(cfg, 'phantom-lens-' + Date.now());
      this.db = this.sdk.getDatabase(this.app);
    }
    return true;
  }

  async reinitWithNewConfig() {
    this.app = null;
    this.db = null;
    return this.init();
  }

  _roomRef(subPath = '') {
    const base = `rooms/${this.roomCode}${subPath ? '/' + subPath : ''}`;
    return this.sdk.ref(this.db, base);
  }

  async createRoom(playerName, settings, onRoomUpdate) {
    await this.init();
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    this.roomCode = code;

    const roomData = {
      code,
      hostId: this.playerId,
      status: 'lobby',
      createdAt: Date.now(),
      config: {
        targetGhostCount: settings.multiplayer.targetGhostCount,
        timeLimitSec: settings.multiplayer.timeLimitSec,
        blindZoneMeters: settings.multiplayer.blindZoneMeters,
      },
      players: {
        [this.playerId]: {
          id: this.playerId,
          name: playerName || 'ผู้เล่น',
          role: 'hunter',
          joinedAt: Date.now(),
        },
      },
    };

    await this.sdk.set(this._roomRef(), roomData);
    this._attachOnDisconnect();
    this._subscribeRoom(onRoomUpdate);
    return code;
  }

  async joinRoom(roomCode, playerName, onRoomUpdate) {
    await this.init();
    const code = roomCode.trim().toUpperCase();
    if (!code) throw new Error('กรุณากรอกรหัสห้อง');

    const snap = await this.sdk.get(this.sdk.ref(this.db, `rooms/${code}`));
    if (!snap.exists()) {
      throw new Error(`ไม่พบห้องรหัส "${code}"`);
    }

    this.roomCode = code;
    await this.sdk.set(this._roomRef(`players/${this.playerId}`), {
      id: this.playerId,
      name: playerName || 'ผู้เล่น',
      role: 'hunter',
      joinedAt: Date.now(),
    });

    this._attachOnDisconnect();
    this._subscribeRoom(onRoomUpdate);
    return code;
  }

  _attachOnDisconnect() {
    if (!this.roomCode || !this.db) return;
    const playerRef = this._roomRef(`players/${this.playerId}`);
    this.sdk.onDisconnect(playerRef).remove();
  }

  _subscribeRoom(onRoomUpdate) {
    if (this.roomUnsub) {
      this.roomUnsub();
      this.roomUnsub = null;
    }
    const ref = this._roomRef();
    this.roomUnsub = this.sdk.onValue(ref, (snap) => {
      onRoomUpdate(snap.exists() ? snap.val() : null);
    });
  }

  async setRole(role) {
    if (!this.roomCode) return;
    await this.sdk.update(this._roomRef(`players/${this.playerId}`), { role });
  }

  async throttledUpdatePosition(lat, lng, heading) {
    if (!this.roomCode || lat == null || lng == null) return;
    const now = Date.now();
    if (now - this.lastSyncAt < 1600) return; // Spark Plan quota protection
    this.lastSyncAt = now;
    await this.sdk.update(this._roomRef(`players/${this.playerId}`), {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      heading: Math.round(heading || 0),
    });
  }

  async startMatch(roomData, settings) {
    if (!this.roomCode) return;
    const players = Object.values(roomData.players || {});
    const exorcists = players.filter((p) => p.role === 'exorcist');
    const split = calculateGhostSplit(settings.multiplayer.targetGhostCount, exorcists.length);

    await this.sdk.update(this._roomRef(), {
      status: 'placing',
      winner: null,
      huntStartedAt: null,
      lureEvent: null,
      ghosts: null,
      matchConfig: {
        totalGhosts: split.totalGhosts,
        perExorcist: split.perExorcist,
        timeLimitSec: settings.multiplayer.timeLimitSec,
        blindZoneMeters: settings.multiplayer.blindZoneMeters,
      },
    });
  }

  async placeGhost({ lat, lng, heading, lungeDir, ghostName, idleMotion, shadowIndex, eyesIndex }, roomData) {
    if (!this.roomCode) return;
    const ghostId = 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
    const ghostObj = {
      id: ghostId,
      ownerId: this.playerId,
      lat,
      lng,
      heading: heading || 0,
      ghostName: ghostName || 'วิญญาณ',
      idleMotion: idleMotion || 'pulse',
      lungeDir: lungeDir || 'random',
      shadowIndex: shadowIndex ?? -1,
      eyesIndex: eyesIndex ?? -1,
      captured: false,
      placedAt: Date.now(),
    };

    await this.sdk.set(this._roomRef(`ghosts/${ghostId}`), ghostObj);

    const currentCount = Object.keys(roomData.ghosts || {}).length + 1;
    const totalNeeded = roomData.matchConfig?.totalGhosts || 1;
    if (currentCount >= totalNeeded) {
      await this.sdk.update(this._roomRef(), {
        status: 'hunting',
        huntStartedAt: Date.now(),
      });
    }
  }

  async captureGhost(ghostId, roomData) {
    if (!this.roomCode) return;
    await this.sdk.update(this._roomRef(`ghosts/${ghostId}`), {
      captured: true,
      capturedBy: this.playerId,
      capturedAt: Date.now(),
    });

    const ghosts = Object.values(roomData.ghosts || {});
    const remaining = ghosts.filter((g) => g.id !== ghostId && !g.captured).length;
    if (remaining === 0) {
      await this.sdk.update(this._roomRef(), {
        status: 'ended',
        winner: 'hunter',
      });
    }
  }

  async endByTimeout() {
    if (!this.roomCode) return;
    await this.sdk.update(this._roomRef(), {
      status: 'ended',
      winner: 'exorcist',
    });
  }

  async sendLureLaugh(ghostId, pan) {
    if (!this.roomCode) return;
    await this.sdk.set(this._roomRef('lureEvent'), {
      id: Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      ghostId,
      pan,
      from: this.playerId,
      ts: Date.now(),
    });
  }

  async resetForRematch() {
    if (!this.roomCode) return;
    await this.sdk.update(this._roomRef(), {
      status: 'lobby',
      winner: null,
      huntStartedAt: null,
      lureEvent: null,
      ghosts: null,
    });
  }

  async leaveRoom() {
    if (this.roomUnsub) {
      this.roomUnsub();
      this.roomUnsub = null;
    }
    if (this.roomCode && this.db) {
      try {
        await this.sdk.remove(this._roomRef(`players/${this.playerId}`));
      } catch {
        // Ignore network errors on leave
      }
    }
    this.roomCode = null;
  }
}

export const firebaseService = new FirebaseService();
