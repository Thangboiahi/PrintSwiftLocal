'use client';

export type ScanTone = 'success' | 'warning' | 'error';

let audioCtx: AudioContext | null = null;

function ctx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = audioCtx ?? new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

const TONES: Record<ScanTone, Array<[number, number]>> = {
  success: [[880, 0.07], [1320, 0.09]],
  warning: [[660, 0.12]],
  error: [[220, 0.16], [180, 0.18]],
};

/** Short synthesized chime: no audio files to download. */
export function playScanChime(tone: ScanTone): void {
  const ac = ctx();
  if (!ac) return;
  let at = ac.currentTime;
  for (const [freq, dur] of TONES[tone]) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = tone === 'error' ? 'square' : 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(at);
    osc.stop(at + dur + 0.02);
    at += dur + 0.03;
  }
}

export function vibrateForScan(tone: ScanTone): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(tone === 'success' ? 60 : tone === 'warning' ? [60, 60, 60] : [180, 80, 180]);
  } catch {
    // vibration blocked (iframe / permissions policy)
  }
}
