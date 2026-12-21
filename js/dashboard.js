import {
  ADMIN_PIN,
  clearAllMedia,
  loadFirebaseConfig,
  loadMediaItem,
  saveFirebaseConfig,
  saveMediaItem,
  saveSettings,
} from './config.js';
import { audioEngine } from './audio-engine.js';
import { firebaseService } from './firebase-service.js';
import {
  loadGitHubToken,
  saveGitHubToken,
  updateManifestOnGitHub,
  uploadBlobToGitHub,
} from './github-sync.js';

export class DashboardController {
  constructor({ settings, ghostEngine, onSettingsChanged, onFirebaseUpdated, showToast }) {
    this.settings = settings;
    this.ghostEngine = ghostEngine;
    this.onSettingsChanged = onSettingsChanged;
    this.onFirebaseUpdated = onFirebaseUpdated;
    this.showToast = showToast;
    this.pinBuffer = '';

    this._bindPinModal();
    this._bindDashboardTabs();
    this._bindMediaUploads();
    this._bindGameplayControls();
    this._bindMultiControls();
  }

  openPinPrompt() {
    this.pinBuffer = '';
    this._renderPinDots();
    document.getElementById('pin-error').classList.add('hidden');
    document.getElementById('modal-pin').classList.remove('hidden');
  }

  _bindPinModal() {
    const modal = document.getElementById('modal-pin');
    document.querySelectorAll('.pin-key[data-digit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.pinBuffer.length >= 5) return;
        this.pinBuffer += btn.dataset.digit;
        this._renderPinDots();
        if (this.pinBuffer.length === 5) {
          if (this.pinBuffer === ADMIN_PIN) {
            modal.classList.add('hidden');
            this.openDashboard();
          } else {
            document.getElementById('pin-error').classList.remove('hidden');
            setTimeout(() => {
              this.pinBuffer = '';
              this._renderPinDots();
            }, 450);
          }
        }
      });
    });

    document.getElementById('btn-pin-del').addEventListener('click', () => {
      this.pinBuffer = this.pinBuffer.slice(0, -1);
      this._renderPinDots();
    });

    document.getElementById('btn-pin-cancel').addEventListener('click', () => {
      modal.classList.add('hidden');
    });
  }

  _renderPinDots() {
    const dots = document.querySelectorAll('#pin-dots span');
    dots.forEach((dot, idx) => {
      dot.classList.toggle('filled', idx < this.pinBuffer.length);
    });
  }

  async openDashboard() {
    await this._syncUIFromState();
    document.getElementById('modal-dashboard').classList.remove('hidden');
  }

  _bindDashboardTabs() {
    document.getElementById('btn-close-dashboard').addEventListener('click', () => {
      document.getElementById('modal-dashboard').classList.add('hidden');
    });

    document.querySelectorAll('.dash-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.dash-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.dash-pane').forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
      });
    });
  }

  _bindMediaUploads() {
    document.getElementById('btn-save-gh-token').addEventListener('click', () => {
      const val = document.getElementById('input-gh-token').value;
      saveGitHubToken(val);
      this._syncGitHubTokenStatus();
      this.showToast(val.trim() ? 'บันทึก GitHub Token แล้ว' : 'ล้าง GitHub Token แล้ว');
    });

    const bindAudioUpload = (id, key, statusId) => {
      document.getElementById(id).addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const buf = await file.arrayBuffer();
        await saveMediaItem(`audio_${key}`, buf);
        await audioEngine.reloadCustomBuffers();
        document.getElementById(statusId).textContent = `อัปโหลดแล้ว: ${file.name}`;

        if (loadGitHubToken()) {
          try {
            this.showToast(`กำลังอัปโหลด ${file.name} ขึ้น GitHub...`);
            const ext = (file.name.split('.').pop() || 'mp3').toLowerCase();
            const repoPath = `assets/audio/${key}.${ext}`;
            await uploadBlobToGitHub(repoPath, file, `Upload ${key} audio (${file.name})`);
            await updateManifestOnGitHub((m) => {
              if (!m.audio) m.audio = {};
              m.audio[key] = repoPath;
            }, `Set ${key} audio in manifest`);
            this.showToast(`อัปโหลด "${file.name}" ขึ้น GitHub สำเร็จ! (ทุกเครื่องจะได้ยินใน ~1 นาที)`);
          } catch (err) {
            this.showToast(`บันทึกในเครื่องแล้ว แต่อัปขึ้น GitHub ไม่สำเร็จ: ${err.message}`);
          }
        } else {
          this.showToast(`บันทึกเสียง ${file.name} ในเครื่องนี้แล้ว`);
        }
      });
    };

    bindAudioUpload('upload-audio-whisper', 'whisper', 'status-audio-whisper');
    bindAudioUpload('upload-audio-laugh', 'laugh', 'status-audio-laugh');
    bindAudioUpload('upload-audio-static', 'static', 'status-audio-static');

    document.querySelectorAll('[data-test-audio]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.testAudio;
        const pan = Number(btn.dataset.pan);
        audioEngine.testPan(cat, pan);
      });
    });

    const bindImageUpload = (id, key, statusId, stripId) => {
      document.getElementById(id).addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;
        const dataUrls = await Promise.all(
          files.map(
            (f) =>
              new Promise((res) => {
                const reader = new FileReader();
                reader.onload = () => res(reader.result);
                reader.readAsDataURL(f);
              })
          )
        );
        await saveMediaItem(key, dataUrls);
        await this.ghostEngine.reloadCustomSprites();
        document.getElementById(statusId).textContent = `อัปโหลดแล้ว ${dataUrls.length} รูป`;
        this._renderThumbStrip(stripId, dataUrls);
        this._syncSelectedGhostUI();
        this.showToast(`บันทึกรูปภาพ ${dataUrls.length} รูปแล้ว`);
      });
    };

    bindImageUpload('upload-img-shadows', 'img_shadows', 'status-img-shadows', 'preview-shadows');
    bindImageUpload('upload-img-eyes', 'img_eyes', 'status-img-eyes', 'preview-eyes');

    document.getElementById('btn-reset-media').addEventListener('click', async () => {
      await clearAllMedia();
      await audioEngine.reloadCustomBuffers();
      await this.ghostEngine.reloadCustomSprites();
      await this._syncMediaStatus();
      this.showToast('ล้างสื่อที่อัปโหลดทั้งหมดแล้ว');
    });
  }

  _bindGameplayControls() {
    const profileSel = document.getElementById('select-ghost-profile');
    const nameInput = document.getElementById('input-ghost-name');
    const dirSel = document.getElementById('select-ghost-lunge-dir');
    const ghostMediaInput = document.getElementById('upload-ghost-media');
    const clearGhostMediaBtn = document.getElementById('btn-clear-ghost-media');

    const getSelectedProfile = () => {
      const list = this.settings.ghostProfiles || [];
      return list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
    };

    profileSel.addEventListener('change', () => {
      this.settings.selectedGhostId = profileSel.value;
      this._persistSettings();
      this._syncSelectedGhostUI();
    });

    document.getElementById('btn-add-ghost-profile').addEventListener('click', () => {
      const list = this.settings.ghostProfiles || (this.settings.ghostProfiles = []);
      const num = list.length + 1;
      const newGhost = {
        id: 'ghost_' + Date.now().toString(36),
        name: `ผีตัวที่ ${num}`,
        idleMotion: 'fade',
        lungeDir: 'random',
        lungeChance: 45,
        maxLungeScale: 1.8,
        shadowIndex: -1,
        eyesIndex: -1,
      };
      list.push(newGhost);
      this.settings.selectedGhostId = newGhost.id;
      this._persistSettings();
      this._syncGhostProfilesDropdown();
      this._syncSelectedGhostUI();
      this.showToast(`เพิ่ม "${newGhost.name}" แล้ว`);
    });

    document.getElementById('btn-del-ghost-profile').addEventListener('click', () => {
      const list = this.settings.ghostProfiles || [];
      if (list.length <= 1) {
        this.showToast('ต้องมีผีอย่างน้อย 1 ตัว');
        return;
      }
      const idx = list.findIndex((g) => g.id === this.settings.selectedGhostId);
      if (idx >= 0) list.splice(idx, 1);
      this.settings.selectedGhostId = list[0].id;
      this._persistSettings();
      this._syncGhostProfilesDropdown();
      this._syncSelectedGhostUI();
      this.showToast('ลบผีที่เลือกแล้ว');
    });

    nameInput.addEventListener('input', () => {
      const p = getSelectedProfile();
      if (!p) return;
      p.name = nameInput.value || 'ผี';
      this._persistSettings();
      this._syncGhostProfilesDropdown();
    });

    dirSel.addEventListener('change', () => {
      const p = getSelectedProfile();
      if (!p) return;
      p.lungeDir = dirSel.value;
      this._persistSettings();
    });

    ghostMediaInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      const p = getSelectedProfile();
      if (!file || !p) return;
      const kind = file.type.startsWith('video/') ? 'video' : 'image';
      await saveMediaItem(`ghost_media_${p.id}`, {
        kind,
        name: file.name,
        mime: file.type,
        blob: file,
      });
      await this.ghostEngine.invalidateProfileCache(p.id);
      await this._syncSelectedGhostMediaUI(p.id);
      if (loadGitHubToken()) {
        try {
          this.showToast(`กำลังอัปโหลดไฟล์ของ "${p.name}" ขึ้น GitHub...`);
          const ext = (file.name.split('.').pop() || (kind === 'video' ? 'mp4' : 'png')).toLowerCase();
          const repoPath = `assets/ghosts/${p.id}.${ext}`;
          await uploadBlobToGitHub(repoPath, file, `Upload ghost media for ${p.name}`);
          await updateManifestOnGitHub((m) => {
            if (!m.ghosts) m.ghosts = {};
            m.ghosts[p.id] = { type: kind, src: repoPath };
          }, `Set ghost media for ${p.id} in manifest`);
          this.showToast(`อัปโหลด "${p.name}" ขึ้น GitHub สำเร็จ! (ทุกเครื่องจะเห็นใน ~1 นาที)`);
        } catch (err) {
          this.showToast(`บันทึกในเครื่องแล้ว แต่อัปขึ้น GitHub ไม่สำเร็จ: ${err.message}`);
        }
      } else {
        this.showToast(`อัปโหลด${kind === 'video' ? 'คลิปวิดีโอ' : 'รูป/GIF'} สำหรับ "${p.name}" ในเครื่องนี้แล้ว`);
      }
      ghostMediaInput.value = '';
    });

    clearGhostMediaBtn.addEventListener('click', async () => {
      const p = getSelectedProfile();
      if (!p) return;
      await saveMediaItem(`ghost_media_${p.id}`, null);
      await this.ghostEngine.invalidateProfileCache(p.id);
      await this._syncSelectedGhostMediaUI(p.id);
      this.showToast(`ล้างสื่อของ "${p.name}" แล้ว`);
    });

    const volKeys = ['whisper', 'laugh', 'static', 'sfx'];
    volKeys.forEach((k) => {
      const slider = document.getElementById(`vol-${k}`);
      const label = document.getElementById(`val-vol-${k}`);
      slider.addEventListener('input', () => {
        this.settings.volumes[k] = Number(slider.value);
        label.textContent = `${Math.round(slider.value * 100)}%`;
        this._persistSettings();
      });
    });

    ['whisper', 'laugh', 'static'].forEach((k) => {
      const chk = document.getElementById(`chk-enable-${k}`);
      chk.addEventListener('change', () => {
        if (!this.settings.enabledAudio) this.settings.enabledAudio = {};
        this.settings.enabledAudio[k] = chk.checked;
        this._persistSettings();
      });
    });

    const chkShadow = document.getElementById('chk-show-shadow');
    chkShadow.addEventListener('change', () => {
      this.settings.showDefaultShadow = chkShadow.checked;
      this.ghostEngine.setAppearanceToggles(
        this.settings.showDefaultShadow,
        this.settings.showDefaultEyes
      );
      this._persistSettings();
    });

    const chkEyes = document.getElementById('chk-show-eyes');
    chkEyes.addEventListener('change', () => {
      this.settings.showDefaultEyes = chkEyes.checked;
      this.ghostEngine.setAppearanceToggles(
        this.settings.showDefaultShadow,
        this.settings.showDefaultEyes
      );
      this._persistSettings();
    });

    const dirMap = {
      'chk-lunge-fade': 'fade',
      'chk-lunge-center': 'center',
      'chk-lunge-left': 'left',
      'chk-lunge-right': 'right',
      'chk-lunge-top': 'top',
      'chk-lunge-bottom': 'bottom',
    };
    Object.entries(dirMap).forEach(([elId, dirKey]) => {
      const chk = document.getElementById(elId);
      chk.addEventListener('change', () => {
        this.settings.lungeDirections[dirKey] = chk.checked;
        this._persistSettings();
      });
    });

    const chanceEl = document.getElementById('range-lunge-chance');
    chanceEl.addEventListener('input', () => {
      this.settings.lungeChance = Number(chanceEl.value);
      const list = this.settings.ghostProfiles || [];
      const p = list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
      if (p) p.lungeChance = Number(chanceEl.value);
      document.getElementById('val-lunge-chance').textContent = `${chanceEl.value}%`;
      this._persistSettings();
    });

    const scaleEl = document.getElementById('range-lunge-scale');
    scaleEl.addEventListener('input', () => {
      this.settings.maxLungeScale = Number(scaleEl.value);
      const list = this.settings.ghostProfiles || [];
      const p = list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
      if (p) p.maxLungeScale = Number(scaleEl.value);
      document.getElementById('val-lunge-scale').textContent = `${scaleEl.value}x`;
      this._persistSettings();
    });

    const speedEl = document.getElementById('range-ghost-speed');
    speedEl.addEventListener('input', () => {
      const spd = Number(speedEl.value);
      this.settings.playbackSpeed = spd;
      const list = this.settings.ghostProfiles || [];
      const p = list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
      if (p) p.playbackSpeed = spd;
      this.ghostEngine.setPlaybackSpeed(spd);
      document.getElementById('val-ghost-speed').textContent = `${spd}x`;
      this._persistSettings();
    });

    const darkEl = document.getElementById('range-dark-threshold');
    darkEl.addEventListener('input', () => {
      this.settings.darkThreshold = Number(darkEl.value);
      document.getElementById('val-dark-threshold').textContent = darkEl.value;
      this._persistSettings();
    });

    const delayEl = document.getElementById('range-spawn-delay-min');
    delayEl.addEventListener('input', () => {
      this.settings.spawnDelayMinutes = Number(delayEl.value);
      document.getElementById('val-spawn-delay-min').textContent = `${delayEl.value} นาที`;
      this._persistSettings();
    });

    const bindBannerInput = (id, key) => {
      const el = document.getElementById(id);
      el.addEventListener('input', () => {
        if (!this.settings.sensorBanner) this.settings.sensorBanner = {};
        this.settings.sensorBanner[key] = el.value;
        this._persistSettings();
      });
    };
    bindBannerInput('input-sensor-prefix', 'prefix');
    bindBannerInput('input-sensor-paren', 'parenLabel');
    bindBannerInput('input-sensor-suffix', 'suffix');

    const motionEl = document.getElementById('select-idle-motion');
    motionEl.addEventListener('change', () => {
      this.settings.idleMotion = motionEl.value;
      const list = this.settings.ghostProfiles || [];
      const p = list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
      if (p) p.idleMotion = motionEl.value;
      this._persistSettings();
    });
  }

  _bindMultiControls() {
    const bindNum = (id, field, min, max) => {
      const el = document.getElementById(id);
      el.addEventListener('change', () => {
        const val = Math.max(min, Math.min(max, Number(el.value) || min));
        el.value = val;
        this.settings.multiplayer[field] = val;
        this._persistSettings();
      });
    };

    bindNum('input-target-ghosts', 'targetGhostCount', 1, 20);
    bindNum('input-time-limit', 'timeLimitSec', 60, 1800);
    bindNum('input-blind-zone', 'blindZoneMeters', 1, 25);

    document.getElementById('btn-save-firebase').addEventListener('click', async () => {
      const raw = document.getElementById('input-firebase-config').value.trim();
      const msgEl = document.getElementById('firebase-save-msg');
      if (!raw) {
        saveFirebaseConfig(null);
        msgEl.textContent = 'ล้างค่า Firebase Config แล้ว';
        this.onFirebaseUpdated();
        return;
      }

      try {
        const parsed = JSON.parse(raw);
        if (!parsed.apiKey || !parsed.databaseURL) {
          throw new Error('ต้องมี apiKey และ databaseURL');
        }
        saveFirebaseConfig(parsed);
        msgEl.textContent = 'กำลังทดสอบเชื่อมต่อ...';
        await firebaseService.reinitWithNewConfig();
        msgEl.textContent = 'บันทึกและเชื่อมต่อ Firebase สำเร็จ!';
        this.onFirebaseUpdated();
      } catch (err) {
        msgEl.textContent = `ข้อผิดพลาด: ${err.message}`;
      }
    });
  }

  _persistSettings() {
    saveSettings(this.settings);
    this.onSettingsChanged(this.settings);
  }

  async _syncUIFromState() {
    for (const k of ['whisper', 'laugh', 'static', 'sfx']) {
      const v = this.settings.volumes[k];
      document.getElementById(`vol-${k}`).value = v;
      document.getElementById(`val-vol-${k}`).textContent = `${Math.round(v * 100)}%`;
    }
    for (const k of ['whisper', 'laugh', 'static']) {
      const enabled = this.settings.enabledAudio?.[k] !== false;
      document.getElementById(`chk-enable-${k}`).checked = enabled;
    }

    document.getElementById('chk-show-shadow').checked = this.settings.showDefaultShadow !== false;
    document.getElementById('chk-show-eyes').checked = this.settings.showDefaultEyes !== false;

    document.getElementById('chk-lunge-fade').checked = Boolean(this.settings.lungeDirections.fade);
    document.getElementById('chk-lunge-center').checked = Boolean(this.settings.lungeDirections.center);
    document.getElementById('chk-lunge-left').checked = Boolean(this.settings.lungeDirections.left);
    document.getElementById('chk-lunge-right').checked = Boolean(this.settings.lungeDirections.right);
    document.getElementById('chk-lunge-top').checked = Boolean(this.settings.lungeDirections.top);
    document.getElementById('chk-lunge-bottom').checked = Boolean(this.settings.lungeDirections.bottom);

    document.getElementById('range-lunge-chance').value = this.settings.lungeChance;
    document.getElementById('val-lunge-chance').textContent = `${this.settings.lungeChance}%`;

    document.getElementById('range-lunge-scale').value = this.settings.maxLungeScale;
    document.getElementById('val-lunge-scale').textContent = `${this.settings.maxLungeScale}x`;

    document.getElementById('range-dark-threshold').value = this.settings.darkThreshold;
    document.getElementById('val-dark-threshold').textContent = this.settings.darkThreshold;
    const delayMin = this.settings.spawnDelayMinutes ?? 0;
    document.getElementById('range-spawn-delay-min').value = delayMin;
    document.getElementById('val-spawn-delay-min').textContent = `${delayMin} นาที`;
    document.getElementById('select-idle-motion').value = this.settings.idleMotion || 'pulse';

    const sb = this.settings.sensorBanner || {};
    document.getElementById('input-sensor-prefix').value = sb.prefix ?? 'สว่างเกินไป';
    document.getElementById('input-sensor-paren').value = sb.parenLabel ?? 'ผีอยู่ห่างจากคุณ';
    document.getElementById('input-sensor-suffix').value = sb.suffix ?? 'ต้องปิดไฟหรืออยู่ในที่มืด';

    document.getElementById('input-target-ghosts').value = this.settings.multiplayer.targetGhostCount;
    document.getElementById('input-time-limit').value = this.settings.multiplayer.timeLimitSec;
    document.getElementById('input-blind-zone').value = this.settings.multiplayer.blindZoneMeters;

    const fbCfg = loadFirebaseConfig();
    document.getElementById('input-firebase-config').value = fbCfg ? JSON.stringify(fbCfg, null, 2) : '';

    await this._syncMediaStatus();
    this._syncGitHubTokenStatus();
    this._syncGhostProfilesDropdown();
    this._syncSelectedGhostUI();
  }

  _syncGitHubTokenStatus() {
    const token = loadGitHubToken();
    document.getElementById('input-gh-token').value = token;
    document.getElementById('status-gh-token').textContent = token
      ? 'เชื่อมต่อแล้ว (อัปโหลดขึ้น GitHub อัตโนมัติ)'
      : 'ยังไม่ตั้ง Token';
  }

  _syncGhostProfilesDropdown() {
    const sel = document.getElementById('select-ghost-profile');
    const list = this.settings.ghostProfiles || [];
    sel.innerHTML = '';
    list.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      sel.appendChild(opt);
    });
    if (this.settings.selectedGhostId) {
      sel.value = this.settings.selectedGhostId;
    }
  }

  _syncSelectedGhostUI() {
    const list = this.settings.ghostProfiles || [];
    const p = list.find((g) => g.id === this.settings.selectedGhostId) || list[0];
    if (!p) return;

    document.getElementById('input-ghost-name').value = p.name || '';
    document.getElementById('select-ghost-lunge-dir').value = p.lungeDir || 'random';
    document.getElementById('select-idle-motion').value = p.idleMotion || 'pulse';
    document.getElementById('range-lunge-chance').value = p.lungeChance ?? 45;
    document.getElementById('val-lunge-chance').textContent = `${p.lungeChance ?? 45}%`;
    document.getElementById('range-lunge-scale').value = p.maxLungeScale ?? 1.8;
    document.getElementById('val-lunge-scale').textContent = `${p.maxLungeScale ?? 1.8}x`;
    const spd = p.playbackSpeed ?? this.settings.playbackSpeed ?? 1;
    document.getElementById('range-ghost-speed').value = spd;
    document.getElementById('val-ghost-speed').textContent = `${spd}x`;
    this._syncSelectedGhostMediaUI(p.id);
  }

  async _syncSelectedGhostMediaUI(profileId) {
    const statusEl = document.getElementById('status-ghost-media');
    const stripEl = document.getElementById('preview-ghost-media');
    stripEl.innerHTML = '';

    const item = await loadMediaItem(`ghost_media_${profileId}`);
    if (!item || !item.blob) {
      statusEl.textContent = 'ใช้ค่าเริ่มต้น';
      return;
    }

    const url = URL.createObjectURL(item.blob);
    statusEl.textContent = `${item.kind === 'video' ? 'วิดีโอ' : 'รูป/GIF'}: ${item.name}`;

    if (item.kind === 'video') {
      const v = document.createElement('video');
      v.src = url;
      v.autoplay = true;
      v.loop = true;
      v.muted = true;
      v.playsInline = true;
      v.style.width = '52px';
      v.style.height = '52px';
      v.style.objectFit = 'contain';
      v.style.background = '#18181b';
      v.style.borderRadius = '6px';
      stripEl.appendChild(v);
    } else {
      const img = document.createElement('img');
      img.src = url;
      stripEl.appendChild(img);
    }
  }

  async _syncMediaStatus() {
    for (const k of ['whisper', 'laugh', 'static']) {
      const has = await loadMediaItem(`audio_${k}`);
      document.getElementById(`status-audio-${k}`).textContent = has
        ? 'ใช้ไฟล์ที่อัปโหลด'
        : 'ค่าเริ่มต้น (สังเคราะห์)';
    }

    const shadows = (await loadMediaItem('img_shadows')) || [];
    document.getElementById('status-img-shadows').textContent = shadows.length
      ? `อัปโหลดแล้ว ${shadows.length} รูป`
      : 'ใช้ค่าเริ่มต้น';
    this._renderThumbStrip('preview-shadows', shadows);

    const eyes = (await loadMediaItem('img_eyes')) || [];
    document.getElementById('status-img-eyes').textContent = eyes.length
      ? `อัปโหลดแล้ว ${eyes.length} รูป`
      : 'ใช้ค่าเริ่มต้น';
    this._renderThumbStrip('preview-eyes', eyes);
  }

  _renderThumbStrip(stripId, urls) {
    const strip = document.getElementById(stripId);
    strip.innerHTML = '';
    urls.forEach((src) => {
      const img = document.createElement('img');
      img.src = src;
      strip.appendChild(img);
    });
  }
}
