/**
 * Dual-channel PC/Mobile boarding alert utilities:
 *  - Web Notification API (permission request + safe notification dispatch)
 *  - Web Audio API gentle two-tone chime
 *  - Device vibration (navigator.vibrate)
 *  - In-app toast payload builder
 */

export function getBrowserNotificationPermission() {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return window.Notification.permission || 'default';
  } catch {
    return 'unsupported';
  }
}

export async function requestBrowserNotificationPermission() {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    if (window.Notification.permission === 'granted') {
      return 'granted';
    }
    if (window.Notification.permission === 'denied') {
      return 'denied';
    }
    return await window.Notification.requestPermission();
  } catch {
    return 'unsupported';
  }
}

export function playApproachChime(stopsAway = 2) {
  try {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = stopsAway <= 1 ? [659.25, 880, 1046.5] : [587.33, 783.99];

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.13;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });

    setTimeout(() => {
      ctx.close?.().catch?.(() => {});
    }, 900);
    return true;
  } catch {
    return false;
  }
}

export function triggerApproachVibrate(stopsAway = 2) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return false;
    }
    const pattern = stopsAway <= 1 ? [200, 80, 200, 80, 200] : [160, 80, 160];
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}

export function createAlertToastItem(evalResult = {}, meta = {}) {
  const stopsAway = evalResult.stopsAway ?? null;
  const routeName = meta.routeName || '';
  const stationName = meta.stationName || '';
  const id = `${meta.stationId || 'st'}-${meta.routeId || 'rt'}-${stopsAway ?? 'x'}-${Date.now()}`;

  return {
    id,
    title: evalResult.title || `${routeName ? `${routeName}번 ` : ''}접근 알림`,
    message: evalResult.message || '',
    stopsAway,
    etaMin: evalResult.etaMin ?? null,
    etaText: evalResult.etaText || '',
    currentStationName: evalResult.currentStationName || null,
    vehicleNo: evalResult.vehicleNo || null,
    routeId: meta.routeId || null,
    routeName,
    routeType: meta.routeType || 'REGULAR',
    stationId: meta.stationId || null,
    stationName,
    completed: Boolean(evalResult.completed),
    triggeredAt: new Date().toISOString(),
  };
}

/**
 * Dispatches browser notification + sound chime + vibration safely, and returns toast payload.
 */
export function dispatchApproachBrowserAlert(evalResult = {}, meta = {}, options = {}) {
  const { enableSound = true, enableVibrate = true, enableSystemNotification = true } = options;
  const toast = createAlertToastItem(evalResult, meta);

  if (enableSound) {
    playApproachChime(toast.stopsAway);
  }
  if (enableVibrate) {
    triggerApproachVibrate(toast.stopsAway);
  }

  let systemNotificationSent = false;
  if (enableSystemNotification && getBrowserNotificationPermission() === 'granted') {
    try {
      const notification = new window.Notification(toast.title, {
        body: toast.message,
        tag: `bundang-bus-${toast.stationId || 's'}-${toast.routeId || 'r'}`,
        renotify: true,
      });
      setTimeout(() => notification?.close?.(), 7000);
      systemNotificationSent = true;
    } catch {
      systemNotificationSent = false;
    }
  }

  return {
    toast,
    systemNotificationSent,
  };
}
