export class CameraLuminance {
  constructor(videoEl) {
    this.video = videoEl;
    this.stream = null;
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 90;
    this.sampleCanvas.height = 120;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการเข้าถึงกล้อง (ต้องเปิดผ่าน HTTPS หรือ localhost)');
    }
    if (this.stream) return;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (err) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        throw new Error('ไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาเปิดสิทธิ์กล้องในเบราว์เซอร์แล้วลองใหม่');
      }
      throw new Error(`ไม่สามารถเปิดกล้องได้: ${err.message}`);
    }
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  _getCoverCrop() {
    const vw = this.video.videoWidth || 720;
    const vh = this.video.videoHeight || 1280;
    const cw = this.video.clientWidth || 360;
    const ch = this.video.clientHeight || 640;

    const videoAspect = vw / vh;
    const viewAspect = cw / ch;

    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (videoAspect > viewAspect) {
      sw = vh * viewAspect;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / viewAspect;
      sy = (vh - sh) / 2;
    }
    return { sx, sy, sw, sh };
  }

  analyze3x3() {
    if (!this.video || this.video.readyState < 2) return null;

    const w = this.sampleCanvas.width;
    const h = this.sampleCanvas.height;
    const { sx, sy, sw, sh } = this._getCoverCrop();

    this.sampleCtx.drawImage(this.video, sx, sy, sw, sh, 0, 0, w, h);
    const { data } = this.sampleCtx.getImageData(0, 0, w, h);

    const cellW = Math.floor(w / 3);
    const cellH = Math.floor(h / 3);
    const cells = [];
    let darkestIndex = 0;
    let minLum = 255;
    let maxLum = 0;
    let totalLum = 0;

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        let sum = 0;
        let count = 0;
        const startX = col * cellW;
        const startY = row * cellH;

        for (let y = startY; y < startY + cellH; y += 2) {
          for (let x = startX; x < startX + cellW; x += 2) {
            const idx = (y * w + x) * 4;
            const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            sum += lum;
            count++;
          }
        }

        const avg = count ? sum / count : 255;
        const index = row * 3 + col;
        cells.push(avg);
        totalLum += avg;

        if (avg < minLum) {
          minLum = avg;
          darkestIndex = index;
        }
        if (avg > maxLum) {
          maxLum = avg;
        }
      }
    }

    return {
      cells,
      darkestIndex,
      darkestCol: darkestIndex % 3,
      darkestRow: Math.floor(darkestIndex / 3),
      minLum,
      maxLum,
      avgLum: totalLum / 9,
    };
  }

  capturePolaroid(targetCanvas, ghostRenderInfo) {
    const outW = 450;
    const outH = 600;
    targetCanvas.width = outW;
    targetCanvas.height = outH;
    const ctx = targetCanvas.getContext('2d');

    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, outW, outH);

    if (this.video && this.video.readyState >= 2) {
      const { sx, sy, sw, sh } = this._getCoverCrop();
      ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, outW, outH);
    }

    // Subtle vintage vignette
    const grad = ctx.createRadialGradient(outW / 2, outH / 2, outW * 0.25, outW / 2, outH / 2, outW * 0.85);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.52)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);

    if (ghostRenderInfo?.captured) {
      const gx = (ghostRenderInfo.xPct / 100) * outW;
      const gy = (ghostRenderInfo.yPct / 100) * outH;

      if (ghostRenderInfo.videoEl && ghostRenderInfo.videoEl.readyState >= 2) {
        ctx.drawImage(ghostRenderInfo.videoEl, gx - 90, gy - 115, 180, 230);
      } else if (ghostRenderInfo.gifCanvas) {
        ctx.drawImage(ghostRenderInfo.gifCanvas, gx - 90, gy - 115, 180, 230);
      } else if (ghostRenderInfo.shadowImg && (ghostRenderInfo.hasCustomClip || ghostRenderInfo.showShadow !== false)) {
        ctx.drawImage(ghostRenderInfo.shadowImg, gx - 85, gy - 110, 170, 220);
      } else if (!ghostRenderInfo.hasCustomClip && ghostRenderInfo.showShadow !== false) {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
        ctx.beginPath();
        ctx.ellipse(gx, gy, 58, 86, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw glowing red eyes only when enabled and not using a full custom clip/image/video
      if (!ghostRenderInfo.hasCustomClip && ghostRenderInfo.showEyes !== false) {
        if (ghostRenderInfo.eyesImg) {
          ctx.drawImage(ghostRenderInfo.eyesImg, gx - 42, gy - 44, 84, 42);
        } else {
          ctx.save();
          ctx.fillStyle = '#ff1e1e';
          ctx.shadowColor = '#ff1e1e';
          ctx.shadowBlur = 16;
          ctx.beginPath();
          ctx.ellipse(gx - 16, gy - 26, 6, 4, 0, 0, Math.PI * 2);
          ctx.ellipse(gx + 16, gy - 26, 6, 4, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }
}
