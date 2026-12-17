import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';

const normalizePermission = value => {
  if (value === 'granted') return 'granted';
  if (value === 'denied') return 'denied';
  return value === 'unavailable' ? 'unavailable' : 'prompt';
};
const radians = n => n * Math.PI / 180;
function distanceMeters(a, b) {
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function activityName(value) {
  const name = String(value?.activity ?? value?.type ?? value ?? '').toUpperCase();
  if (['WALKING', 'ON_FOOT', 'RUNNING'].includes(name)) return 'WALKING';
  if (['IN_VEHICLE', 'ON_BICYCLE'].includes(name)) return 'IN_VEHICLE';
  if (name === 'STILL') return 'STILL';
  return 'UNKNOWN';
}

// Explicit dependencies keep the device boundary testable without prompting users.
export function createMobilityBridge({ capacitor = Capacitor, geolocation = Geolocation, notifications = LocalNotifications, environment = globalThis } = {}) {
  const native = () => Boolean(capacitor.isNativePlatform());
  async function getPermissions() {
    let location = 'unavailable', notification = 'unavailable';
    if (native()) {
      try { location = normalizePermission((await geolocation.checkPermissions()).location); } catch { /* unavailable */ }
      try { notification = normalizePermission((await notifications.checkPermissions()).display); } catch { /* unavailable */ }
    } else {
      if (environment.navigator?.geolocation) {
        location = 'prompt';
        try { location = normalizePermission((await environment.navigator.permissions?.query({ name: 'geolocation' }))?.state); } catch { /* browser does not expose permission status */ }
      }
      if (environment.Notification) notification = normalizePermission(environment.Notification.permission);
    }
    return { location, notifications: notification };
  }
  async function requestPermissions() {
    let location;
    if (native()) {
      try { await geolocation.requestPermissions(); } catch { /* report current status */ }
      try { await notifications.requestPermissions(); } catch { /* report current status */ }
    } else {
      // Geolocation permission is requested by watchPosition on the user's explicit action.
      // Start both requests while the browser still has the button's user activation.
      let notificationRequest;
      if (environment.Notification?.permission === 'default') {
        try { notificationRequest = Promise.resolve(environment.Notification.requestPermission()).catch(() => {}); } catch { /* report current status */ }
      }
      if (environment.navigator?.geolocation) {
        await new Promise(resolve => environment.navigator.geolocation.getCurrentPosition(
          () => { location = 'granted'; resolve(); },
          error => { if (error?.code === 1) location = 'denied'; resolve(); },
          { enableHighAccuracy: true, timeout: 10000 },
        ));
      }
      await notificationRequest;
    }
    const result = await getPermissions();
    if (location && result.location === 'prompt') result.location = location;
    return result;
  }
  function watchMobility(onSample, onError = () => {}) {
    let closed = false, watchId, previous, activity = 'UNKNOWN', activityAt = 0, motionAt = 0, motionStrength = 0, motionCount = 0;
    let activityHandle;
    const reportError = error => { if (!closed) onError(error); };
    const motion = event => {
      const a = event.acceleration;
      if (!a || ![a.x, a.y, a.z].some(Number.isFinite)) return;
      const magnitude = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
      motionStrength = motionCount ? motionStrength * 0.8 + magnitude * 0.2 : magnitude;
      motionAt = Date.now(); motionCount++;
    };
    environment.addEventListener?.('devicemotion', motion);
    // Optional community/custom native plugin; absence does not prevent GPS tracking.
    const plugin = native() && capacitor.isPluginAvailable?.('ActivityRecognition') ? capacitor.Plugins?.ActivityRecognition : null;
    if (plugin?.addListener) {
      Promise.resolve().then(() => plugin.addListener('activityChange', value => { activity = activityName(value); activityAt = Date.now(); }))
        .then(handle => { if (closed) handle?.remove?.(); else activityHandle = handle; }).catch(() => {});
    }
    const receive = (position, error) => {
      if (closed) return;
      if (error || !position?.coords) { reportError(error || new Error('위치 정보를 읽을 수 없습니다.')); return; }
      const c = position.coords, lat = Number(c.latitude), lng = Number(c.longitude);
      if (c.latitude == null || c.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
      const timestamp = Number.isFinite(position.timestamp) ? position.timestamp : Date.now();
      const accuracy = Number.isFinite(c.accuracy) ? c.accuracy : null;
      let speedKmh = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed * 3.6 : null;
      if (speedKmh === null && previous && timestamp > previous.timestamp && timestamp - previous.timestamp <= 30000) {
        const distance = distanceMeters(previous, { lat, lng });
        const uncertainty = Math.max(accuracy || 0, previous.accuracy || 0);
        if (distance > uncertainty) speedKmh = distance / ((timestamp - previous.timestamp) / 1000) * 3.6;
        else if (uncertainty <= 30) speedKmh = 0;
      }
      if (accuracy > 0 && accuracy <= 50 && (!previous || timestamp > previous.timestamp)) {
        previous = { lat, lng, timestamp, accuracy };
      }
      let inferred = Date.now() - activityAt < 30000 ? activity : 'UNKNOWN';
      if (inferred === 'UNKNOWN' && speedKmh !== null) {
        if (speedKmh >= 10) inferred = 'IN_VEHICLE';
        else if (speedKmh >= 1.8 && speedKmh < 10) inferred = 'WALKING';
        else if (speedKmh < 1.8 && accuracy !== null && accuracy <= 30) {
          inferred = Date.now() - motionAt < 5000 && motionCount >= 3 && motionStrength > 0.8 ? 'WALKING' : 'STILL';
        }
      }
      onSample({ lat, lng, speedKmh, accuracy, heading: Number.isFinite(c.heading) && c.heading >= 0 ? c.heading : null, timestamp, activity: inferred });
    };
    const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
    try {
      if (native()) {
        Promise.resolve(geolocation.watchPosition(options, receive)).then(id => {
          if (closed) return geolocation.clearWatch({ id });
          watchId = id;
        }).catch(reportError);
      } else if (environment.navigator?.geolocation) {
        watchId = environment.navigator.geolocation.watchPosition(receive, reportError, options);
      } else reportError(new Error('이 기기에서 위치 추적을 지원하지 않습니다.'));
    } catch (error) { reportError(error); }
    return () => {
      if (closed) return;
      closed = true;
      environment.removeEventListener?.('devicemotion', motion);
      activityHandle?.remove?.();
      if (watchId !== undefined) {
        if (native()) Promise.resolve(geolocation.clearWatch({ id: watchId })).catch(() => {});
        else environment.navigator?.geolocation?.clearWatch(watchId);
      }
    };
  }
  async function notifyMobility({ title, body, tag }) {
    try {
      if (native()) {
        if ((await notifications.checkPermissions()).display !== 'granted') return false;
        await notifications.schedule({ notifications: [{ id: Math.floor(Math.random() * 2147483647), title, body }] });
        return true;
      }
      if (environment.Notification?.permission !== 'granted') return false;
      const options = { body, tag };
      // Android browsers deliver web notifications through the active service worker.
      const registration = await environment.navigator?.serviceWorker?.getRegistration?.();
      if (registration?.showNotification) await registration.showNotification(title, options);
      else new environment.Notification(title, options);
      return true;
    } catch { return false; }
  }
  return { isNativePlatform: native, getPermissions, requestPermissions, watchMobility, notifyMobility };
}

const bridge = createMobilityBridge();
export const { isNativePlatform, getPermissions, requestPermissions, watchMobility, notifyMobility } = bridge;

// Create/resume on the start gesture. Neither an autoplay restriction nor a
// denied notification permission should prevent the other alert channels.
export function createNavigationChime(environment = globalThis) {
  let context;
  try {
    const Audio = environment.AudioContext || environment.webkitAudioContext;
    if (Audio) {
      context = new Audio();
      context.resume?.().catch(() => {});
    }
  } catch { /* Audio unavailable. */ }
  return {
    play() {
      try { environment.navigator?.vibrate?.([200, 100, 200]); } catch { /* Unsupported. */ }
      if (!context) return;
      try {
        const tone = context.createOscillator(), gain = context.createGain();
        const now = context.currentTime;
        tone.frequency.setValueAtTime(660, now);
        tone.frequency.setValueAtTime(880, now + 0.18);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
        tone.connect(gain);
        gain.connect(context.destination);
        tone.onended = () => { tone.disconnect(); gain.disconnect(); };
        tone.start(now);
        tone.stop(now + 0.5);
      } catch { /* Visual banner and system notification remain available. */ }
    },
    dispose() {
      try { context?.close().catch(() => {}); } catch { /* Already closed. */ }
      context = null;
    },
  };
}
