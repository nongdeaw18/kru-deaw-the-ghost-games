class SensorManager {
  constructor() {
    this.lat = null;
    this.lng = null;
    this.accuracy = null;
    this.heading = 0; // degrees 0-360
    this.watchId = null;
    this.gpsError = null;
    this.lux = null;
    this.hasLightSensor = false;
    this._lightSensor = null;
    this.onUpdate = null;
    this._orientationHandler = this._handleOrientation.bind(this);
  }

  async requestPermissionsAndStart(onUpdate) {
    this.onUpdate = onUpdate;
    this.gpsError = null;

    // iOS 13+ DeviceOrientation permission
    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      try {
        await DeviceOrientationEvent.requestPermission();
      } catch {
        // Fallback: compass will stay at 0 if denied
      }
    }

    window.addEventListener('deviceorientationabsolute', this._orientationHandler, true);
    window.addEventListener('deviceorientation', this._orientationHandler, true);

    if (!navigator.geolocation) {
      this.gpsError = 'เบราว์เซอร์ไม่รองรับ GPS';
      this._emit();
      return;
    }

    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.lat = pos.coords.latitude;
        this.lng = pos.coords.longitude;
        this.accuracy = pos.coords.accuracy;
        this.gpsError = null;
        this._emit();
      },
      (err) => {
        if (err.code === 1) {
          this.gpsError = 'ไม่ได้รับอนุญาตให้ใช้ GPS (กรุณาเปิดสิทธิ์ตำแหน่ง)';
        } else {
          this.gpsError = 'ไม่สามารถจับสัญญาณ GPS ได้';
        }
        this._emit();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1500,
        timeout: 10000,
      }
    );
  }

  stop() {
    if (this.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this.stopLightSensor();
    window.removeEventListener('deviceorientationabsolute', this._orientationHandler, true);
    window.removeEventListener('deviceorientation', this._orientationHandler, true);
  }

  startLightSensor(onLux) {
    this.stopLightSensor();
    if (!('AmbientLightSensor' in window)) {
      this.hasLightSensor = false;
      this.lux = null;
      return false;
    }

    try {
      const sensor = new window.AmbientLightSensor({ frequency: 2 });
      sensor.addEventListener('reading', () => {
        this.hasLightSensor = true;
        this.lux = sensor.illuminance;
        if (onLux) onLux(this.lux);
      });
      sensor.addEventListener('error', () => {
        this.hasLightSensor = false;
        this.lux = null;
      });
      sensor.start();
      this._lightSensor = sensor;
      return true;
    } catch {
      this.hasLightSensor = false;
      this.lux = null;
      return false;
    }
  }

  stopLightSensor() {
    if (this._lightSensor) {
      try {
        this._lightSensor.stop();
      } catch {
        // Ignore stop errors
      }
      this._lightSensor = null;
    }
    this.hasLightSensor = false;
    this.lux = null;
  }

  _handleOrientation(e) {
    let deg = null;
    if (typeof e.webkitCompassHeading === 'number') {
      deg = e.webkitCompassHeading;
    } else if (typeof e.alpha === 'number') {
      deg = (360 - e.alpha) % 360;
    }
    if (deg !== null && !Number.isNaN(deg)) {
      this.heading = Math.round(deg);
      this._emit();
    }
  }

  _emit() {
    if (this.onUpdate) {
      this.onUpdate({
        lat: this.lat,
        lng: this.lng,
        accuracy: this.accuracy,
        heading: this.heading,
        gpsError: this.gpsError,
      });
    }
  }
}

export function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDegrees(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Returns stereo pan (-1 left, 0 center, +1 right) based on camera heading vs target bearing.
 */
export function computeStereoPan(cameraHeading, targetBearing) {
  let diff = ((targetBearing - cameraHeading + 540) % 360) - 180; // -180 .. +180
  // Clamp +/- 90 deg to full L/R pan
  return Math.max(-1, Math.min(1, diff / 90));
}

export const sensorManager = new SensorManager();
