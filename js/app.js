import { loadLocalScoreBoard, loadSettings, recordLocalScore, saveSettings } from './config.js';
import { audioEngine } from './audio-engine.js';
import { CameraLuminance } from './camera-luminance.js';
import { GhostEngine } from './ghost-engine.js';
import { bearingDegrees, computeStereoPan, distanceMeters, sensorManager } from './sensors.js';
import { calculateGhostSplit, firebaseService } from './firebase-service.js';
import { DashboardController } from './dashboard.js';

class PhantomLensApp {
  constructor() {
    this.settings = loadSettings();
    saveSettings(this.settings);
    audioEngine.setSettings(this.settings);

    this.selectedMode = 'solo'; // 'solo' | 'multi'
    this.activeScreen = 'intro';
    this.camera = new CameraLuminance(document.getElementById('camera-video'));
    this.ghostEngine = new GhostEngine();

    this.loopId = null;
    this.lastFrameTime = 0;
    this.soloScore = 0;
    this.lastAnalysis = null;
    this.soloGhostDistMeters = 5;
    this.soloSpawnedAt = 0;
    this.gameStartedAt = 0;
    this.darkDwellMs = 0;

    // Multiplayer state
    this.roomData = null;
    this.sensorState = { lat: null, lng: null, heading: 0, gpsError: null };
    this.huntTimerId = null;
    this.lastLureEventId = null;
    this.lureCooldowns = {}; // ghostId -> timestamp
    this.selectedLurePan = -0.9;
    this.nearestGhost = null;
    this.nearestDist = Infinity;

    this.dashboard = new DashboardController({
      settings: this.settings,
      ghostEngine: this.ghostEngine,
      onSettingsChanged: (s) => {
        this.settings = s;
        audioEngine.setSettings(s);
      },
      onFirebaseUpdated: () => this._updateFirebasePill(),
      showToast: (msg) => this.showToast(msg),
    });

    this._initGridOverlay();
    this._bindIntro();
    this._bindLobby();
    this._bindCameraHUD();
    this._bindMonitor();
    this._bindModals();
    this._updateFirebasePill();
    this._refreshLocalScoreUI();
    this._initPortraitEnforcement();
  }

  _refreshLocalScoreUI() {
    const board = loadLocalScoreBoard();
    document.getElementById('intro-total-score').textContent = board.totalScore;
    document.getElementById('intro-total-ghosts').textContent = board.ghostsCaught;
  }

  _initPortraitEnforcement() {
    const overlay = document.getElementById('portrait-lock-overlay');
    const check = () => {
      const isMobileLandscape =
        window.innerWidth > window.innerHeight && window.innerHeight < 560;
      overlay.classList.toggle('hidden', !isMobileLandscape);
    };
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    check();
  }

  showScreen(name) {
    this.activeScreen = name;
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(`screen-${name}`).classList.add('active');
  }

  showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  _initGridOverlay() {
    const overlay = document.getElementById('grid-overlay');
    overlay.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const cell = document.createElement('div');
      cell.className = 'grid-cell';
      overlay.appendChild(cell);
    }
  }

  // ==================== INTRO ====================
  _bindIntro() {
    const btnSolo = document.getElementById('btn-mode-solo');
    const btnMulti = document.getElementById('btn-mode-multi');

    const selectMode = (mode) => {
      this.selectedMode = mode;
      btnSolo.classList.toggle('active', mode === 'solo');
      btnMulti.classList.toggle('active', mode === 'multi');
    };

    btnSolo.addEventListener('click', () => selectMode('solo'));
    btnMulti.addEventListener('click', () => selectMode('multi'));

    document.getElementById('btn-open-settings').addEventListener('click', () => {
      this.dashboard.openPinPrompt();
    });

    document.getElementById('btn-enter-game').addEventListener('click', async () => {
      const msgEl = document.getElementById('intro-permission-msg');
      msgEl.classList.add('hidden');

      try {
        await audioEngine.unlock();
        await this.ghostEngine.reloadCustomSprites();
        if (screen.orientation?.lock) {
          screen.orientation.lock('portrait').catch(() => {});
        }

        if (this.selectedMode === 'solo') {
          await this.camera.start();
          this.startSoloMode();
        } else {
          await sensorManager.requestPermissionsAndStart((s) => {
            this.sensorState = s;
            this._onSensorUpdate();
          });
          this.showScreen('lobby');
        }
      } catch (err) {
        msgEl.textContent = err.message;
        msgEl.classList.remove('hidden');
      }
    });
  }

  // ==================== SOLO MODE ====================
  startSoloMode() {
    this.soloScore = 0;
    this.soloSpawnedAt = 0;
    this.gameStartedAt = Date.now();
    this.darkDwellMs = 0;
    this.ghostEngine.hide(true);
    audioEngine.setLightBlocked(true);
    sensorManager.startLightSensor();
    const board = loadLocalScoreBoard();
    this.showScreen('camera');
    document.getElementById('hud-mode-badge').textContent = 'SOLO';
    document.getElementById('hud-timer').classList.add('hidden');
    document.getElementById('hud-quota').classList.remove('hidden');
    document.getElementById('hud-quota').textContent = `คะแนน: ${board.totalScore} | เก็บผี: ${this.soloScore}`;
    document.getElementById('hunter-signal-bar').classList.add('hidden');
    document.getElementById('controls-shutter').classList.remove('hidden');
    document.getElementById('controls-exorcist-place').classList.add('hidden');

    this._startCameraAnalysisLoop();
  }

  _startCameraAnalysisLoop() {
    this._stopCameraAnalysisLoop();
    this.lastFrameTime = performance.now();

    const tick = (now) => {
      const dt = now - this.lastFrameTime;
      if (dt >= 140) {
        this.lastFrameTime = now;
        this._processCameraFrame(dt);
      }
      this.loopId = requestAnimationFrame(tick);
    };
    this.loopId = requestAnimationFrame(tick);
  }

  _stopCameraAnalysisLoop() {
    if (this.loopId) {
      cancelAnimationFrame(this.loopId);
      this.loopId = null;
    }
  }

  _processCameraFrame(dt) {
    const analysis = this.camera.analyze3x3();
    if (!analysis) return;
    this.lastAnalysis = analysis;

    const cells = document.querySelectorAll('#grid-overlay .grid-cell');
    cells.forEach((c, idx) => c.classList.toggle('darkest', idx === analysis.darkestIndex));

    const warnEl = document.getElementById('cam-warning-banner');
    const lockRing = document.getElementById('vf-lock-ring');
    const isExorcistPlacing =
      this.selectedMode === 'multi' && this.roomData?.status === 'placing';

    if (isExorcistPlacing) {
      this.ghostEngine.hide(true);
      audioEngine.setLightBlocked(true);
      warnEl.classList.toggle('hidden', analysis.minLum <= this.settings.darkThreshold);
      warnEl.textContent = 'แนะนำให้เดินหามุมมืดเพื่อซ่อนผี';
      return;
    }

    const thresh = this.settings.darkThreshold || 25;
    const cameraDark =
      analysis.minLum <= thresh &&
      analysis.avgLum <= thresh * 1.4 &&
      analysis.maxLum <= thresh * 2.2;
    const sensorDark =
      !sensorManager.hasLightSensor ||
      sensorManager.lux === null ||
      sensorManager.lux <= 15;
    const isDarkEnough = cameraDark && sensorDark;

    if (!isDarkEnough) {
      this.darkDwellMs = 0;
      const sb = this.settings.sensorBanner || {};
      const prefix = (sb.prefix ?? 'สว่างเกินไป').trim();
      const parenLabel = (sb.parenLabel ?? 'ผีอยู่ห่างจากคุณ').trim();
      const suffix = (sb.suffix ?? 'ต้องปิดไฟหรืออยู่ในที่มืด').trim();

      const numVal =
        sensorManager.hasLightSensor && sensorManager.lux !== null
          ? Math.round(sensorManager.lux)
          : Math.round(analysis.avgLum);

      const parts = [];
      if (prefix) parts.push(prefix);
      if (parenLabel) parts.push(`(${parenLabel} ${numVal})`);
      else if (prefix || suffix) parts.push(`(${numVal})`);
      const head = parts.join(' ');
      const fullText = head && suffix ? `${head} — ${suffix}` : head || suffix;

      if (fullText) {
        warnEl.textContent = fullText;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }

      lockRing.classList.remove('locked');
      this.soloSpawnedAt = 0;
      this.ghostEngine.hide(true);
      audioEngine.setLightBlocked(true);
      return;
    }

    // Enforce configured spawn delay (in minutes) + 0.9s continuous darkness silently
    this.darkDwellMs += dt;
    const requiredDelayMs = Math.max(1500, (this.settings.spawnDelayMinutes || 0) * 60 * 1000);
    const elapsedSinceStart = Date.now() - this.gameStartedAt;
    if (elapsedSinceStart < requiredDelayMs || this.darkDwellMs < 900) {
      warnEl.classList.add('hidden');
      this.ghostEngine.hide(true);
      audioEngine.setLightBlocked(true);
      return;
    }

    audioEngine.setLightBlocked(false);
    warnEl.classList.add('hidden');

    // In Hunter multi mode, only manifest ghost if within Blind Zone (or <= 10m)
    if (this.selectedMode === 'multi' && this.roomData?.status === 'hunting') {
      const blindZone = this.roomData.matchConfig?.blindZoneMeters || 4;
      if (!this.nearestGhost || this.nearestDist > Math.max(blindZone + 3, 8)) {
        this.ghostEngine.hide(true);
        audioEngine.setLightBlocked(true);
        lockRing.classList.remove('locked');
        return;
      }
    }

    audioEngine.setLightBlocked(false);
    warnEl.classList.add('hidden');

    // Show red eyes & shadow in darkest 3x3 zone using selected Ghost Profile
    if (!this.ghostEngine.visible) {
      this.soloGhostDistMeters = Number((2 + Math.random() * 10).toFixed(1));
      this.soloSpawnedAt = Date.now();
      if (this.selectedMode === 'multi' && this.nearestGhost) {
        this.ghostEngine.applyProfile({
          name: this.nearestGhost.ghostName,
          idleMotion: this.nearestGhost.idleMotion,
          lungeDir: this.nearestGhost.lungeDir,
          shadowIndex: this.nearestGhost.shadowIndex,
          eyesIndex: this.nearestGhost.eyesIndex,
          maxLungeScale: this.settings.maxLungeScale,
          lungeChance: this.settings.lungeChance,
        });
      } else {
        const list = this.settings.ghostProfiles || [];
        const picked = list[Math.floor(Math.random() * list.length)] || null;
        this.ghostEngine.applyProfile(picked);
      }
    }
    const activeMotion = this.ghostEngine.activeProfile?.idleMotion || this.settings.idleMotion;
    this.ghostEngine.showInCell(analysis.darkestCol, analysis.darkestRow, activeMotion);
    lockRing.classList.toggle('locked', analysis.darkestIndex === 4);

    // Solo timeout penalty if ghost stays uncaptured for > 18s
    if (this.selectedMode === 'solo' && this.soloSpawnedAt && Date.now() - this.soloSpawnedAt > 18000) {
      this.soloSpawnedAt = Date.now();
      const board = recordLocalScore({ points: -50, penalty: 50, reason: 'ถ่ายไม่ทันเวลา (Solo)' });
      document.getElementById('hud-quota').textContent = `คะแนน: ${board.totalScore} | เก็บผี: ${this.soloScore}`;
      this.showToast('ผีหนีไปแล้ว! หัก -50 คะแนน (ถ่ายไม่ทันเวลา)');
      this.ghostEngine.hide();
      return;
    }

    // Stereo panning based on horizontal 3x3 column (or GPS bearing in multi)
    let pan = (analysis.darkestCol - 1) * 0.75;
    if (this.selectedMode === 'multi' && this.nearestGhost && this.sensorState.lat != null) {
      const bearing = bearingDegrees(
        this.sensorState.lat,
        this.sensorState.lng,
        this.nearestGhost.lat,
        this.nearestGhost.lng
      );
      pan = computeStereoPan(this.sensorState.heading, bearing);
    }

    audioEngine.playWhisper(pan);
    audioEngine.playStatic(pan, 0.5);

    const forcedDir =
      this.selectedMode === 'multi' && this.nearestGhost
        ? this.nearestGhost.lungeDir
        : this.ghostEngine.activeProfile?.lungeDir || 'random';
    this.ghostEngine.maybeTriggerLunge(this.settings, dt, forcedDir);
  }

  // ==================== CAMERA HUD & SHUTTER ====================
  _bindCameraHUD() {
    document.getElementById('btn-toggle-mute').addEventListener('click', () => {
      const muted = audioEngine.setMuted(!audioEngine.isMuted());
      document.getElementById('btn-toggle-mute').textContent = muted ? '🔇' : '🔊';
    });

    document.getElementById('btn-cam-exit').addEventListener('click', async () => {
      this._stopCameraAnalysisLoop();
      this.ghostEngine.hide(true);
      audioEngine.stopAll();
      audioEngine.setLightBlocked(false);
      sensorManager.stopLightSensor();
      this.camera.stop();
      if (this.selectedMode === 'multi') {
        await firebaseService.leaveRoom();
        this.roomData = null;
      }
      this.showScreen('intro');
    });

    document.getElementById('btn-shutter').addEventListener('click', () => this._handleShutter());

    document.getElementById('btn-place-ghost').addEventListener('click', () =>
      this._handleExorcistPlaceGhost()
    );
  }

  async _handleShutter() {
    const flash = document.getElementById('shutter-flash');
    flash.classList.remove('flash');
    void flash.offsetWidth;
    flash.classList.add('flash');
    audioEngine.playShutter();

    const captured = this.ghostEngine.visible;
    const polaroidCanvas = document.getElementById('polaroid-canvas');
    this.camera.capturePolaroid(polaroidCanvas, this.ghostEngine.getRenderSnapshot(captured));

    const stamp = document.getElementById('polaroid-stamp');
    const title = document.getElementById('polaroid-title');
    const desc = document.getElementById('polaroid-desc');

    if (captured) {
      const caughtName = this.ghostEngine.activeProfile?.name || 'วิญญาณ';
      stamp.textContent = 'GHOST CAPTURED';
      stamp.style.borderColor = '#dc2626';
      stamp.style.color = '#dc2626';
      title.textContent = `ถ่ายติด: ${caughtName}!`;
      audioEngine.playGhostLaugh(0);

      // Calculate score from darkness & distance
      const thresh = this.settings.darkThreshold || 75;
      const minLum = this.lastAnalysis?.minLum ?? thresh * 0.5;
      const darknessPts = Math.max(50, Math.round(((thresh - Math.min(thresh, minLum)) / thresh) * 100) + 50);
      const distMeters =
        this.selectedMode === 'multi' && Number.isFinite(this.nearestDist)
          ? this.nearestDist
          : this.soloGhostDistMeters;
      const distancePts = Math.min(150, Math.max(15, Math.round(distMeters * 12)));
      const gained = darknessPts + distancePts;

      const board = recordLocalScore({
        points: gained,
        darknessPts,
        distancePts,
        caught: true,
        reason: `จับผีสำเร็จ (มืด +${darknessPts}, ระยะ ${distMeters.toFixed(1)}ม. +${distancePts})`,
      });
      this._refreshLocalScoreUI();

      if (this.selectedMode === 'solo') {
        this.soloScore += 1;
        this.soloSpawnedAt = 0;
        document.getElementById('hud-quota').textContent = `คะแนน: ${board.totalScore} | เก็บผี: ${this.soloScore}`;
        desc.textContent = `+${gained} คะแนน (ความมืด +${darknessPts} • ระยะ ${distMeters.toFixed(1)}ม. +${distancePts}) | รวม ${board.totalScore}`;
      } else if (this.nearestGhost && this.roomData?.status === 'hunting') {
        desc.textContent = `กำจัดเป้าหมายสำเร็จ! +${gained} คะแนน (รวม ${board.totalScore})`;
        await firebaseService.captureGhost(this.nearestGhost.id, this.roomData);
      }
      this.ghostEngine.pickRandomVariant();
    } else {
      const board = recordLocalScore({
        points: -25,
        penalty: 25,
        reason: 'ถ่ายรูปผีผิดจุด',
      });
      this._refreshLocalScoreUI();
      if (this.selectedMode === 'solo') {
        document.getElementById('hud-quota').textContent = `คะแนน: ${board.totalScore} | เก็บผี: ${this.soloScore}`;
      }
      stamp.textContent = 'NO ENTITY (-25)';
      stamp.style.borderColor = '#52525b';
      stamp.style.color = '#52525b';
      title.textContent = 'ถ่ายรูปผีผิด! (-25 คะแนน)';
      desc.textContent = `ไม่พบวิญญาณในเฟรม ถูกหัก 25 คะแนน (คะแนนรวม: ${board.totalScore})`;
    }

    document.getElementById('modal-polaroid').classList.remove('hidden');
  }

  _bindModals() {
    document.getElementById('btn-close-polaroid').addEventListener('click', () => {
      document.getElementById('modal-polaroid').classList.add('hidden');
    });

    document.getElementById('btn-rematch').addEventListener('click', async () => {
      document.getElementById('modal-gameover').classList.add('hidden');
      await firebaseService.resetForRematch();
    });

    document.getElementById('btn-gameover-home').addEventListener('click', async () => {
      document.getElementById('modal-gameover').classList.add('hidden');
      this._stopCameraAnalysisLoop();
      this.camera.stop();
      await firebaseService.leaveRoom();
      this.roomData = null;
      this.showScreen('intro');
    });
  }

  // ==================== LOBBY & MULTIPLAYER ====================
  _updateFirebasePill() {
    const pill = document.getElementById('fb-status-pill');
    if (firebaseService.isConfigured()) {
      pill.textContent = 'พร้อมเชื่อม Firebase';
      pill.className = 'pill pill-ok';
    } else {
      pill.textContent = 'ยังไม่เชื่อม Firebase';
      pill.className = 'pill pill-warn';
    }
  }

  _bindLobby() {
    document.getElementById('btn-lobby-back').addEventListener('click', async () => {
      await firebaseService.leaveRoom();
      this.roomData = null;
      this.showScreen('intro');
    });

    document.getElementById('btn-create-room').addEventListener('click', async () => {
      const name = document.getElementById('input-player-name').value.trim() || 'ผู้เล่น';
      const errEl = document.getElementById('lobby-error');
      errEl.classList.add('hidden');
      try {
        await firebaseService.createRoom(name, this.settings, (room) => this._onRoomUpdate(room));
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    document.getElementById('btn-join-room').addEventListener('click', async () => {
      const name = document.getElementById('input-player-name').value.trim() || 'ผู้เล่น';
      const code = document.getElementById('input-room-code').value.trim();
      const errEl = document.getElementById('lobby-error');
      errEl.classList.add('hidden');
      try {
        await firebaseService.joinRoom(code, name, (room) => this._onRoomUpdate(room));
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    document.getElementById('btn-copy-room').addEventListener('click', () => {
      if (this.roomData?.code) {
        navigator.clipboard?.writeText(this.roomData.code);
        this.showToast(`คัดลอกรหัสห้อง ${this.roomData.code} แล้ว`);
      }
    });

    document.getElementById('btn-role-exorcist').addEventListener('click', () => {
      firebaseService.setRole('exorcist');
    });
    document.getElementById('btn-role-hunter').addEventListener('click', () => {
      firebaseService.setRole('hunter');
    });

    document.getElementById('btn-start-match').addEventListener('click', async () => {
      if (!this.roomData) return;
      await firebaseService.startMatch(this.roomData, this.settings);
    });

    document.getElementById('btn-leave-room').addEventListener('click', async () => {
      await firebaseService.leaveRoom();
      this.roomData = null;
      document.getElementById('lobby-join-panel').classList.remove('hidden');
      document.getElementById('lobby-room-panel').classList.add('hidden');
    });
  }

  async _onRoomUpdate(room) {
    this.roomData = room;
    if (!room) {
      document.getElementById('lobby-join-panel').classList.remove('hidden');
      document.getElementById('lobby-room-panel').classList.add('hidden');
      return;
    }

    const me = room.players?.[firebaseService.playerId];
    const myRole = me?.role || 'hunter';

    if (room.status === 'lobby') {
      this._stopHuntTimer();
      this._stopCameraAnalysisLoop();
      this.camera.stop();
      document.getElementById('modal-gameover').classList.add('hidden');
      if (this.activeScreen !== 'lobby') this.showScreen('lobby');
      this._renderLobbyRoom(room, myRole);
      return;
    }

    if (room.status === 'placing') {
      if (myRole === 'exorcist') {
        await this.camera.start();
        this.showScreen('camera');
        this._setupExorcistPlacingHUD(room);
        this._startCameraAnalysisLoop();
      } else {
        this.showScreen('lobby');
        document.getElementById('lobby-split-info').textContent =
          'ฝั่งหมอผีกำลังเดินซ่อนผีตามมุมมืด... กรุณารอสักครู่';
      }
      return;
    }

    if (room.status === 'hunting') {
      if (myRole === 'exorcist') {
        this._stopCameraAnalysisLoop();
        this.camera.stop();
        this.showScreen('monitor');
        this._renderMonitorScreen(room);
      } else {
        await this.camera.start();
        this.showScreen('camera');
        this._setupHunterHUD(room);
        this._startCameraAnalysisLoop();
        this._checkIncomingLure(room);
      }
      this._startHuntTimer(room);
      return;
    }

    if (room.status === 'ended') {
      this._stopHuntTimer();
      this._showGameOverModal(room);
    }
  }

  _renderLobbyRoom(room, myRole) {
    document.getElementById('lobby-join-panel').classList.add('hidden');
    document.getElementById('lobby-room-panel').classList.remove('hidden');
    document.getElementById('display-room-code').textContent = room.code;

    document.getElementById('btn-role-exorcist').classList.toggle('active', myRole === 'exorcist');
    document.getElementById('btn-role-hunter').classList.toggle('active', myRole === 'hunter');

    const players = Object.values(room.players || {});
    const exorcists = players.filter((p) => p.role === 'exorcist');
    const hunters = players.filter((p) => p.role === 'hunter');

    document.getElementById('lobby-player-count').textContent = players.length;
    const listEl = document.getElementById('lobby-players-list');
    listEl.innerHTML = '';
    players.forEach((p) => {
      const li = document.createElement('li');
      const roleLabel = p.role === 'exorcist' ? 'หมอผี' : 'ผู้ล่า';
      li.innerHTML = `<span>${p.name}${p.id === firebaseService.playerId ? ' (คุณ)' : ''}</span><span class="pill">${roleLabel}</span>`;
      listEl.appendChild(li);
    });

    const targetCount = this.settings.multiplayer.targetGhostCount;
    const split = calculateGhostSplit(targetCount, exorcists.length);
    const splitInfo = document.getElementById('lobby-split-info');

    if (exorcists.length === 0) {
      splitInfo.textContent = 'รอผู้เล่นเลือกบทบาท "หมอผี" อย่างน้อย 1 คน';
    } else if (split.adjusted) {
      splitInfo.textContent = `ปรับจำนวนผีรวมเป็น ${split.totalGhosts} ตัว เพื่อให้หมอผี ${exorcists.length} คนปักได้เท่ากันคนละ ${split.perExorcist} ตัว`;
    } else {
      splitInfo.textContent = `ผีรวม ${split.totalGhosts} ตัว — หมอผี ${exorcists.length} คน ปักคนละ ${split.perExorcist} ตัวเท่ากัน`;
    }

    const canStart = players.length >= 2 && exorcists.length >= 1 && hunters.length >= 1;
    const startBtn = document.getElementById('btn-start-match');
    startBtn.disabled = !canStart;
    startBtn.textContent = canStart
      ? 'เริ่มเกมเลย'
      : 'เริ่มเกม (ต้องมี 2+ คน และมีทั้งหมอผี & ผู้ล่า)';
  }

  _setupExorcistPlacingHUD(room) {
    document.getElementById('hud-mode-badge').textContent = 'หมอผี (วางผี)';
    document.getElementById('hud-timer').classList.add('hidden');
    document.getElementById('hud-quota').classList.add('hidden');
    document.getElementById('hunter-signal-bar').classList.add('hidden');
    document.getElementById('controls-shutter').classList.add('hidden');
    document.getElementById('controls-exorcist-place').classList.remove('hidden');

    const ghosts = Object.values(room.ghosts || {});
    const myCount = ghosts.filter((g) => g.ownerId === firebaseService.playerId).length;
    const perExorcist = room.matchConfig?.perExorcist || 1;
    const totalGhosts = room.matchConfig?.totalGhosts || 1;

    document.getElementById('exorcist-quota-text').textContent =
      `ปักไปแล้ว ${myCount}/${perExorcist} — รวมทีม ${ghosts.length}/${totalGhosts}`;

    const btnPlace = document.getElementById('btn-place-ghost');
    btnPlace.disabled = myCount >= perExorcist;
    btnPlace.textContent = myCount >= perExorcist ? 'ปักครบโควตาแล้ว' : 'ปักผีตรงนี้';

    const profileSel = document.getElementById('select-place-ghost-profile');
    const lungeSel = document.getElementById('select-place-lunge');
    const list = this.settings.ghostProfiles || [];
    profileSel.innerHTML = '';
    list.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      profileSel.appendChild(opt);
    });
    if (list[0]) {
      lungeSel.value = list[0].lungeDir || 'random';
    }
    profileSel.onchange = () => {
      const p = list.find((g) => g.id === profileSel.value);
      if (p) lungeSel.value = p.lungeDir || 'random';
    };
  }

  async _handleExorcistPlaceGhost() {
    if (!this.roomData) return;
    if (this.sensorState.lat == null || this.sensorState.lng == null) {
      this.showToast(this.sensorState.gpsError || 'กำลังรอสัญญาณ GPS...');
      return;
    }

    const profileId = document.getElementById('select-place-ghost-profile').value;
    const list = this.settings.ghostProfiles || [];
    const profile = list.find((g) => g.id === profileId) || list[0];
    const lungeDir = document.getElementById('select-place-lunge').value;

    await firebaseService.placeGhost(
      {
        lat: this.sensorState.lat,
        lng: this.sensorState.lng,
        heading: this.sensorState.heading,
        lungeDir,
        ghostName: profile?.name || 'วิญญาณ',
        idleMotion: profile?.idleMotion || this.settings.idleMotion,
        shadowIndex: profile?.shadowIndex ?? -1,
        eyesIndex: profile?.eyesIndex ?? -1,
      },
      this.roomData
    );
    this.showToast(`ปัก "${profile?.name || 'ผี'}" สำเร็จ!`);
  }

  // ==================== HUNTER HUD & BLIND ZONE ====================
  _setupHunterHUD(room) {
    this.gameStartedAt = Date.now();
    this.darkDwellMs = 0;
    this.ghostEngine.hide(true);
    audioEngine.setLightBlocked(true);
    sensorManager.startLightSensor();
    document.getElementById('hud-mode-badge').textContent = 'ผู้ล่า';
    document.getElementById('hud-timer').classList.remove('hidden');
    document.getElementById('hud-quota').classList.remove('hidden');
    document.getElementById('hunter-signal-bar').classList.remove('hidden');
    document.getElementById('controls-shutter').classList.remove('hidden');
    document.getElementById('controls-exorcist-place').classList.add('hidden');

    const ghosts = Object.values(room.ghosts || {});
    const remaining = ghosts.filter((g) => !g.captured).length;
    document.getElementById('hud-quota').textContent = `เหลือผี: ${remaining}/${ghosts.length} ตัว`;

    this._updateHunterProximity();
  }

  _onSensorUpdate() {
    if (this.roomData?.status === 'placing') {
      const s = this.sensorState;
      document.getElementById('exorcist-sensor-text').textContent = s.gpsError
        ? s.gpsError
        : `GPS: ${s.lat?.toFixed(5) ?? '--'}, ${s.lng?.toFixed(5) ?? '--'} | ทิศ: ${s.heading}°`;
    }

    if (this.roomData && this.sensorState.lat != null) {
      firebaseService.throttledUpdatePosition(
        this.sensorState.lat,
        this.sensorState.lng,
        this.sensorState.heading
      );
      if (this.roomData.status === 'hunting') {
        this._updateHunterProximity();
      }
    }
  }

  _updateHunterProximity() {
    if (!this.roomData || this.sensorState.lat == null) return;
    const ghosts = Object.values(this.roomData.ghosts || {}).filter((g) => !g.captured);
    if (ghosts.length === 0) return;

    let closest = null;
    let minDist = Infinity;
    for (const g of ghosts) {
      const d = distanceMeters(this.sensorState.lat, this.sensorState.lng, g.lat, g.lng);
      if (d < minDist) {
        minDist = d;
        closest = g;
      }
    }

    this.nearestGhost = closest;
    this.nearestDist = minDist;

    const bar = document.getElementById('hunter-signal-bar');
    const label = document.getElementById('signal-label');
    const distEl = document.getElementById('signal-distance');
    const fill = document.getElementById('signal-meter-fill');
    const blindZone = this.roomData.matchConfig?.blindZoneMeters || 4;

    if (minDist <= blindZone) {
      bar.classList.add('blind-zone');
      label.textContent = 'สัญญาณขาดหาย (Blind Zone) — ใช้หูฟังจับเสียง!';
      distEl.textContent = '???';
      fill.style.width = '100%';
    } else {
      bar.classList.remove('blind-zone');
      label.textContent = 'ระยะห่างจากวิญญาณที่ใกล้ที่สุด';
      distEl.textContent = `${Math.round(minDist)} ม.`;
      const pct = Math.max(8, Math.min(100, 100 - minDist * 2));
      fill.style.width = `${pct}%`;
    }
  }

  _checkIncomingLure(room) {
    const ev = room.lureEvent;
    if (!ev || ev.id === this.lastLureEventId) return;
    this.lastLureEventId = ev.id;
    audioEngine.playGhostLaugh(ev.pan ?? 0);
    this.showToast('ได้ยินเสียงหัวเราะหลอนๆ...');
  }

  // ==================== EXORCIST MONITOR (PHASE 4) ====================
  _bindMonitor() {
    document.getElementById('btn-monitor-exit').addEventListener('click', async () => {
      this._stopHuntTimer();
      await firebaseService.leaveRoom();
      this.roomData = null;
      this.showScreen('intro');
    });

    const btnLeft = document.getElementById('btn-lure-pan-left');
    const btnRight = document.getElementById('btn-lure-pan-right');
    const setPan = (pan) => {
      this.selectedLurePan = pan;
      btnLeft.classList.toggle('active', pan < 0);
      btnRight.classList.toggle('active', pan > 0);
    };
    btnLeft.addEventListener('click', () => setPan(-0.9));
    btnRight.addEventListener('click', () => setPan(0.9));
  }

  _renderMonitorScreen(room) {
    const ghosts = Object.values(room.ghosts || {});
    const capturedCount = ghosts.filter((g) => g.captured).length;
    document.getElementById('monitor-hunter-progress').textContent =
      `ผู้ล่าจับได้แล้ว ${capturedCount} / ${ghosts.length} ตัว`;

    const listEl = document.getElementById('monitor-ghosts-list');
    listEl.innerHTML = '';

    ghosts.forEach((g, idx) => {
      const li = document.createElement('li');
      li.className = `monitor-ghost-item ${g.captured ? 'captured' : ''}`;
      const isMine = g.ownerId === firebaseService.playerId;
      const ownerName = room.players?.[g.ownerId]?.name || 'หมอผี';
      const cdLeft = Math.max(0, Math.ceil(((this.lureCooldowns[g.id] || 0) - Date.now()) / 1000));

      li.innerHTML = `
        <div class="monitor-ghost-meta">
          <strong>${g.ghostName || `ผีตัวที่ #${idx + 1}`} ${isMine ? '(ของคุณ)' : `(${ownerName})`}</strong>
          <small>${g.captured ? 'ถูกถ่ายจับไปแล้ว' : 'ยังซ่อนตัวอยู่'}</small>
        </div>
      `;

      if (isMine && !g.captured) {
        const btn = document.createElement('button');
        btn.className = 'btn-lure';
        btn.disabled = cdLeft > 0;
        btn.textContent = cdLeft > 0 ? `รอ ${cdLeft}วิ` : 'ส่งเสียงล่อ';
        btn.addEventListener('click', async () => {
          this.lureCooldowns[g.id] = Date.now() + 12000;
          await firebaseService.sendLureLaugh(g.id, this.selectedLurePan);
          this.showToast('ส่งเสียงหัวเราะหลอกผู้ล่าแล้ว!');
          this._renderMonitorScreen(this.roomData);
        });
        li.appendChild(btn);
      }

      listEl.appendChild(li);
    });
  }

  // ==================== TIMER & GAME OVER ====================
  _startHuntTimer(room) {
    if (this.huntTimerId) return;
    const update = () => {
      if (!this.roomData || this.roomData.status !== 'hunting') return;
      const limit = this.roomData.matchConfig?.timeLimitSec || 180;
      const elapsed = Math.floor((Date.now() - (this.roomData.huntStartedAt || Date.now())) / 1000);
      const left = Math.max(0, limit - elapsed);

      const mm = String(Math.floor(left / 60)).padStart(2, '0');
      const ss = String(left % 60).padStart(2, '0');
      const text = `${mm}:${ss}`;

      document.getElementById('hud-timer').textContent = text;
      document.getElementById('monitor-timer').textContent = text;

      if (this.activeScreen === 'monitor') {
        this._renderMonitorScreen(this.roomData);
      }

      if (left === 0 && this.roomData.hostId === firebaseService.playerId) {
        firebaseService.endByTimeout();
      }
    };

    update();
    this.huntTimerId = setInterval(update, 1000);
  }

  _stopHuntTimer() {
    if (this.huntTimerId) {
      clearInterval(this.huntTimerId);
      this.huntTimerId = null;
    }
  }

  _showGameOverModal(room) {
    const ghosts = Object.values(room.ghosts || {});
    const captured = ghosts.filter((g) => g.captured).length;
    const hunterWon = room.winner === 'hunter';

    let penaltyNote = '';
    const me = room.players?.[firebaseService.playerId];
    if (!hunterWon && me?.role === 'hunter') {
      const board = recordLocalScore({
        points: -50,
        penalty: 50,
        reason: 'หมดเวลาตามหา (Multiplayer)',
      });
      this._refreshLocalScoreUI();
      penaltyNote = `<div>• หักคะแนนหมดเวลา: <strong>-50</strong> (รวม ${board.totalScore})</div>`;
    } else {
      const board = loadLocalScoreBoard();
      penaltyNote = `<div>• คะแนนสะสมในเครื่อง: <strong>${board.totalScore}</strong></div>`;
    }

    document.getElementById('gameover-badge').textContent = hunterWon ? 'HUNTER WIN' : 'EXORCIST WIN';
    document.getElementById('gameover-title').textContent = hunterWon
      ? 'ฝั่งผู้ล่าชนะ!'
      : 'ฝั่งหมอผีชนะ!';
    document.getElementById('gameover-desc').textContent = hunterWon
      ? 'ผู้ล่าถ่ายติดวิญญาณครบทุกตัวก่อนหมดเวลา'
      : 'หมดเวลาแล้ว! วิญญาณยังคงซ่อนตัวอยู่ในความมืด';

    document.getElementById('gameover-stats').innerHTML = `
      <div>• ผีที่ถูกถ่ายติด: <strong>${captured} / ${ghosts.length} ตัว</strong></div>
      ${penaltyNote}
      <div>• รหัสห้อง: <strong>${room.code}</strong></div>
    `;

    document.getElementById('modal-gameover').classList.remove('hidden');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new PhantomLensApp();
});
