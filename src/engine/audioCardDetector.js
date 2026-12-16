// Experimental narrow-band peak detector. It only reports a candidate, never a confirmed trip.
export function createBeepState() { return { active: false, lastBeep: -Infinity }; }
export function detectBeep(state, bins, sampleRate, fftSize, now = Date.now()) {
  if (!bins?.length || !sampleRate || !fftSize) return { state, beep: false };
  let peak = -Infinity, outside = -Infinity;
  for (let i = 1; i < bins.length; i++) {
    const hz = i * sampleRate / fftSize, value = bins[i];
    if (hz >= 1800 && hz <= 4500) peak = Math.max(peak, value); else outside = Math.max(outside, value);
  }
  const active = peak > -55 && peak > outside + 5;
  const beep = active && !state.active && now - state.lastBeep > 700;
  return { state: { active, lastBeep: beep ? now : state.lastBeep }, beep };
}
export async function startAudioCardDetector(onBeep) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let context;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('이 브라우저에서는 소리 감지를 지원하지 않습니다.');
    context = new AudioContextClass();
    const analyser = context.createAnalyser(); analyser.fftSize = 2048;
    const source = context.createMediaStreamSource(stream); source.connect(analyser);
    const bins = new Float32Array(analyser.frequencyBinCount); let frame = null, detector = createBeepState(), stopped = false;
    const tick = () => { if (stopped) return; analyser.getFloatFrequencyData(bins); const result = detectBeep(detector, bins, context.sampleRate, analyser.fftSize); detector = result.state; if (result.beep) onBeep(); frame = requestAnimationFrame(tick); };
    tick();
    return () => { if (stopped) return; stopped = true; cancelAnimationFrame(frame); stream.getTracks().forEach(t => t.stop()); source.disconnect(); context.close().catch(() => {}); };
  } catch (error) { stream.getTracks().forEach(t => t.stop()); if (context) context.close().catch(() => {}); throw error; }
}
