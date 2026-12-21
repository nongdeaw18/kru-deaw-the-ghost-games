import { loadMediaItem } from './config.js';
import { audioEngine } from './audio-engine.js';

export class GhostEngine {
  constructor() {
    this.entityEl = document.getElementById('ghost-entity');
    this.shadowImgEl = document.getElementById('ghost-shadow-img');
    this.defaultShadowEl = document.getElementById('ghost-default-shadow');
    this.eyesImgEl = document.getElementById('ghost-eyes-img');
    this.defaultEyesEl = document.getElementById('ghost-default-eyes');
    this.stageEl = document.getElementById('camera-stage');

    this.customShadows = [];
    this.customEyes = [];
    this.currentShadowImg = null;
    this.currentEyesImg = null;

    this.visible = false;
    this.xPct = 50;
    this.yPct = 50;
    this.darkHoldMs = 0;
    this.isLunging = false;
    this.lastLungeAt = 0;
    this.activeProfile = null;
  }

  applyProfile(profile) {
    this.activeProfile = profile || null;
    if (profile?.maxLungeScale) {
      document.documentElement.style.setProperty('--lunge-scale', String(profile.maxLungeScale));
    }
    this.pickRandomVariant(profile?.shadowIndex ?? -1, profile?.eyesIndex ?? -1);
  }

  async reloadCustomSprites() {
    const shadows = (await loadMediaItem('img_shadows')) || [];
    const eyes = (await loadMediaItem('img_eyes')) || [];
    this.customShadows = shadows;
    this.customEyes = eyes;
    this.pickRandomVariant();
  }

  pickRandomVariant(shadowIdx = -1, eyesIdx = -1) {
    if (this.customShadows.length > 0) {
      const idx =
        shadowIdx >= 0 && shadowIdx < this.customShadows.length
          ? shadowIdx
          : Math.floor(Math.random() * this.customShadows.length);
      const src = this.customShadows[idx];
      this.shadowImgEl.src = src;
      this.shadowImgEl.classList.remove('hidden');
      this.defaultShadowEl.classList.add('hidden');
      this.currentShadowImg = new Image();
      this.currentShadowImg.src = src;
    } else {
      this.shadowImgEl.classList.add('hidden');
      this.defaultShadowEl.classList.remove('hidden');
      this.currentShadowImg = null;
    }

    if (this.customEyes.length > 0) {
      const idx =
        eyesIdx >= 0 && eyesIdx < this.customEyes.length
          ? eyesIdx
          : Math.floor(Math.random() * this.customEyes.length);
      const src = this.customEyes[idx];
      this.eyesImgEl.src = src;
      this.eyesImgEl.classList.remove('hidden');
      this.defaultEyesEl.classList.add('hidden');
      this.currentEyesImg = new Image();
      this.currentEyesImg.src = src;
    } else {
      this.eyesImgEl.classList.add('hidden');
      this.defaultEyesEl.classList.remove('hidden');
      this.currentEyesImg = null;
    }
  }

  showInCell(col, row, idleMotion = 'pulse') {
    if (this.isLunging) return;
    this.visible = true;
    this.xPct = (col + 0.5) * 33.33;
    this.yPct = (row + 0.5) * 33.33;
    this.entityEl.style.left = `${this.xPct}%`;
    this.entityEl.style.top = `${this.yPct}%`;
    const wasHidden = this.entityEl.classList.contains('hidden');
    this.entityEl.classList.remove('hidden', 'motion-fade', 'motion-float', 'motion-flicker');
    if (idleMotion === 'fade' && wasHidden) this.entityEl.classList.add('motion-fade');
    if (idleMotion === 'float') this.entityEl.classList.add('motion-float');
    if (idleMotion === 'flicker') this.entityEl.classList.add('motion-flicker');
  }

  hide(force = false) {
    if (this.isLunging && !force) return;
    this.isLunging = false;
    this.visible = false;
    this.darkHoldMs = 0;
    this.entityEl.classList.remove(
      'motion-fade',
      'motion-float',
      'motion-flicker',
      'lunge-fade',
      'lunge-center',
      'lunge-left',
      'lunge-right',
      'lunge-top',
      'lunge-bottom'
    );
    this.entityEl.classList.add('hidden');
  }

  maybeTriggerLunge(settings, dtMs, forcedDirection = 'random') {
    if (this.isLunging) return false;
    const now = performance.now();
    if (now - this.lastLungeAt < 4500) return false;

    this.darkHoldMs += dtMs;
    if (this.darkHoldMs < 2200) return false;

    this.darkHoldMs = 0;
    const chance = ((this.activeProfile?.lungeChance ?? settings.lungeChance) ?? 45) / 100;
    if (Math.random() > chance) return false;

    const dirs = settings.lungeDirections || {};
    const enabled = [];
    if (dirs.fade) enabled.push('fade');
    if (dirs.center) enabled.push('center');
    if (dirs.left) enabled.push('left');
    if (dirs.right) enabled.push('right');
    if (dirs.top) enabled.push('top');
    if (dirs.bottom) enabled.push('bottom');
    if (enabled.length === 0) return false;

    let chosen = forcedDirection;
    if (!chosen || chosen === 'random' || !enabled.includes(chosen)) {
      chosen = enabled[Math.floor(Math.random() * enabled.length)];
    }

    this.triggerLunge(chosen);
    return true;
  }

  triggerLunge(direction = 'center') {
    this.isLunging = true;
    this.lastLungeAt = performance.now();
    this.visible = true;

    const cls = `lunge-${direction}`;
    this.entityEl.classList.remove(
      'hidden',
      'motion-fade',
      'motion-float',
      'motion-flicker',
      'lunge-fade',
      'lunge-center',
      'lunge-left',
      'lunge-right',
      'lunge-top',
      'lunge-bottom'
    );
    // Force reflow to restart animation
    void this.entityEl.offsetWidth;
    this.entityEl.classList.add(cls);

    // Screen shake (skip harsh shake on slow fade, or keep subtle)
    if (direction !== 'fade') {
      this.stageEl.classList.remove('shake');
      void this.stageEl.offsetWidth;
      this.stageEl.classList.add('shake');
    }

    // Stereo pan matching lunge direction
    const pan = direction === 'left' ? -0.8 : direction === 'right' ? 0.8 : 0;
    audioEngine.playGhostLaugh(pan);

    const dur = direction === 'fade' ? 1220 : 700;
    setTimeout(() => {
      this.entityEl.classList.remove(cls);
      this.isLunging = false;
      this.pickRandomVariant();
    }, dur);
  }

  getRenderSnapshot(captured) {
    return {
      captured,
      xPct: this.xPct,
      yPct: this.yPct,
      shadowImg: this.currentShadowImg,
      eyesImg: this.currentEyesImg,
    };
  }
}
